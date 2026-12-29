<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\Cells;
use App\Support\EmergencyParse;
use App\Support\JobPending;
use App\Support\KeyNames;
use App\Support\KeyPool;
use App\Support\Settings;
use App\Support\PersonSettings;
use App\Support\Security;
use App\Support\Subs;
use App\Support\Time;
use App\Support\VampnArgs;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/**
 * Действия суперадмина - одни и те же правила для API приложений (/v1/admin/...) и веб-админки (/admin):
 * люди и ключи, подписка, ячейки и серверы, кабинеты хостинга, аварийный сервер, рассылка.
 * Команды vampn идут через журнал заданий; $by - почта суперадмина (видна в журнале).
 * Подтверждения опасных действий («confirm») проверяет вызывающий: API - полем запроса, веб-админка - окном.
 */
class AdminOps
{
    public const MAIL_TEST_PAUSE = 60;
    public const ALERT_TEST_TEXT = "Проверка тревоги из приложения vampn: если вы читаете это письмо, письма-тревоги доходят.\n";
    public const EM_ADD_LIMIT = 5;
    /** vampn celltest: адрес, туннель и временный VPN - обычно 10-30 с, в худшем случае (адрес молчит, трасса) около 2 мин */
    public const CELL_TEST_TIMEOUT = 150;
    public const EM_ADD_WINDOW = 600;
    public const EXTEND_MAX = 36;

    /** сколько веб-админка ждёт долгую команду, дальше она идёт сама (0 - ждать до конца, как API) */
    private int $waitMax = 0;

    public function __construct(public Core $core) {}

    /** Копия, которая не ждёт долгие команды дольше $seconds: дальше они идут сами (JobPending с номером задания). */
    public function patient(int $seconds): static
    {
        $c = clone $this;
        $c->waitMax = $seconds;
        return $c;
    }

    /** vampn от имени суперадмина; $soft - можно не дожидаться конца (у команды нет шагов в базе после неё). */
    public function vampn(string $by, bool $soft = true): Vampn
    {
        $meta = ['source' => 'admin', 'by' => $by];
        if ($soft && $this->waitMax > 0) {
            $meta['wait_max'] = $this->waitMax;
        }
        return $this->core->vampn->with($meta);
    }

    private function cmd(string $by, string $sub, string $arg = '', string $stdin = '', ?int $cell = null, int $timeout = 0): array
    {
        $r = $this->vampn($by)->runJob($sub, $arg, $stdin, $cell, $timeout);
        return ['ok' => true, 'text' => $r->out, 'job' => $r->jobId];
    }

    public static function cellNo(int $n, int $lo = 1): int
    {
        if ($n < $lo || $n > VampnArgs::CELL_MAX) {
            throw ApiError::badRequest('плохой номер ячейки');
        }
        return $n;
    }

    // =====================================================================================================================
    // люди и ключи
    // =====================================================================================================================

    public function userRow(string $name): array
    {
        $u = Security::validName($name) ? $this->core->store->getUser($name) : null;
        if (! $u) {
            throw ApiError::notFound('нет такого пользователя');
        }
        return $u;
    }

    private function activeUser(string $name): array
    {
        $u = $this->userRow($name);
        if (! $u['active']) {
            throw ApiError::conflict('ключ отключён: сначала включите его');
        }
        return $u;
    }

    public function users(): array
    {
        $now = $this->core->now();
        return array_map(fn ($u) => [
            'id' => (int) $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'role' => $u['role'], 'active' => (bool) $u['active'],
            'revoked_at' => Time::iso($u['revoked_at']), 'revoked_reason' => $u['revoked_reason'], 'created_at' => Time::iso($u['created_at']),
            'subscription_exempt' => (bool) $u['subscription_exempt'], 'paid_until' => Time::iso($u['paid_until']),
            'reminded_at' => Time::iso($u['reminded_at']), 'cell' => $u['cell'] !== null ? (int) $u['cell'] : null,
            'subscription' => Subs::subscriptionView($u, $now),
        ], $this->core->store->listUsers());
    }

    public function events(?string $name): array
    {
        $uid = $name ? (int) $this->userRow($name)['id'] : null;
        return array_map(fn ($e) => ['id' => (int) $e['id'], 'name' => $e['name'], 'event' => $e['event'], 'old_value' => $e['old_value'],
            'new_value' => $e['new_value'], 'source' => $e['source'], 'created_at' => Time::iso($e['created_at'])], $this->core->store->listEvents($uid));
    }

    /**
     * Имя для нового ключа человека: есть ключи - следующий номер по правилу (admin → admin2, admin3),
     * имя чужого ключа пропускается; новый человек - null (имя пишет суперадмин).
     */
    public function suggestName(string $email): ?string
    {
        $email = Security::normalizeEmail($email);
        if (! Security::validEmail($email)) {
            return null;
        }
        $store = $this->core->store;
        $keys = $store->keysByEmail($email);
        $base = KeyNames::base($keys);
        if ($base === null) {
            return null;
        }
        $live = array_column(array_filter($keys, fn ($k) => ! empty($k['active'])), 'name');
        for ($n = 1; $n < 1000; $n++) {
            $name = KeyNames::nth($base, $n);
            $u = $store->getUser($name);
            if (! $u || (! $u['active'] && strcasecmp((string) $u['email'], $email) === 0 && ! in_array($name, $live, true))) {
                return $name;
            }
        }
        return null;
    }

    /**
     * Выдать ключ: новый человек или ещё один ключ человеку (сверх трёх - можно). С ячейкой (0 - самая свободная)
     * vampn сразу заводит ключ, без неё ключ заведёт синхронизация. Новый ключ получает подписку
     * человека: «без подписки» и срок - как у остальных его ключей.
     *
     * @return array{id: int, note: string, placed: bool, name: string}
     */
    public function createUser(string $name, string $email, ?string $role, ?int $cell, string $by): array
    {
        $store = $this->core->store;
        $name = trim($name);
        $email = Security::normalizeEmail($email);
        if (! Security::validName($name) || ! Security::validEmail($email)) {
            throw ApiError::badRequest('плохое имя или почта');
        }
        if ($cell !== null && ($cell < 0 || $cell > VampnArgs::CELL_MAX)) {
            throw ApiError::badRequest('плохой номер ячейки');
        }
        $this->notBlocked($email);
        $existing = $store->getUser($name);
        if ($existing && $existing['active']) {
            throw ApiError::conflict('пользователь уже есть');
        }
        [$exempt, $paid] = KeyPool::inheritedSubscription($store->keysByEmail($email));
        $placed = '';
        if ($cell !== null) {
            // vampn сам дописывает строку «ИМЯ ПОЧТА ЯЧЕЙКА» в users.conf (без номера - в самую свободную) и применяет её
            $arg = implode(' ', array_filter([$name, $email, $cell ? (string) $cell : '']));
            VampnArgs::build('add', $arg);
            Log::warning("ADD user={$name} cell=".($cell ?: 'auto')." by {$by}");
            $placed = trim($this->vampn($by, soft: false)->runOk('add', $arg, timeout: 180));
        }
        $uid = null;
        if ($placed !== '') {
            $now = $store->getUser($name);
            if ($now && $now['active']) {
                $uid = (int) $now['id'];
            } else {
                $existing = $now;
            }
        }
        if ($uid === null) {
            if ($existing) {
                $store->restoreUser($name, $email);
                $store->addEvent((int) $existing['id'], 'restored', $existing['email'], $email, 'app');
                $uid = (int) $existing['id'];
            } else {
                $uid = $store->createUser($name, $email, $role ?? 'user');
                $store->addEvent($uid, 'created', null, $email, 'app');
            }
        }
        if ($role !== null && $role !== ($store->getUserById($uid)['role'] ?? 'user')) {
            $store->setRole($name, $role);
        }
        if ($exempt || $paid) {   // подписка одна на человека
            $store->setSubscription($uid, $exempt, $paid);
        }
        return ['id' => $uid, 'name' => $name, 'placed' => $placed !== '',
            'note' => $placed !== '' ? $placed : 'ключ появится в приложении в течение минуты'];
    }

    /**
     * Выпустить доступ по почте: человеку уходит письмо, где взять приложение и как войти (без ключа), доступ бесплатно ($months = null) или на срок.
     * У кого доступ уже открыт, тот получает ещё один ключ, а подписка остаётся прежней. $limit - сколько всего ключей можно новому человеку.
     *
     * @return array{id: int, note: string, placed: bool, name: string, kept: bool}
     */
    public function issueAccess(string $email, ?int $months, ?string $name, int $cell, string $by, ?int $limit = null): array
    {
        $store = $this->core->store;
        $email = Security::normalizeEmail($email);
        if (! Security::validEmail($email)) {
            throw ApiError::badRequest('плохая почта');
        }
        if ($months !== null && ($months < 1 || $months > self::EXTEND_MAX)) {
            throw ApiError::badRequest('срок: 1-'.self::EXTEND_MAX.' месяцев');
        }
        $this->notBlocked($email);
        $now = $this->core->now();
        $kept = false;
        $free = null;
        foreach (KeyPool::pool($store->keysByEmail($email)) as $k) {
            $state = Subs::accountState($k, $now);
            $kept = $kept || in_array($state, Subs::ALLOWED_STATES, true);
            $free = $state === 'free' || in_array($k['revoked_reason'], KeyPool::PAY_REASONS, true) ? $k : $free;
        }
        if (! $kept && $free && trim((string) $name) === '' && ! $cell) {   // ключ уже есть (бесплатные дни или ждёт оплаты): второй не нужен, открываем доступ
            if ($limit !== null) {
                $this->saveLimit($email, $limit, Settings::int($months === null ? 'open_key_limit' : 'key_limit'));
            }
            $this->core->subs->open($email, $months, $now);
            $this->core->mailer->sendWelcome($email);
            return ['id' => (int) $free['id'], 'name' => $free['name'], 'placed' => false, 'note' => 'ключ у человека уже есть, доступ открыт', 'kept' => false];
        }
        if (! $kept && $limit !== null) {
            $this->saveLimit($email, $limit, Settings::int($months === null ? 'open_key_limit' : 'key_limit'));
        }
        $name = trim((string) $name) ?: ($this->suggestName($email) ?? Subs::prettyName(fn ($n) => $store->nameTaken($n)));
        try {
            $r = $this->createUser($name, $email, null, $cell, $by);
        } catch (JobPending $e) {
            // vampn не успел ответить, но ключ заведёт: условия доступа записываем сейчас, иначе он заработает без них
            [$exempt, $paid] = KeyPool::inheritedSubscription($store->keysByEmail($email));
            if ($u = $store->getUser($name)) {
                $store->restoreUser($name, $email);
                $uid = (int) $u['id'];
            } else {
                $uid = $store->createUser($name, $email, 'user');
                $store->addEvent($uid, 'created', null, $email, 'app');
            }
            $kept ? $store->setSubscription($uid, $exempt, $paid) : $this->core->subs->open($email, $months, $now);
            $kept || $this->core->mailer->sendWelcome($email);
            throw $e;
        }
        if (! $kept) {
            $this->core->subs->open($email, $months, $now);
            $this->core->mailer->sendWelcome($email);
        }
        return $r + ['kept' => $kept];
    }

    /**
     * Изменить человека и его ключ. Поля (любые, можно несколько):
     *   email, role (admin|user), subscription_exempt (bool), active (bool);
     *   срок подписки - одно из: extend_months (1..36, от конца оплаченного или от сейчас), paid_until (дата в будущем;
     *   null - снять срок: «без срока», ключи работают), cancel_subscription (true - снять подписку: срок и «без подписки»
     *   убираются, ключи человека отключаются, ему уходит письмо; войти и оплатить снова он может).
     * Срок и «без подписки» - про человека (все его ключи). Продление включает ключи, отключённые за неоплату.
     *
     * @return array{ok: true, notes: list<string>, subscription: array}
     */
    public function patchUser(string $name, array $b, string $by): array
    {
        $store = $this->core->store;
        $u = $this->userRow($name);
        $this->notBlocked($u['email']);
        $now = $this->core->now();
        $notes = [];
        $has = fn (string $k) => array_key_exists($k, $b);
        $periodOps = array_filter([$has('extend_months') && $b['extend_months'] !== null, $has('paid_until'),
            ! empty($b['cancel_subscription'])]);
        if (count($periodOps) > 1) {
            throw ApiError::badRequest('срок подписки: что-то одно - продлить, до даты или снять');
        }
        $until = null;
        if ($has('paid_until') && $b['paid_until'] !== null && $b['paid_until'] !== '') {
            $until = self::parseUntil((string) $b['paid_until']);
            if ($until <= $now) {
                throw ApiError::badRequest('дата окончания подписки должна быть в будущем');
            }
        }
        $months = ($has('extend_months') && $b['extend_months'] !== null) ? (int) $b['extend_months'] : null;
        if ($months !== null && ($months < 1 || $months > self::EXTEND_MAX)) {
            throw ApiError::badRequest('продлить можно на 1-'.self::EXTEND_MAX.' месяцев');
        }
        $admins = fn () => count(array_filter($store->listUsers(), fn ($x) => $x['role'] === 'admin' && $x['active']));
        if (! empty($b['cancel_subscription']) && $u['role'] === 'admin') {
            throw ApiError::conflict('у суперадмина подписки нет: сначала смените роль');
        }

        if (($b['email'] ?? null) !== null) {
            $email = Security::normalizeEmail($b['email']);
            if (! Security::validEmail($email)) {
                throw ApiError::badRequest('плохая почта');
            }
            if ($email !== $u['email']) {
                $this->notBlocked($email);
                $store->setEmail($name, $email);
                if (! array_filter($store->keysByEmail((string) $u['email']), fn ($k) => ! KeyPool::gone($k))) {
                    PersonSettings::move((string) $u['email'], $email);
                }
                $store->addEvent((int) $u['id'], 'email_changed', $u['email'], $email, 'app');
                $notes[] = 'почта изменена';
                $u['email'] = $email;
            }
        }
        if (($b['role'] ?? null) !== null && $b['role'] !== $u['role']) {
            if (! in_array($b['role'], ['admin', 'user'], true)) {
                throw ApiError::badRequest('роль: admin или user');
            }
            if ($u['role'] === 'admin' && $admins() <= 1) {
                throw ApiError::conflict('нельзя снять роль с последнего суперадмина');
            }
            $store->setRole($name, $b['role']);
            $store->addEvent((int) $u['id'], 'role_changed', $u['role'], $b['role'], 'app');
            $notes[] = $b['role'] === 'admin' ? 'теперь суперадмин' : 'теперь обычный пользователь';
            $u['role'] = $b['role'];
        }
        if (($b['subscription_exempt'] ?? null) !== null && (bool) $u['subscription_exempt'] !== (bool) $b['subscription_exempt']) {
            $store->setExemptEmail($u['email'], (bool) $b['subscription_exempt']);   // отметка про человека: на все его ключи
            $store->addEvent((int) $u['id'], 'exempt_changed', $u['subscription_exempt'] ? 'true' : 'false', $b['subscription_exempt'] ? 'true' : 'false', 'app');
            $notes[] = $b['subscription_exempt'] ? 'без подписки' : 'отметка «без подписки» снята';
            foreach ($b['subscription_exempt'] ? KeyPool::pool($store->keysByEmail($u['email'])) : [] as $k) {   // ключи, ждавшие оплаты, включаются
                if (! $k['active'] && in_array($k['revoked_reason'], KeyPool::PAY_REASONS, true)) {
                    $this->core->subs->activate($store->getUserById((int) $k['id']), $now);
                    $notes[] = "ключ {$k['name']} включён";
                }
            }
        }

        $pool = fn () => KeyPool::pool($store->keysByEmail($u['email']));
        $was = self::untilText(self::paidOf($pool()));
        if ($months !== null) {
            $paid = self::paidOf($pool());
            $until = Subs::addMonths(($paid && $paid > $now) ? $paid : $now, $months);
        }
        if ($until !== null) {
            $store->setPaidUntilEmail($u['email'], $until);
            $store->addEvent((int) $u['id'], 'subscription_changed', $was, self::untilText($until), 'app');
            foreach ($pool() as $k) {   // ключи, отключённые за неоплату, включаются (как после оплаты)
                if (! $k['active'] && in_array($k['revoked_reason'], KeyPool::PAY_REASONS, true)) {
                    $this->core->subs->activate($store->getUserById((int) $k['id']), $now);
                    $notes[] = "ключ {$k['name']} включён";
                }
            }
            $notes[] = 'подписка до '.$until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y');
            Log::warning("SUBSCRIPTION {$u['email']} until {$until} by {$by}");
        } elseif ($has('paid_until')) {
            $store->setPaidUntilEmail($u['email'], null);
            $store->addEvent((int) $u['id'], 'subscription_changed', $was, 'без срока', 'app');
            $notes[] = 'срок подписки снят: ключи работают, продлевать пока не нужно';
            Log::warning("SUBSCRIPTION {$u['email']} cleared by {$by}");
        } elseif (! empty($b['cancel_subscription'])) {
            $notes = [...$notes, ...$this->cancelSubscription($u, $was, $now, $by)];
        }

        if (($b['active'] ?? null) !== null) {
            $u = $store->getUser($name) ?? $u;
            if ((bool) $u['active'] !== (bool) $b['active']) {
                $notes = [...$notes, ...($b['active'] ? $this->restoreKey($name, $by) : $this->revokeKey($name, $by))];
            }
        }
        $fresh = $store->getUser($name) ?? $u;
        return ['ok' => true, 'notes' => $notes, 'subscription' => Subs::subscriptionView($fresh, $now)];
    }

    /**
     * Отозвать ключ: перестаёт работать сразу (vampn del, а не через минуту синхронизацией - у неё предел 2 ключа за раз),
     * входы с ним закрываются; запись, история и передача другу остаются, вернуть можно. Последнего суперадмина - нельзя.
     *
     * @return list<string>
     */
    public function revokeKey(string $name, string $by): array
    {
        $store = $this->core->store;
        $u = $this->userRow($name);
        $now = $this->core->now();
        if (! $u['active']) {
            throw ApiError::conflict('ключ уже отозван');
        }
        if ($u['role'] === 'admin' && $store->activeAdminCount() <= 1) {
            throw ApiError::conflict('нельзя отозвать последнего суперадмина');
        }
        $notes = [];
        $sh = $this->core->liveShare((int) $u['id'], $now);
        if ($sh && $sh['status'] === 'offered') {   // код QR или файла ещё не приняли - больше не действует
            $this->core->finishShare($sh, 'cancelled', $by);
            $notes[] = 'передача по коду отменена';
        }
        $done = $this->vampnDel($name, $by);
        $store->revokeUser($name, 'revoked_in_app', $now);
        $store->revokeUserSessions([(int) $u['id']], $now);
        $store->addEvent((int) $u['id'], 'revoked', null, 'revoked_in_app', 'app');
        $this->core->notifyPerson($u['email'], sprintf('Ключ VPN «%s» отозван администратором', KeyPool::profile($u) ?? $name));
        Log::warning("KEY REVOKED {$name} by {$by}");
        $notes[] = 'ключ отозван: '.($done ?? 'перестал работать на серверах').'; вернуть можно';
        if ($sh && $sh['status'] === 'accepted') {
            $notes[] = "у {$sh['to_email']} он тоже не работает, пока ключ отозван";
        }
        return $notes;
    }

    /**
     * Вернуть отозванный ключ: vampn add в ячейку первого работающего ключа человека (нет такой - выберет vampn),
     * с новыми ключами шифрования. Удалённый и заменённый ключ не возвращается: человеку выдают новый.
     *
     * @return list<string>
     */
    public function restoreKey(string $name, string $by): array
    {
        $store = $this->core->store;
        $u = $this->userRow($name);
        if ($u['active']) {
            throw ApiError::conflict('ключ и так работает');
        }
        if (KeyPool::gone($u)) {
            throw ApiError::conflict($u['revoked_reason'] === 'deleted'
                ? 'ключ удалён: вернуть его нельзя, выдайте человеку новый'
                : 'это запись истории: ключ заменён новым');
        }
        $this->notBlocked($u['email']);
        return $this->restoreRow($u, $by);
    }

    private function restoreRow(array $u, string $by): array
    {
        [$store, $name] = [$this->core->store, $u['name']];
        $cell = $this->core->personCell($u['email']);
        $note = $this->vampnAdd($u, $cell, $by);
        $store->restoreUser($name, $u['email']);
        $store->addEvent((int) $u['id'], 'restored', null, $u['email'], 'app');
        Log::warning("KEY RESTORED {$name} by {$by}");
        return ['ключ возвращён: '.$note];
    }

    private function notBlocked(?string $email): void
    {
        if ($this->core->store->blocked((string) $email)) {
            throw ApiError::conflict('человек заблокирован: сначала разблокируйте его');
        }
        if (PersonSettings::pausedAt((string) $email)) {
            throw ApiError::conflict('доступ на паузе: сначала снимите с паузы');
        }
    }

    /**
     * Заблокировать человека: все его ключи перестают работать, входы закрываются, войти и зарегистрироваться этой почтой
     * нельзя. Прежнее состояние каждого ключа помнит история (old_value), по нему ключи возвращает unblockPerson.
     *
     * @return array{ok: true, notes: list<string>}
     */
    public function blockPerson(string $email, string $by): array
    {
        $store = $this->core->store;
        $email = Security::normalizeEmail($email);
        $now = $this->core->now();
        $keys = array_values(array_filter($store->keysByEmail($email), fn ($k) => ! KeyPool::gone($k)));
        if (! $keys) {
            throw ApiError::notFound('нет такого человека');
        }
        if (in_array('admin', array_column($keys, 'role'), true)) {
            throw ApiError::conflict('суперадмина заблокировать нельзя: сначала снимите с него права');
        }
        $keys = array_values(array_filter($keys, fn ($k) => $k['active'] || $k['revoked_reason'] !== KeyPool::BLOCKED));
        if (! $keys) {
            throw ApiError::conflict('человек уже заблокирован');
        }
        // сначала запись в базе: дальше ни входа, ни нового ключа, даже если сервер отвечает долго
        foreach ($keys as $k) {
            $store->revokeUser($k['name'], KeyPool::BLOCKED, $now);
            $store->addEvent((int) $k['id'], 'revoked', $k['active'] ? null : ($k['revoked_reason'] ?: 'revoked_in_db'), KeyPool::BLOCKED, 'app');
        }
        $store->revokeEmailSessions($email, $now);
        $notes = ['человек заблокирован, '.KeyPool::count(count($keys)).' отключено, входы закрыты'];
        foreach ($keys as $k) {
            $sh = $this->core->liveShare((int) $k['id'], $now);
            if ($sh && $sh['status'] === 'offered') {
                $this->core->finishShare($sh, 'cancelled', $by);
            }
            if ($k['active'] && ($late = $this->vampnDel($k['name'], $by)) !== null) {
                $notes[] = $k['name'].': '.$late;
            }
        }
        foreach ($this->core->liveIncoming($email) as $sh) {
            if ($sh['status'] === 'accepted') {
                $notes[] = "у него остался ключ, который передал {$sh['owner_email']}: отключите его отдельно";
            }
        }
        Log::warning("PERSON BLOCKED {$email} by {$by}");
        return ['ok' => true, 'notes' => $notes];
    }

    /** Разблокировать: ключи, работавшие до блокировки, включаются, остальные возвращаются в прежнее состояние. */
    public function unblockPerson(string $email, string $by): array
    {
        $store = $this->core->store;
        $email = Security::normalizeEmail($email);
        $keys = array_values(array_filter($store->keysByEmail($email), fn ($k) => ! $k['active'] && $k['revoked_reason'] === KeyPool::BLOCKED));
        if (! $keys) {
            throw ApiError::conflict('человек не заблокирован');
        }
        $notes = ['человек разблокирован'];
        foreach ($keys as $k) {
            $was = $store->blockedFrom((int) $k['id']);
            // пока был заблокирован, доступ могли открыть (оплата): тогда ключ, ждавший оплаты, включается
            $open = $k['subscription_exempt'] || ($k['paid_until'] && $k['paid_until'] > $this->core->now());
            if ($was === null || ($open && in_array($was, KeyPool::PAY_REASONS, true))) {
                $notes = [...$notes, ...$this->restoreRow($k, $by)];
            } else {
                $store->revokeUser($k['name'], $was, $this->core->now());
                $store->addEvent((int) $k['id'], 'revoked', KeyPool::BLOCKED, $was, 'app');
            }
        }
        Log::warning("PERSON UNBLOCKED {$email} by {$by}");
        return ['ok' => true, 'notes' => $notes];
    }

    /** Сколько ключей человек может создать сам; то же число, что у всех на его условиях, - личного не остаётся. */
    public function setKeyLimit(string $email, int $limit, string $by): array
    {
        $store = $this->core->store;
        $email = Security::normalizeEmail($email);
        $keys = array_values(array_filter($store->keysByEmail($email), fn ($k) => ! KeyPool::gone($k)));
        if (! $keys) {
            throw ApiError::notFound('нет такого человека');
        }
        $was = KeyPool::limitFor(false, $keys);
        $this->saveLimit($email, $limit, KeyPool::usualLimit($keys));
        if ($was !== $limit) {
            $store->addEvent((int) $keys[0]['id'], 'key_limit', (string) $was, (string) $limit, 'app');
            Log::warning("KEY LIMIT {$email} {$was} -> {$limit} by {$by}");
        }
        $have = count(KeyPool::counted($keys));
        return ['ok' => true, 'notes' => $have > $limit
            ? ['сейчас у человека '.KeyPool::count($have).': они работают, но новый он создаст, только когда станет меньше '.$limit]
            : ['можно создать до '.$limit.', занято '.$have]];
    }

    private function saveLimit(string $email, int $limit, int $usual): void
    {
        if ($limit < 1 || $limit > PersonSettings::KEYS_MAX) {
            throw ApiError::badRequest('число ключей: от 1 до '.PersonSettings::KEYS_MAX);
        }
        PersonSettings::setKeyLimit($email, $limit === $usual ? null : $limit);
    }

    /** Поставить на паузу: ключи выключаются, дни не идут, войти в приложение можно. */
    public function pausePerson(string $email, string $by): array
    {
        $store = $this->core->store;
        $email = Security::normalizeEmail($email);
        $this->notBlocked($email);
        $now = $this->core->now();
        $keys = array_values(array_filter($store->keysByEmail($email), fn ($k) => $k['active']));
        if (in_array('admin', array_column($keys, 'role'), true)) {
            throw ApiError::conflict('суперадмина поставить на паузу нельзя: сначала снимите с него права');
        }
        if (! $keys) {
            throw ApiError::conflict('у человека нет работающих ключей: ставить на паузу нечего');
        }
        PersonSettings::pause($email, $now);
        foreach ($keys as $k) {
            $this->core->subs->suspend($k['name'], (int) $k['id'], KeyPool::PAUSED, $now);
        }
        Log::warning("PERSON PAUSED {$email} by {$by}");
        return ['ok' => true, 'notes' => ['выключено: '.KeyPool::count(count($keys)).', дни не идут']];
    }

    /** Снять с паузы: оставшиеся дни на месте, ключи, работавшие до неё, снова включены. */
    public function resumePerson(string $email, string $by): array
    {
        $store = $this->core->store;
        $email = Security::normalizeEmail($email);
        if ($store->blocked($email)) {
            throw ApiError::conflict('человек заблокирован: сначала разблокируйте его');
        }
        $now = $this->core->now();
        $was = PersonSettings::endPause($email, $now);
        $keys = array_values(array_filter($store->keysByEmail($email), fn ($k) => KeyPool::paused($k)));
        if (! $was && ! $keys) {
            throw ApiError::conflict('доступ не на паузе');
        }
        foreach ($keys as $k) {
            $this->core->subs->activate($k, $now);
        }
        Log::warning("PERSON RESUMED {$email} by {$by}");
        return ['ok' => true, 'notes' => ['включено: '.KeyPool::count(count($keys)).', оставшиеся дни сохранились']];
    }

    /** Закрыть все входы человека в приложение: ключи работают, но войти нужно заново. */
    public function closeSessions(string $email, string $by): array
    {
        $this->core->store->revokeEmailSessions(Security::normalizeEmail($email), $this->core->now());
        Log::warning("SESSIONS CLOSED {$email} by {$by}");
        return ['ok' => true, 'notes' => ['на всех устройствах нужно войти заново, ключи работают']];
    }

    /**
     * Удалить ключ насовсем: перестаёт работать везде (и у друга, если ключ у него), уходит из ключей человека - место
     * освобождается, входы с ним закрываются. Строка и история остаются в базе (запись не стирается). Вернуть нельзя.
     *
     * @return array{ok: true, notes: list<string>}
     */
    public function deleteKey(string $name, string $by): array
    {
        $store = $this->core->store;
        $u = $this->userRow($name);
        $now = $this->core->now();
        if (KeyPool::gone($u)) {
            throw ApiError::conflict($u['revoked_reason'] === 'deleted' ? 'ключ уже удалён' : 'это запись истории: ключ заменён новым');
        }
        $this->notBlocked($u['email']);   // последняя запись о блокировке не должна исчезнуть вместе с ключом
        if ($u['role'] === 'admin' && $u['active'] && $store->activeAdminCount() <= 1) {
            throw ApiError::conflict('нельзя удалить последнего суперадмина');
        }
        $notes = [];
        $sh = $this->core->liveShare((int) $u['id'], $now);
        if ($sh) {
            $this->core->finishShare($sh, 'revoked', $by);
            $notes[] = $sh['status'] === 'accepted' ? "у {$sh['to_email']} ключ тоже перестал работать" : 'передача по коду отменена';
        }
        $done = $u['active'] ? $this->vampnDel($name, $by) : null;
        $store->revokeUser($name, 'deleted', $now);
        $store->revokeUserSessions([(int) $u['id']], $now);
        $store->dropKeyPrefs($name);
        $store->addEvent((int) $u['id'], 'revoked', null, 'deleted', 'app');
        $this->core->notifyPerson($u['email'], sprintf('Ключ VPN «%s» удалён администратором', KeyPool::profile($u) ?? $name));
        Log::warning("KEY DELETED {$name} by {$by} (admin)");
        array_unshift($notes, 'ключ удалён'.($done ? ': '.$done : '').'; место у человека освободилось, запись осталась в истории');
        return ['ok' => true, 'notes' => $notes];
    }

    /** vampn del сразу; null - сделано, иначе что вышло (идёт заданием или уберёт синхронизация). */
    private function vampnDel(string $name, string $by): ?string
    {
        try {
            $this->vampn($by)->runOk('del', $name, timeout: 180);
            return null;
        } catch (JobPending $e) {
            return "сервер ещё убирает его (задание #{$e->jobId})";
        } catch (ApiError $e) {
            Log::warning("vampn del {$name} не прошёл ({$e->getMessage()}): ключ уберёт синхронизация");
            return 'сервер VPN не ответил - уберёт синхронизация в течение минуты';
        }
    }

    /** vampn add сразу; не вышло - заведёт синхронизация по отметке в базе. */
    private function vampnAdd(array $u, ?int $cell, string $by): string
    {
        $arg = implode(' ', array_filter([$u['name'], $u['email'], $cell ? (string) $cell : '']));
        try {
            $out = trim($this->vampn($by)->runOk('add', $arg, timeout: 180));
            return $out !== '' ? $out : 'появится в приложении в течение минуты';
        } catch (JobPending $e) {
            return "заводится на сервере (задание #{$e->jobId}), появится в приложении";
        } catch (ApiError $e) {
            Log::warning("vampn add {$u['name']} не прошёл ({$e->getMessage()}): ключ добавит синхронизация");
            return 'сервер VPN не ответил - ключ заведётся сам в течение минуты';
        }
    }

    /** Снять подписку: срок и «без подписки» убираются, работающие ключи человека отключаются, ему уходит письмо. */
    private function cancelSubscription(array $u, string $was, CarbonImmutable $now, string $by): array
    {
        $store = $this->core->store;
        $notes = [];
        if ($u['subscription_exempt']) {
            $store->setExemptEmail($u['email'], false);
            $store->addEvent((int) $u['id'], 'exempt_changed', 'true', 'false', 'app');
        }
        $store->setPaidUntilEmail($u['email'], null);
        $store->addEvent((int) $u['id'], 'subscription_changed', $was, 'снята', 'app');
        $off = [];
        foreach (KeyPool::pool($store->keysByEmail($u['email'])) as $k) {
            if ($k['active'] && $k['role'] !== 'admin') {
                $this->core->subs->suspend($k['name'], (int) $k['id'], 'subscription_expired', $now);
                $off[] = $k['name'];
            }
        }
        if ($off) {
            $this->core->mailer->sendText($u['email'], 'vampn: подписка снята', Subs::cancelledText($off));
            $notes[] = 'подписка снята, отключены: '.implode(', ', $off).'; письмо отправлено';
        } else {
            $notes[] = 'подписка снята';
        }
        Log::warning("SUBSCRIPTION {$u['email']} cancelled by {$by}: ".implode(',', $off));
        return $notes;
    }

    /** Самый дальний срок среди ключей человека. */
    private static function paidOf(array $keys): ?CarbonImmutable
    {
        $paid = null;
        foreach ($keys as $k) {
            if (! empty($k['paid_until']) && ($paid === null || $k['paid_until'] > $paid)) {
                $paid = $k['paid_until'];
            }
        }
        return $paid;
    }

    private static function untilText(?CarbonImmutable $t): string
    {
        return $t ? 'до '.$t->setTimezone(config('vampn.admin_tz'))->format('d.m.Y H:i') : 'без срока';
    }

    /** Дата окончания: «ГГГГ-ММ-ДД» - до конца этого дня по времени админки, иначе дата со временем (ISO 8601). */
    public static function parseUntil(string $text): CarbonImmutable
    {
        $text = trim($text);
        try {
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $text)) {
                return CarbonImmutable::createFromFormat('!Y-m-d', $text, config('vampn.admin_tz'))->endOfDay()->utc();
            }
            return CarbonImmutable::parse($text)->utc();
        } catch (\Throwable) {
            throw ApiError::badRequest('плохая дата окончания подписки');
        }
    }

    /** Ключ человека для суперадмина: ссылка vpn:// и .conf (для QR). Секреты - в базе не хранятся. */
    public function keyLink(string $name, string $by): array
    {
        $u = $this->activeUser($name);
        $v = $this->vampn($by, soft: false);
        $link = VampnArgs::extractLink($v->runOk('link', $name));
        try {
            $conf = trim($v->runOk('keyconf', $name)) ?: null;
        } catch (ApiError) {
            $conf = null;
        }
        $friend = $this->core->heldByFriend((int) $u['id'], $this->core->now());
        return ['name' => $name, 'profile' => KeyPool::profile($u), 'link' => $link, 'conf' => $conf, 'with_friend' => $friend['to_email'] ?? null];
    }

    /** Ключи по почте не ходят. Кнопка осталась в старых приложениях: отвечаем честно, а не «отправлено». */
    public const NO_KEY_MAIL = 'ключи на почту больше не отправляем: ключ есть в приложении';

    public function resendKey(string $name, string $by): array
    {
        $this->activeUser($name);
        throw ApiError::conflict(self::NO_KEY_MAIL);
    }

    /** Перевыпустить ключ: новый ключ под тем же именем появляется в приложении, старый перестаёт работать. */
    public function reissueKey(string $name, string $by): array
    {
        $acc = $this->activeUser($name);
        $now = $this->core->now();
        $sh = $this->core->heldByFriend((int) $acc['id'], $now);
        if ($sh) {   // копия у друга после перевыпуска не работает: передача закрывается
            $this->core->store->endShare((int) $sh['id'], 'recalled', $now);
            $this->core->notifyPerson($sh['to_email'], sprintf('Владелец забрал ключ VPN «%s»', $acc['name']));
        }
        [$keyId, $nid] = $this->core->reissueKey($acc, $by);
        Log::warning("KEY REISSUE {$name} by {$by}");
        return ['ok' => true, 'key_id' => $keyId, 'notification_id' => $nid];
    }

    /** Перенести людей в другую ячейку: им уходят новые ключи, старые перестают работать. */
    public function move(array $names, int $cell, string $by): array
    {
        if (! $names || count($names) > VampnArgs::MOVE_MAX_NAMES) {
            throw ApiError::badRequest('перенести можно от 1 до '.VampnArgs::MOVE_MAX_NAMES.' человек за раз');
        }
        foreach ($names as $n) {
            if (! Security::validName($n) || str_starts_with($n, '-')) {
                throw ApiError::badRequest('плохое имя пользователя');
            }
        }
        $arg = implode(' ', [...$names, (string) self::cellNo($cell)]);
        VampnArgs::build('move', $arg);
        Log::warning('MOVE users='.implode(',', $names)." -> cell {$cell} by {$by}");
        return $this->cmd($by, 'move', $arg, timeout: 300);
    }

    // =====================================================================================================================
    // рассылка и проверка почты
    // =====================================================================================================================

    public function resendAll(string $by): array
    {
        return ['ok' => false, 'summary' => self::NO_KEY_MAIL, 'job' => null];
    }

    public function mailStatus(string $by): array
    {
        $res = $this->vampn($by)->run('mailstatus');   // код 1 = у кого-то отправка не удалась; это ответ, а не ошибка
        return ['ok' => $res->code === 0, 'text' => $res->out, 'job' => $res->jobId];
    }

    /** Проверки почты - раз в минуту (письма уходят по-настоящему). */
    private function mailGate(string $kind): void
    {
        $key = 'vampn:mail_gate:'.$kind;
        $prev = Cache::get($key);
        if ($prev && time() - $prev < self::MAIL_TEST_PAUSE) {
            throw ApiError::locked('проверку можно запускать раз в минуту', ['retry_after' => self::MAIL_TEST_PAUSE - (time() - $prev)]);
        }
        Cache::put($key, time(), self::MAIL_TEST_PAUSE);
    }

    /** Тестовое письмо - только самому суперадмину. */
    public function mailTest(string $by): array
    {
        $this->mailGate('test');
        return ['to' => $by] + $this->cmd($by, 'mailtest', $by, timeout: 90);
    }

    public function mailAlert(string $by): array
    {
        $this->mailGate('alert');
        $r = $this->cmd($by, 'alert', VampnArgs::ALERT_TEST_ARG, stdin: self::ALERT_TEST_TEXT, timeout: 90);
        $r['text'] = trim($r['text']) !== '' ? trim($r['text']) : 'Письмо-тревога отправлено на адрес ALERT_EMAIL из настроек vampn.';
        return $r;
    }

    // =====================================================================================================================
    // ячейки и серверы
    // =====================================================================================================================

    public function cells(string $by): array
    {
        return Cells::parseCells($this->vampn($by, soft: false)->runOk('cells'));
    }

    /** Ячейки для списков выбора в веб-админке: минута в кэше (каждое окно не гоняет vampn cells). */
    public function cellsCached(string $by, bool $fresh = false): array
    {
        if ($fresh) {
            Cache::forget('vampn:cells');
        }
        return Cache::remember('vampn:cells', 60, fn () => $this->cells($by));
    }

    public function cellStatus(int $n, string $by): array
    {
        return $this->cmd($by, 'status', cell: self::cellNo($n));
    }

    public function cellRotate(int $n, bool $force, string $by): array
    {
        Log::warning("CELL ROTATE cell={$n} by {$by}");
        return $this->cmd($by, 'rotate', $force ? '--force' : '', cell: self::cellNo($n));
    }

    public function cellReboot(int $n, bool $hard, string $by): array
    {
        Log::warning("CELL REBOOT cell={$n} by {$by}");
        return $this->cmd($by, 'reboot', $hard ? 'hard' : '', cell: self::cellNo($n));
    }

    /** users, mirror, sync для одной ячейки; 0 - для всех (users и mirror). */
    public function cellCommand(string $sub, int $n, string $by): array
    {
        $all = ['users' => 300, 'mirror' => 300];
        $timeouts = $all + ['sync' => 0];
        if ($sub === 'resendall') {
            throw ApiError::conflict(self::NO_KEY_MAIL);
        }
        if (! array_key_exists($sub, $timeouts)) {
            throw ApiError::badRequest('нет такой команды');
        }
        if ($n === 0 && isset($all[$sub])) {
            return $this->cmd($by, $sub, timeout: $timeouts[$sub]);
        }
        return $this->cmd($by, $sub, cell: self::cellNo($n), timeout: $timeouts[$sub]);
    }

    /** Разослать ключ почты ячейки (ячейки 2 и дальше). */
    public function cellMailkey(int $n, string $by): array
    {
        return $this->cmd($by, 'mailkey', (string) self::cellNo($n, VampnArgs::CELL_MIN), timeout: 120);
    }

    public function cellSwap(int $n, string $by): array
    {
        Log::warning("CELL SWAP cell={$n} by {$by}");
        return $this->cmd($by, 'cellswap', (string) $n);
    }

    public function cellSwapAbort(int $n, string $by): array
    {
        Log::warning("CELL SWAP ABORT cell={$n} by {$by}");
        return $this->cmd($by, 'cellswapabort', (string) self::cellNo($n), timeout: 120);
    }

    public function cellResume(int $n, string $by): array
    {
        return $this->cmd($by, 'spawnresume', (string) self::cellNo($n, VampnArgs::CELL_MIN));
    }

    /** Убрать ячейку насовсем: vampn сам переносит её людей в самую свободную живую ячейку, архивирует данные и удаляет сервер у хостинга. */
    public function cellDel(int $n, string $by): array
    {
        Log::warning("CELL DELETE cell={$n} by {$by}");
        try {
            return $this->cmd($by, 'celldel', (string) $n, timeout: 600);
        } finally {
            Cache::forget('vampn:cells');
        }
    }

    /** Новая подпись ячейки (vampn cellname N ИМЯ): видна в списках, админках и в выборе ячейки у ключа в приложениях. */
    public function cellRename(int $n, string $name, string $by): array
    {
        $name = trim($name);
        if (! Cells::validCellName($name)) {
            throw ApiError::badRequest(Cells::CELL_NAME_HINT);
        }
        $r = $this->cmd($by, 'cellname', self::cellNo($n, VampnArgs::SWAP_MIN).' '.$name, timeout: 60);
        Cache::forget('vampn:cells');
        return $r + ['name' => $name];
    }

    /**
     * Проверить ячейку целиком (vampn celltest N --json): доходит ли адрес сервера, туннель homeserv, сам VPN через временный ключ
     * и временный туннель с homeserv, кто из людей на связи, свежий ли скрипт. Ждёт до конца (итог нужен сразу).
     */
    public function cellTest(int $n, string $by): array
    {
        $r = $this->vampn($by, soft: false)->runJob('celltest', (string) self::cellNo($n), timeout: self::CELL_TEST_TIMEOUT);
        return Cells::parseTest($r->out) + ['job' => $r->jobId];
    }

    public function bots(string $by): array
    {
        $r = $this->cmd($by, 'bots');
        $r['text'] = trim($r['text']);
        return $r;
    }

    public function botsSet(int $cell, string $by): array
    {
        Log::warning("BOTS cell={$cell} by {$by}");
        $r = $this->cmd($by, 'bots', (string) $cell);
        $r['text'] = trim($r['text']);
        return $r;
    }

    public function spawn(?string $account, string $by): array
    {
        $acct = trim((string) $account);
        if ($acct !== '' && ! preg_match(Cells::ACCT_NAME, $acct)) {
            throw ApiError::badRequest('плохое имя кабинета');
        }
        Log::warning('SPAWN (аренда сервера) account='.($acct ?: 'по умолчанию')." by {$by}");
        return $this->cmd($by, 'spawn', $acct);
    }

    /** Сколько живых серверов держит сторож (меньше - арендует сам); $count - новое число, null - только узнать. */
    public function pool(?int $count, string $by): array
    {
        if ($count !== null) {
            Log::warning("POOL держать серверов: {$count} by {$by}");
        }
        $r = $this->cmd($by, 'pool', $count === null ? '' : (string) $count);
        $r['text'] = trim($r['text']);
        $r['count'] = preg_match('/живых серверов: (\d+)/u', $r['text'], $m) ? (int) $m[1] : null;
        return $r;
    }

    public function spawnStatus(string $by): array
    {
        return Cells::parseSpawn($this->vampn($by)->runOk('spawnstatus'));
    }

    /** Люди по ячейкам: vampn list на homeserv опрашивает все ячейки. */
    public function cellsUsers(string $by): array
    {
        $res = $this->vampn($by)->run('list', timeout: 150);
        $users = Cells::parseUsers($res->out);
        if ($res->code !== 0 && ! $users) {
            throw ApiError::commandFailed(mb_substr(trim($res->err !== '' ? $res->err : ($res->out !== '' ? $res->out : 'vampn вернул ошибку')), 0, 500),
                $res->jobId ? ['job' => $res->jobId] : []);
        }
        return ['users' => $users, 'text' => $res->out, 'job' => $res->jobId];
    }

    /** Спасти отвалившихся: по умолчанию только показать, кого перенесли бы ($dry). */
    public function rescue(int $cell, ?int $hours, bool $dry, string $by): array
    {
        if ($hours !== null && ($hours < 1 || $hours > VampnArgs::HOURS_MAX)) {
            throw ApiError::badRequest('часов: 1-'.VampnArgs::HOURS_MAX);
        }
        $arg = implode(' ', array_filter([(string) self::cellNo($cell), $hours ? '--hours '.$hours : '', $dry ? '--dry' : '']));
        return ['dry' => $dry] + $this->cmd($by, 'rescue', $arg, timeout: 300);
    }

    /** Подключить сервер, на котором уже сделан vampn init: он становится ячейкой. */
    public function adopt(string $ip, ?int $hours, bool $rescue, string $by): array
    {
        $arg = trim($ip);
        if (! $rescue) {
            $arg .= ' --no-rescue';
        } elseif ($hours) {
            $arg .= ' --hours '.$hours;
        }
        VampnArgs::build('adopt', $arg);
        Log::warning("ADOPT ip={$ip} by {$by}");
        return $this->cmd($by, 'adopt', $arg, timeout: 120);
    }

    /** Раздать текущий vampn на все серверы. */
    public function deploy(string $by): array
    {
        Log::warning("DEPLOY by {$by}");
        return $this->cmd($by, 'deploy', timeout: 240);
    }

    public function snapshot(string $by): array
    {
        return $this->cmd($by, 'snapshot', timeout: 60);
    }

    // =====================================================================================================================
    // кабинеты хостинга
    // =====================================================================================================================

    public function accounts(string $by): array
    {
        $res = $this->vampn($by, soft: false)->run('account-list', timeout: 90);
        if ($res->code !== 0) {
            throw ApiError::commandFailed(mb_substr(trim($res->err !== '' ? $res->err : ($res->out !== '' ? $res->out : 'vampn вернул ошибку')), 0, 500));
        }
        return Cells::parseAccounts($res->out);
    }

    /** Ключ API кабинета уходит в vampn только через stdin (в базу и журнал не попадает). */
    public function accountAdd(string $name, string $token, string $by): array
    {
        [$name, $token] = [trim($name), trim($token)];
        if (! preg_match(Cells::ACCT_NAME, $name) || in_array($name, Cells::RESERVED, true)) {
            throw ApiError::badRequest('имя кабинета: латиница в нижнем регистре, цифры, _ и -, до 24 знаков; main и spare заняты');
        }
        if (! preg_match(Cells::TOKEN_RE, $token)) {
            throw ApiError::badRequest('это не похоже на ключ API хостинга (Timeweb или OneDash)');
        }
        Log::info("hosting account add name={$name} by {$by}");
        return $this->cmd($by, 'account-add', $name, stdin: $token."\n");
    }

    public function accountDefault(string $name, string $by): array
    {
        if (! preg_match(Cells::ACCT_NAME, $name)) {
            throw ApiError::badRequest('плохое имя кабинета');
        }
        return $this->cmd($by, 'account-default', $name);
    }

    public function accountDel(string $name, string $by): array
    {
        if (! preg_match(Cells::ACCT_NAME, $name) || in_array($name, Cells::RESERVED, true)) {
            throw ApiError::badRequest('основной и запасной кабинеты удалить нельзя');
        }
        return $this->cmd($by, 'account-del', $name);
    }

    // =====================================================================================================================
    // аварийный сервер
    // =====================================================================================================================

    public function emergency(string $by): array
    {
        return EmergencyParse::parseStatus($this->vampn($by, soft: false)->runOk('emergency-status'));
    }

    /** Пароль root или ключ ssh - только в stdin, не хранятся. Не больше 5 попыток за 10 минут. */
    public function emergencyAdd(string $host, ?int $port, string $secret, string $by): array
    {
        $arg = trim($host).' '.($port ?? 22);
        VampnArgs::build('emergency-add', $arg);               // адрес и порт проверяются до секрета
        [$stdin, $kind] = EmergencyParse::prepareSecret($secret);
        $now = time();
        $times = array_values(array_filter((array) Cache::get('vampn:em_add', []), fn ($t) => $now - $t < self::EM_ADD_WINDOW));
        if (count($times) >= self::EM_ADD_LIMIT) {
            throw ApiError::locked('слишком много попыток подключения, повторите позже', ['retry_after' => self::EM_ADD_WINDOW - ($now - $times[0]) + 1]);
        }
        $times[] = $now;
        Cache::put('vampn:em_add', $times, self::EM_ADD_WINDOW);
        Log::warning("EMERGENCY ADD host={$host} port=".($port ?? 22)." auth={$kind} by {$by}");
        $r = $this->cmd($by, 'emergency-add', $arg, stdin: $stdin, timeout: 60);
        $r['text'] = trim($r['text']);
        return $r;
    }

    public function emergencyTest(string $by): array
    {
        $r = $this->cmd($by, 'emergency-test');
        $r['text'] = trim($r['text']);
        return $r;
    }

    public function emergencyDel(string $by): array
    {
        Log::warning("EMERGENCY DEL by {$by}");
        $r = $this->cmd($by, 'emergency-del');
        $r['text'] = trim($r['text']);
        return $r;
    }
}
