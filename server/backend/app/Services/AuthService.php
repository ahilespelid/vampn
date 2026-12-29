<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\Security;
use App\Support\Time;
use Illuminate\Support\Facades\Log;

/**
 * Вход: почта и пароль либо код на почту; лимиты, блокировки, сессии.
 * Код подтверждает почту: при регистрации, при новом пароле и вторым шагом у суперадмина. Прежние версии приложений входят только по коду.
 */
class AuthService
{
    /** Паузы между письмами с кодом, секунды: после первого письма, второго и так далее, потом всегда последняя. */
    private const LETTER_PAUSES = [30, 60, 120, 300, 900];

    /** Хеш, с которым сверяется пароль, когда своего у почты нет: ответ идёт столько же, и по времени почту не узнать. */
    private static ?string $noHash = null;

    public function __construct(private Store $store, private Mailer $mailer) {}

    private function cfg(string $k): mixed
    {
        return config('vampn.'.$k);
    }

    private function checkLocks(array $scopes): void
    {
        $now = Time::now();
        foreach ($scopes as $scope) {
            $until = $this->store->getLock($scope, $now);
            if ($until) {
                throw ApiError::locked('слишком много попыток, повторите позже', ['retry_after' => (int) $now->diffInSeconds($until)]);
            }
        }
    }

    /**
     * Код на почту. Ответ одинаков для известной и неизвестной почты; письмо уходит только известной (при покупке - любой).
     * Повторный запрос присылает тот же код, а не отменяет прежний: письма бывают медленными, и подойти должно любое из них.
     *
     * @return int через сколько секунд уйдёт следующее письмо, если попросить ещё раз
     */
    public function requestCode(?string $emailRaw, string $ip, bool $allowUnknown = false): int
    {
        $email = Security::normalizeEmail($emailRaw);
        if (! Security::validEmail($email)) {
            return self::LETTER_PAUSES[0];
        }
        $this->checkLocks(['email:'.$email, 'ip:'.$ip]);
        $now = Time::now();
        $ttl = (int) $this->cfg('code_ttl_seconds');
        $secret = (string) $this->cfg('secret');
        $known = ($allowUnknown && ! $this->store->blocked($email)) || (bool) $this->store->loginAccountsByEmail($email);   // заблокированному письмо не уходит, ответ тот же
        $row = $this->store->latestActiveCode($email, $now);
        $pause = fn (int $sent) => self::LETTER_PAUSES[min(max($sent, 1), count(self::LETTER_PAUSES)) - 1];

        // код старше своего срока не продлеваем: дальше нужен новый
        if ($row && $row['created_at'] > $now->subSeconds($ttl) && ($code = Security::findCode($secret, $email, $row['code_hash'])) !== null) {
            $sent = (int) $row['sent_count'];
            $ready = ($row['last_sent_at'] ?? $row['created_at'])->addSeconds($pause($sent));
            // письма по этому коду ещё не было (почту не знали), а теперь можно: шлём сразу
            $first = $known && ! $row['mailed'];
            if ($ready > $now && ! $first) {
                return (int) $now->diffInSeconds($ready);
            }
            $sent++;
            $this->store->resendCode((int) $row['id'], $now->addSeconds($ttl), $sent, $known, $now);
        } else {
            $code = Security::newCode();
            $sent = 1;
            $this->store->insertCode($email, Security::hashCode($secret, $email, $code), $now->addSeconds($ttl), $ip, $known, $now);
        }
        if ($known) {
            $this->mailer->sendCode($email, $code, intdiv($ttl, 60));
        }
        return $pause($sent);
    }

    /**
     * Вход по коду. Если вместе с кодом пришёл пароль, он становится паролем этой почты (регистрация и «забыли пароль»).
     *
     * @param  callable|null  $create  create(email) -> учётки: для покупки подписки, если с этой почтой ещё никого нет
     * @return array{0: string, 1: \Carbon\CarbonImmutable, 2: array} токен, срок, учётки
     */
    public function verifyCode(?string $emailRaw, ?string $code, string $ip, ?array $device = null, ?callable $create = null,
        bool $issueSession = true, ?string $password = null): array
    {
        $email = Security::normalizeEmail($emailRaw);
        if ($password !== null && ($why = Security::weakPassword($password)) !== null) {
            throw ApiError::weakPassword($why);   // до проверки кода: из-за пароля код не тратится
        }
        $this->checkLocks(['email:'.$email, 'ip:'.$ip]);
        $now = Time::now();
        $row = $this->store->latestActiveCode($email, $now);
        $accounts = $row ? $this->store->loginAccountsByEmail($email) : [];
        if (! $row || (! $accounts && ($create === null || $this->store->blocked($email)))) {
            $this->ipFail($email, $ip);
            throw ApiError::invalidCode('неверный или просроченный код', ['attempts_left' => 0]);
        }
        $this->spendCode($row, $email, trim((string) $code), $ip);
        if (! $accounts) {
            $accounts = $create($email);
        }
        if ($password !== null) {
            if ($this->store->passwordHash($email) !== null) {
                $this->store->revokeEmailSessions($email, $now);   // пароль сменили: на других устройствах нужен новый вход
            }
            $this->store->savePassword($email, Security::hashPassword($password), $now);
        }
        if (! $issueSession) {   // вход в веб-админку: сессия приложения не нужна
            return ['', $now, $accounts];
        }
        return $this->openSession($accounts, $device);
    }

    /**
     * Вход по почте и паролю. Чужая почта, почта без пароля и неверный пароль отвечают одинаково.
     *
     * @return array{0: string, 1: \Carbon\CarbonImmutable, 2: array}|int токен, срок, учётки; число - пароль верный, но это суперадмин:
     *                                                                    код ушёл на почту, следующее письмо через столько секунд
     */
    public function login(?string $emailRaw, string $password, string $ip, ?array $device = null, ?string $code = null): array|int
    {
        $email = Security::normalizeEmail($emailRaw);
        // почта с адресом - чтобы чужой перебор не закрыл вход хозяину; почта и адрес по отдельности - от перебора с разных сторон
        $limits = [
            'pw:'.hash('sha256', $email.'|'.$ip) => (int) $this->cfg('password_fail_limit'),
            'pwmail:'.hash('sha256', $email) => (int) $this->cfg('password_mail_fail_limit'),
            'pwip:'.$ip => (int) $this->cfg('password_ip_fail_limit'),
        ];
        $this->checkLocks(array_keys($limits));
        $hash = $this->store->passwordHash($email);
        $accounts = $hash !== null ? $this->store->loginAccountsByEmail($email) : [];
        $hashed = $hash ?? (self::$noHash ??= Security::hashPassword(Security::newToken()));
        $latin = Security::latinKeys($password);   // забыли переключить раскладку; прежние пароли с кириллицей подходят как есть
        $match = Security::checkPassword($password, $hashed) || ($latin !== $password && Security::checkPassword($latin, $hashed));
        if (! $match || ! $accounts) {
            $now = Time::now();
            foreach ($limits as $scope => $limit) {
                if ($this->store->addFail($scope, $now, $limit, (int) $this->cfg('password_lock_seconds'))) {
                    Log::warning('блокировка входа по паролю: '.strtok($scope, ':')." / {$ip}");
                }
            }
            throw ApiError::invalidPassword('почта или пароль не подошли');
        }
        $this->store->clearFails(array_key_first($limits));
        if (in_array('admin', array_column($accounts, 'role'), true)) {   // суперадмин управляет серверами: одного пароля мало
            if ($code === null || trim($code) === '') {
                return $this->requestCode($email, $ip);
            }
            return $this->verifyCode($email, $code, $ip, $device);
        }
        return $this->openSession($accounts, $device);
    }

    /** Сверяет код и гасит его; неверный - ошибка с числом оставшихся попыток, а после последней почта закрыта на час. */
    private function spendCode(array $row, string $email, string $code, string $ip): void
    {
        $now = Time::now();
        $max = (int) $this->cfg('code_max_attempts');
        $attempts = $this->store->bumpAttempt((int) $row['id']);
        if (! (ctype_digit($code) && strlen($code) === 4 && Security::checkCode((string) $this->cfg('secret'), $email, $code, $row['code_hash']))) {
            $this->ipFail($email, $ip);
            if ($attempts >= $max) {
                $lock = (int) $this->cfg('lock_seconds');
                $this->store->markCodeUsed((int) $row['id'], $now);
                $this->store->lock('email:'.$email, $now->addSeconds($lock), $now);
                Log::warning("блокировка входа: {$email} / {$ip}");
                throw ApiError::locked('слишком много попыток, повторите позже', ['retry_after' => $lock]);
            }
            throw ApiError::invalidCode('неверный код', ['attempts_left' => max($max - $attempts, 0)]);
        }
        $this->store->markCodeUsed((int) $row['id'], $now);
        $this->store->clearFails('email:'.$email);
    }

    /** @return array{0: string, 1: \Carbon\CarbonImmutable, 2: array} токен, срок, учётки */
    private function openSession(array $accounts, ?array $device): array
    {
        $now = Time::now();
        $primary = $accounts[0];
        $deviceId = null;
        if ($device && ! empty($device['push_token'])) {
            $deviceId = $this->store->upsertDevice((int) $primary['id'], $device['platform'] ?? 'android', $device['name'] ?? null, $device['push_token'], $now);
        }
        $token = Security::newToken();
        $expires = $now->addDays((int) $this->cfg('session_days'));
        $this->store->createSession((int) $primary['id'], $deviceId, Security::hashToken($token), $expires, $now);
        return [$token, $expires, $accounts];
    }

    private function ipFail(string $email, string $ip): void
    {
        $until = $this->store->addFail('ip:'.$ip, Time::now(), (int) $this->cfg('ip_fail_limit'), (int) $this->cfg('lock_seconds'));
        if ($until) {
            Log::warning("блокировка входа: (ip) / {$ip}");
        }
    }

    public function authenticate(string $token): Principal
    {
        if ($token === '') {
            throw ApiError::unauthorized('нужен вход');
        }
        $now = Time::now();
        $sess = $this->store->getSession(Security::hashToken($token), $now);
        if (! $sess) {
            throw ApiError::unauthorized('сессия недействительна');
        }
        $user = $this->store->getUserById((int) $sess['user_id']);
        if (! $user) {
            throw ApiError::unauthorized('доступ отозван');
        }
        // вход - по почте: ключ, на котором открыта сессия, мог быть заменён новым, а у человека остались другие ключи
        $accounts = $this->store->loginAccountsByEmail($user['email']);
        if (! $accounts) {
            throw ApiError::unauthorized('доступ отозван');
        }
        // пока приложением пользуются, входить заново не нужно: срок отсчитывается от последнего дня
        $expires = $now->addDays((int) $this->cfg('session_days'));
        if ($sess['expires_at'] < $expires->subDay()) {
            $this->store->extendSession((int) $sess['session_id'], $expires);
        } else {
            $expires = $sess['expires_at'];
        }
        return new Principal((int) $sess['session_id'], (int) $user['id'], $user['email'], $accounts, $token, $expires);
    }

    public function logout(string $token): void
    {
        $this->store->revokeSession(Security::hashToken($token), Time::now());
    }
}
