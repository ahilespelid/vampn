<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\Security;
use App\Support\Time;
use Illuminate\Support\Facades\Log;

/** Вход по коду на почту: лимиты, блокировки, сессии (server/api/vampn_api/auth_service.py). */
class AuthService
{
    public function __construct(private Store $store, private Mailer $mailer) {}

    private function cfg(string $k): mixed
    {
        return config('vampn.'.$k);
    }

    private function checkLocks(string $email, string $ip): void
    {
        $now = Time::now();
        foreach (['email:'.$email, 'ip:'.$ip] as $scope) {
            $until = $this->store->getLock($scope, $now);
            if ($until) {
                throw ApiError::locked('слишком много попыток, повторите позже', ['retry_after' => (int) $now->diffInSeconds($until)]);
            }
        }
    }

    /** Ответ одинаков для известной и неизвестной почты; письмо уходит только известной (при покупке - любой). */
    public function requestCode(?string $emailRaw, string $ip, bool $allowUnknown = false): void
    {
        $email = Security::normalizeEmail($emailRaw);
        if (! Security::validEmail($email)) {
            return;
        }
        $this->checkLocks($email, $ip);
        $now = Time::now();
        if ($this->store->countCodesSince($email, $now->subHour()) >= (int) $this->cfg('codes_per_hour')) {
            throw ApiError::locked('слишком много запросов кода, повторите позже', ['retry_after' => 3600]);
        }
        $known = $allowUnknown || (bool) $this->store->loginAccountsByEmail($email);
        $code = Security::newCode();
        $ttl = (int) $this->cfg('code_ttl_seconds');
        $this->store->insertCode($email, Security::hashCode((string) $this->cfg('secret'), $email, $code), $now->addSeconds($ttl), $ip, $now);
        if ($known) {
            $this->mailer->sendCode($email, $code, intdiv($ttl, 60));
        }
    }

    /**
     * @param  callable|null  $create  create(email) -> учётки: для покупки подписки, если с этой почтой ещё никого нет
     * @return array{0: string, 1: \Carbon\CarbonImmutable, 2: array} токен, срок, учётки
     */
    public function verifyCode(?string $emailRaw, ?string $code, string $ip, ?array $device = null, ?callable $create = null,
        bool $issueSession = true): array
    {
        $email = Security::normalizeEmail($emailRaw);
        $code = trim((string) $code);
        $this->checkLocks($email, $ip);
        $now = Time::now();
        $row = $this->store->latestActiveCode($email, $now);
        $accounts = $row ? $this->store->loginAccountsByEmail($email) : [];
        if (! $row || (! $accounts && $create === null)) {
            $this->ipFail($email, $ip);
            throw ApiError::invalidCode('неверный или просроченный код', ['attempts_left' => 0]);
        }
        $max = (int) $this->cfg('code_max_attempts');
        $attempts = $this->store->bumpAttempt((int) $row['id']);
        $left = max($max - $attempts, 0);
        $secret = (string) $this->cfg('secret');
        if (! (ctype_digit($code) && strlen($code) === 4 && Security::checkCode($secret, $email, $code, $row['code_hash']))) {
            $this->ipFail($email, $ip);
            if ($attempts >= $max) {
                $lock = (int) $this->cfg('lock_seconds');
                $this->store->markCodeUsed((int) $row['id'], $now);
                $this->store->lock('email:'.$email, $now->addSeconds($lock), $now);
                Log::warning("блокировка входа: {$email} / {$ip}");
                throw ApiError::locked('слишком много попыток, повторите позже', ['retry_after' => $lock]);
            }
            throw ApiError::invalidCode('неверный код', ['attempts_left' => $left]);
        }
        $this->store->markCodeUsed((int) $row['id'], $now);
        $this->store->clearFails('email:'.$email);
        if (! $accounts) {
            $accounts = $create($email);
        }
        if (! $issueSession) {   // вход в веб-админку: сессия приложения не нужна
            return ['', $now, $accounts];
        }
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
        return new Principal((int) $sess['session_id'], (int) $user['id'], $user['email'], $accounts, $token);
    }

    public function logout(string $token): void
    {
        $this->store->revokeSession(Security::hashToken($token), Time::now());
    }
}
