<?php

namespace App\Services;

use App\Support\KeyPool;
use App\Support\Time;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * Доступ к базе vampn: те же таблицы и запросы, что у прежнего API (server/api/vampn_api/store.py).
 * Строки - массивы; столбцы времени - CarbonImmutable в UTC.
 */
class Store
{
    public const NOTIF_FIELDS = ['email_sent_at', 'push_sent_at', 'delivered_at', 'read_at'];
    public const USER_SUB_FIELDS = 'subscription_exempt,paid_until,reminded_at,cell,own_cell,free,trial_until';
    public const ORDER_FIELDS = 'id,user_id,email,months,amount,status,method_id,pay_kind,pay_bank,pay_holder,pay_card,pay_phone,pay_alipay,'
        .'receipt_file,receipt_mime,receipt_at,period_from,period_until,checked_by,checked_at,reject_reason,created_at,payment_id,pay_url';
    public const KEY_FIELDS = 'id,name,email,role,active,revoked_at,revoked_reason,created_at,'.self::USER_SUB_FIELDS;
    public const SHARE_FIELDS = 'id,key_user_id,owner_email,to_email,via,status,token_expires_at,created_at,accepted_at,ended_at';

    // ---------- основа ----------
    public static function row(object|array|null $r): ?array
    {
        if ($r === null) {
            return null;
        }
        $out = [];
        foreach ((array) $r as $k => $v) {
            $out[$k] = ($v !== null && is_string($v) && Time::isTimeColumn($k)) ? Time::parse($v) : $v;
        }
        return $out;
    }

    protected function one(string $sql, array $args = []): ?array
    {
        $r = DB::selectOne($sql, self::args($args));
        return self::row($r);
    }

    protected function all(string $sql, array $args = []): array
    {
        return array_map(fn ($r) => self::row($r), DB::select($sql, self::args($args)));
    }

    protected function exec(string $sql, array $args = []): int
    {
        if (str_starts_with(ltrim($sql), 'INSERT')) {
            DB::insert($sql, self::args($args));
            return (int) DB::getPdo()->lastInsertId();
        }
        return DB::affectingStatement($sql, self::args($args));
    }

    private static function args(array $args): array
    {
        return array_map(fn ($v) => $v instanceof \DateTimeInterface ? Time::db($v) : (is_bool($v) ? (int) $v : $v), $args);
    }

    private static function in(int $n): string
    {
        return implode(',', array_fill(0, $n, '?'));
    }

    // ---------- пользователи ----------
    public function accountsByEmail(string $email): array
    {
        return $this->all('SELECT id,name,email,role,active FROM users WHERE email=? AND active=1 ORDER BY id', [$email]);
    }

    /** Учётки, с которыми можно войти: активные и те, у кого ключ отключён только из-за оплаты или удалён самим человеком. */
    public function loginAccountsByEmail(string $email): array
    {
        return $this->all('SELECT id,name,email,role,active,revoked_reason,'.self::USER_SUB_FIELDS.' FROM users '
            .'WHERE email=? AND (active=1 OR revoked_reason IN ('.self::in(count(KeyPool::PAY_REASONS) + 2).')) ORDER BY id',
            [$email, ...KeyPool::PAY_REASONS, KeyPool::REMOVED, KeyPool::PAUSED]);
    }

    /** Заблокирован ли человек админом (AdminOps::blockPerson). */
    public function blocked(string $email): bool
    {
        return $this->one('SELECT id FROM users WHERE email=? AND active=0 AND revoked_reason=? LIMIT 1', [$email, KeyPool::BLOCKED]) !== null;
    }

    /** Состояние ключа до блокировки: null - работал, иначе прежняя причина отключения. */
    public function blockedFrom(int $userId): ?string
    {
        return $this->one("SELECT old_value FROM user_events WHERE user_id=? AND event='revoked' AND new_value=? ORDER BY id DESC LIMIT 1",
            [$userId, KeyPool::BLOCKED])['old_value'] ?? null;
    }

    public function getUser(string $name): ?array
    {
        return $this->one('SELECT id,name,email,role,active,revoked_at,revoked_reason,created_at,'.self::USER_SUB_FIELDS
            .' FROM users WHERE name=?', [$name]);
    }

    public function getUserById(int $uid): ?array
    {
        return $this->one('SELECT id,name,email,role,active,revoked_reason,'.self::USER_SUB_FIELDS.' FROM users WHERE id=?', [$uid]);
    }

    public function listUsers(): array
    {
        return $this->all('SELECT id,name,email,role,active,revoked_at,revoked_reason,created_at,'.self::USER_SUB_FIELDS
            .' FROM users ORDER BY id');
    }

    /** Сколько работающих ключей суперадмина: последний не отзывается и не удаляется. */
    public function activeAdminCount(): int
    {
        return (int) ($this->one("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1")['n'] ?? 0);
    }

    public function nameTaken(string $name): bool
    {
        return $this->one('SELECT id FROM users WHERE name=?', [$name]) !== null;
    }

    public function createPendingUser(string $name, string $email, CarbonImmutable $now): int
    {
        return $this->exec("INSERT INTO users (name,email,role,active,in_file,revoked_at,revoked_reason) "
            ."VALUES (?,?,'user',0,0,?,'awaiting_payment')", [$name, $email, $now]);
    }

    public function setExemptEmail(string $email, bool $exempt): void
    {
        $this->exec('UPDATE users SET subscription_exempt=? WHERE email=?', [$exempt ? 1 : 0, $email]);
    }

    /**
     * Начались бесплатные дни: ключ, который ждал оплаты, сразу включён (не ответит сервер VPN - его заведёт синхронизация).
     * false - ключ уже включили или он не ждёт.
     */
    public function claimFree(int $uid, CarbonImmutable $until): bool
    {
        return DB::update("UPDATE users SET free=1,trial_until=?,reminded_at=NULL,active=1,revoked_at=NULL,revoked_reason=NULL WHERE id=? AND active=0 AND revoked_reason='awaiting_payment'",
            [Time::db($until), $uid]) > 0;
    }

    /** Подписка одной строки (новый ключ человека получает «без подписки» и срок, как у остальных его ключей). */
    public function setSubscription(int $uid, bool $exempt, ?CarbonImmutable $paidUntil): void
    {
        $this->exec('UPDATE users SET subscription_exempt=?,paid_until=? WHERE id=?', [$exempt ? 1 : 0, $paidUntil, $uid]);
    }

    public function setPaidUntilEmail(string $email, ?CarbonImmutable $paidUntil): void
    {
        $reasons = [...KeyPool::poolReasons(), KeyPool::BLOCKED];   // оплата заблокированного не пропадает: подействует, когда разблокируют
        $this->exec('UPDATE users SET paid_until=?,reminded_at=NULL WHERE email=? AND (active=1 OR revoked_reason IN ('
            .self::in(count($reasons)).'))', [$paidUntil, $email, ...$reasons]);
    }

    // ---------- ключи человека ----------
    public function keysByEmail(string $email): array
    {
        return $this->all('SELECT '.self::KEY_FIELDS.' FROM users WHERE email=? ORDER BY created_at DESC, id DESC', [$email]);
    }

    public function createKeyUser(string $name, string $email, CarbonImmutable $now, bool $exempt, ?CarbonImmutable $paidUntil): int
    {
        return $this->exec("INSERT INTO users (name,email,role,active,in_file,revoked_at,revoked_reason,subscription_exempt,paid_until,created_at) "
            ."VALUES (?,?,'user',0,0,?,'awaiting_payment',?,?,?)", [$name, $email, $now, $exempt ? 1 : 0, $paidUntil, $now]);
    }

    public function userByName(string $name): ?array
    {
        return $this->one('SELECT * FROM users WHERE name=?', [$name]);
    }

    /**
     * Строка ключа уходит в историю под именем $hist вместе со своей статистикой; в одной транзакции с этим
     * $make() заводит новую строку под освободившимся именем (синхронизация users.conf не увидит промежутка).
     * Возвращает id новой строки.
     */
    public function retireNameAnd(array $old, string $hist, CarbonImmutable $now, callable $make): int
    {
        return DB::transaction(function () use ($old, $hist, $now, $make) {
            $this->exec("UPDATE users SET name=?,active=0,in_file=0,file_email=NULL,revoked_at=COALESCE(revoked_at,?),revoked_reason='replaced' WHERE id=?",
                [$hist, $now, (int) $old['id']]);
            $this->exec('UPDATE `keys` SET key_name=? WHERE user_id=?', [$hist, (int) $old['id']]);
            foreach (['key_stats', 'key_traffic', 'key_events'] as $t) {
                $this->exec("UPDATE {$t} SET key_name=? WHERE key_name=?", [$hist, $old['name']]);
            }
            return (int) $make();
        });
    }

    /** Новая строка ключа на месте заменённой: то же имя, почта, ячейка, подписка и место в users.conf. */
    public function createReplacementRow(array $old, CarbonImmutable $now): int
    {
        // тот же ключ под тем же именем: роль (суперадмин) остаётся у человека, а не сбрасывается в user
        $role = ($old['role'] ?? 'user') === 'admin' ? 'admin' : 'user';
        return $this->exec('INSERT INTO users (name,email,role,active,in_file,file_email,revoked_at,revoked_reason,subscription_exempt,paid_until,cell,free,trial_until,created_at) '
            .'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [$old['name'], $old['email'], $role, (int) $old['active'], (int) ($old['in_file'] ?? 0), $old['file_email'] ?? null,
                $old['revoked_at'], $old['revoked_reason'], (int) ($old['subscription_exempt'] ?? 0), $old['paid_until'] ?? null,
                $old['cell'] ?? null, (int) ($old['free'] ?? 0), $old['trial_until'] ?? null, $now]);
    }

    // ---------- передача ключа ----------
    public function createShare(int $keyUserId, string $ownerEmail, ?string $toEmail, string $via, ?string $tokenHash,
        ?CarbonImmutable $tokenExpiresAt, CarbonImmutable $now): int
    {
        return $this->exec("INSERT INTO key_shares (key_user_id,owner_email,to_email,via,status,token_hash,token_expires_at,created_at) "
            ."VALUES (?,?,?,?,'offered',?,?,?)", [$keyUserId, $ownerEmail, $toEmail, $via, $tokenHash, $tokenExpiresAt, $now]);
    }

    public function getShare(int $sid): ?array
    {
        return $this->one('SELECT '.self::SHARE_FIELDS.' FROM key_shares WHERE id=?', [$sid]);
    }

    public function shareByToken(string $tokenHash): ?array
    {
        return $this->one('SELECT '.self::SHARE_FIELDS.' FROM key_shares WHERE token_hash=?', [$tokenHash]);
    }

    public function liveSharesForKeys(array $ids): array
    {
        if (! $ids) {
            return [];
        }
        return $this->all('SELECT '.self::SHARE_FIELDS.' FROM key_shares WHERE key_user_id IN ('.self::in(count($ids))
            .") AND status IN ('offered','accepted') ORDER BY id", $ids);
    }

    public function sharesTo(string $email): array
    {
        return $this->all('SELECT '.self::SHARE_FIELDS." FROM key_shares WHERE to_email=? AND status IN ('offered','accepted') ORDER BY id DESC", [$email]);
    }

    /** Принять может только один: false - передачу уже закрыли или ключ взял другой. Хеш кода остаётся: повтор того же человека узнаём. */
    public function acceptShare(int $sid, string $toEmail, CarbonImmutable $now): bool
    {
        return $this->exec("UPDATE key_shares SET status='accepted',to_email=?,accepted_at=? WHERE id=? AND status='offered'", [$toEmail, $now, $sid]) === 1;
    }

    /** Код и срок открытой передачи. */
    public function setShareToken(int $sid, string $tokenHash, CarbonImmutable $expires): bool
    {
        return $this->exec("UPDATE key_shares SET token_hash=?,token_expires_at=? WHERE id=? AND status='offered'", [$tokenHash, $expires, $sid]) === 1;
    }

    public function endShare(int $sid, string $status, CarbonImmutable $now): void
    {
        $this->exec('UPDATE key_shares SET status=?,ended_at=?,token_hash=NULL WHERE id=?', [$status, $now, $sid]);
    }

    // ---------- закрепление и подпись ключей ----------
    /** @return array<string, array{pinned: bool, label: ?string, kind: ?string, device: ?string, device_at: ?string}> по имени ключа */
    public function keyPrefs(string $email): array
    {
        $out = [];
        foreach ($this->all('SELECT key_name,pinned,label,kind,device,device_at FROM key_prefs WHERE email=?', [$email]) as $r) {
            $out[$r['key_name']] = ['pinned' => (bool) $r['pinned']] + $r;
            unset($out[$r['key_name']]['key_name']);
        }
        return $out;
    }

    /** @param array{pinned: bool, label: ?string, kind: ?string, device: ?string, device_at: mixed} $p */
    public function setKeyPrefs(string $email, string $keyName, array $p, CarbonImmutable $now): void
    {
        if (! $p['pinned'] && $p['label'] === null && $p['kind'] === null && $p['device'] === null) {
            $this->exec('DELETE FROM key_prefs WHERE email=? AND key_name=?', [$email, $keyName]);
            return;
        }
        $this->exec('INSERT INTO key_prefs (email,key_name,pinned,label,kind,device,device_at,updated_at) VALUES (?,?,?,?,?,?,?,?) '
            .'ON DUPLICATE KEY UPDATE pinned=VALUES(pinned),label=VALUES(label),kind=VALUES(kind),device=VALUES(device),device_at=VALUES(device_at),updated_at=VALUES(updated_at)',
            [$email, $keyName, $p['pinned'] ? 1 : 0, $p['label'], $p['kind'], $p['device'], $p['device_at'], $now]);
    }

    public function dropKeyPrefs(string $keyName): void
    {
        $this->exec('DELETE FROM key_prefs WHERE key_name=?', [$keyName]);
    }

    public function markReminded(int $userId, CarbonImmutable $now): void
    {
        $this->exec('UPDATE users SET reminded_at=? WHERE id=?', [$now, $userId]);
    }

    public function subscriptionsToRemind(CarbonImmutable $now, CarbonImmutable $until): array
    {
        return $this->all("SELECT id,name,email,paid_until FROM users WHERE active=1 AND role='user' AND subscription_exempt=0 "
            .'AND paid_until IS NOT NULL AND paid_until>? AND paid_until<=? AND reminded_at IS NULL ORDER BY paid_until', [$now, $until]);
    }

    public function subscriptionsExpired(CarbonImmutable $now): array
    {
        return $this->all("SELECT id,name,email,paid_until FROM users WHERE active=1 AND role='user' AND subscription_exempt=0 "
            .'AND free=0 AND paid_until IS NOT NULL AND paid_until<=? ORDER BY paid_until', [$now]);   // пока идут бесплатные дни, ключ остаётся и после подписки
    }

    /** Бесплатные дни кончаются с $from по $to, а подписки нет. $fresh - только те, кому об этом ещё не писали. */
    public function trialsEnding(CarbonImmutable $from, CarbonImmutable $to, CarbonImmutable $now, bool $fresh): array
    {
        return $this->all("SELECT id,name,email,trial_until FROM users WHERE active=1 AND role='user' AND subscription_exempt=0 "
            .'AND trial_until>? AND trial_until<=? AND (paid_until IS NULL OR paid_until<=?) '.($fresh ? 'AND reminded_at IS NULL ' : '').'ORDER BY trial_until', [$from, $to, $now]);
    }

    // ---------- заказы ----------
    public function createOrder(int $userId, string $email, int $months, int $amount, CarbonImmutable $now): int
    {
        return $this->exec("INSERT INTO orders (user_id,email,months,amount,status,pay_kind,pay_bank,created_at) VALUES (?,?,?,?,'created','tbank','Т-Банк',?)",
            [$userId, $email, $months, $amount, $now]);
    }

    public function cancelOpenOrders(int $userId): void
    {
        $this->exec("UPDATE orders SET status='cancelled' WHERE user_id=? AND status='created'", [$userId]);
    }

    public function getOrder(int $oid): ?array
    {
        return $this->one('SELECT '.self::ORDER_FIELDS.' FROM orders WHERE id=?', [$oid]);
    }

    public function listOrders(?array $userIds = null, ?string $status = null, int $limit = 200): array
    {
        $where = [];
        $args = [];
        if ($userIds !== null) {
            if (! $userIds) {
                return [];
            }
            $where[] = 'user_id IN ('.self::in(count($userIds)).')';
            $args = array_merge($args, array_values($userIds));
        }
        if ($status) {
            $where[] = 'status=?';
            $args[] = $status;
        }
        $sql = 'SELECT '.self::ORDER_FIELDS.' FROM orders'.($where ? ' WHERE '.implode(' AND ', $where) : '').' ORDER BY id DESC LIMIT ?';
        return $this->all($sql, [...$args, $limit]);
    }

    public function setOrderPeriod(int $oid, CarbonImmutable $from, CarbonImmutable $until): void
    {
        $this->exec('UPDATE orders SET period_from=?,period_until=? WHERE id=?', [$from, $until, $oid]);
    }

    /** Подтвердить чек, если он ещё ждёт: подтверждать могут двое сразу, сработает один. */
    public function claimOrderVerified(int $oid, string $by, CarbonImmutable $now): bool
    {
        return $this->exec("UPDATE orders SET status='verified',checked_by=?,checked_at=? WHERE id=? AND status='receipt_uploaded'", [$by, $now, $oid]) > 0;
    }

    /** Банк подтвердил деньги. Заменённый новым заказ тоже: страницу оплаты могли открыть раньше. false - уже отмечен. */
    public function claimOrderPaid(int $oid, CarbonImmutable $now): bool
    {
        return $this->exec("UPDATE orders SET status='verified',checked_by='Т-Банк',checked_at=? WHERE id=? AND status IN ('created','cancelled')", [$now, $oid]) > 0;
    }

    public function getOrderByPayment(string $paymentId): ?array
    {
        return $paymentId === '' ? null : $this->one('SELECT '.self::ORDER_FIELDS.' FROM orders WHERE payment_id=?', [$paymentId]);
    }

    public function setOrderPayment(int $oid, string $paymentId, string $url): void
    {
        $this->exec('UPDATE orders SET payment_id=?,pay_url=? WHERE id=?', [$paymentId, $url, $oid]);
    }

    public function cancelOrder(int $oid): void
    {
        $this->exec("UPDATE orders SET status='cancelled' WHERE id=? AND status='created'", [$oid]);
    }

    /** Счета банка, по которым ещё не ясно, заплатили ли. */
    public function ordersToCheck(CarbonImmutable $since): array
    {
        return $this->all('SELECT '.self::ORDER_FIELDS." FROM orders WHERE payment_id IS NOT NULL AND status IN ('created','cancelled') AND created_at>=? ORDER BY id DESC LIMIT 100", [$since]);
    }

    public function setOrderChecked(int $oid, string $status, string $by, CarbonImmutable $now, ?string $reason = null): void
    {
        $this->exec('UPDATE orders SET status=?,checked_by=?,checked_at=?,reject_reason=? WHERE id=?', [$status, $by, $now, $reason, $oid]);
    }

    public function createUser(string $name, string $email, string $role): int
    {
        return $this->exec('INSERT INTO users (name,email,role,active,in_file) VALUES (?,?,?,1,0)', [$name, $email, $role]);
    }

    public function restoreUser(string $name, string $email): void
    {
        $this->exec('UPDATE users SET active=1,revoked_at=NULL,revoked_reason=NULL,email=? WHERE name=?', [$email, $name]);
    }

    public function setEmail(string $name, string $email): void
    {
        $this->exec('UPDATE users SET email=? WHERE name=?', [$email, $name]);
    }

    public function setRole(string $name, string $role): void
    {
        $this->exec('UPDATE users SET role=? WHERE name=?', [$role, $name]);
    }

    public function revokeUser(string $name, string $reason, CarbonImmutable $now): void
    {
        $this->exec('UPDATE users SET active=0,revoked_at=?,revoked_reason=? WHERE name=?', [$now, $reason, $name]);
    }

    public function addEvent(int $userId, string $event, ?string $old, ?string $new, string $source): void
    {
        $this->exec('INSERT INTO user_events (user_id,event,old_value,new_value,source) VALUES (?,?,?,?,?)', [$userId, $event, $old, $new, $source]);
    }

    public function listEvents(?int $userId = null, int $limit = 100): array
    {
        $base = 'SELECT e.id,u.name,e.event,e.old_value,e.new_value,e.source,e.created_at FROM user_events e JOIN users u ON u.id=e.user_id ';
        if ($userId === null) {
            return $this->all($base.'ORDER BY e.id DESC LIMIT ?', [$limit]);
        }
        return $this->all($base.'WHERE e.user_id=? ORDER BY e.id DESC LIMIT ?', [$userId, $limit]);
    }

    // ---------- коды входа ----------
    public function insertCode(string $email, string $hash, CarbonImmutable $expires, string $ip, bool $mailed, CarbonImmutable $now): int
    {
        return $this->exec('INSERT INTO login_codes (email,code_hash,expires_at,ip,created_at,last_sent_at,mailed) VALUES (?,?,?,?,?,?,?)',
            [$email, $hash, $expires, $ip, $now, $now, $mailed]);
    }

    /** Тот же код просят ещё раз: срок отсчитывается заново, попытки остаются прежними. */
    public function resendCode(int $codeId, CarbonImmutable $expires, int $sent, bool $mailed, CarbonImmutable $now): void
    {
        $this->exec('UPDATE login_codes SET expires_at=?,sent_count=?,last_sent_at=?,mailed=GREATEST(mailed,?) WHERE id=?', [$expires, $sent, $now, $mailed, $codeId]);
    }

    public function latestActiveCode(string $email, CarbonImmutable $now): ?array
    {
        return $this->one('SELECT id,code_hash,attempts,expires_at,created_at,sent_count,last_sent_at,mailed FROM login_codes WHERE email=? AND used_at IS NULL AND expires_at>? '
            .'ORDER BY id DESC LIMIT 1', [$email, $now]);
    }

    public function bumpAttempt(int $codeId): int
    {
        $this->exec('UPDATE login_codes SET attempts=attempts+1 WHERE id=?', [$codeId]);
        return (int) $this->one('SELECT attempts FROM login_codes WHERE id=?', [$codeId])['attempts'];
    }

    public function markCodeUsed(int $codeId, CarbonImmutable $now): void
    {
        $this->exec('UPDATE login_codes SET used_at=? WHERE id=?', [$now, $codeId]);
    }

    // ---------- пароли ----------
    public function passwordHash(string $email): ?string
    {
        return $this->one('SELECT hash FROM login_passwords WHERE email=?', [$email])['hash'] ?? null;
    }

    public function savePassword(string $email, string $hash, CarbonImmutable $now): void
    {
        $this->exec('INSERT INTO login_passwords (email,hash,created_at,updated_at) VALUES (?,?,?,?) '
            .'ON DUPLICATE KEY UPDATE hash=VALUES(hash),updated_at=VALUES(updated_at)', [$email, $hash, $now, $now]);
    }

    // ---------- блокировки ----------
    public function getLock(string $scope, CarbonImmutable $now): ?CarbonImmutable
    {
        $r = $this->one('SELECT locked_until FROM login_attempts WHERE scope_key=?', [$scope]);
        return ($r && $r['locked_until'] && $r['locked_until'] > $now) ? $r['locked_until'] : null;
    }

    public function lock(string $scope, CarbonImmutable $until, CarbonImmutable $now): void
    {
        $this->exec('INSERT INTO login_attempts (scope_key,fails,locked_until,updated_at) VALUES (?,0,?,?) '
            .'ON DUPLICATE KEY UPDATE fails=0,locked_until=VALUES(locked_until),updated_at=VALUES(updated_at)', [$scope, $until, $now]);
    }

    public function addFail(string $scope, CarbonImmutable $now, int $limit, int $lockSeconds, int $windowSeconds = 3600): ?CarbonImmutable
    {
        $r = $this->one('SELECT fails,updated_at FROM login_attempts WHERE scope_key=?', [$scope]);
        $fails = 0;
        if ($r && $r['updated_at'] && $r['updated_at'] > $now->subSeconds($windowSeconds)) {
            $fails = (int) $r['fails'];
        }
        $fails++;
        $until = null;
        if ($fails >= $limit) {
            $until = $now->addSeconds($lockSeconds);
            $fails = 0;
        }
        $this->exec('INSERT INTO login_attempts (scope_key,fails,locked_until,updated_at) VALUES (?,?,?,?) '
            .'ON DUPLICATE KEY UPDATE fails=VALUES(fails),locked_until=VALUES(locked_until),updated_at=VALUES(updated_at)',
            [$scope, $fails, $until, $now]);
        return $until;
    }

    public function clearFails(string $scope): void
    {
        $this->exec('DELETE FROM login_attempts WHERE scope_key=?', [$scope]);
    }

    // ---------- сессии и устройства ----------
    public function createSession(int $userId, ?int $deviceId, string $tokenHash, CarbonImmutable $expires, CarbonImmutable $now): int
    {
        return $this->exec('INSERT INTO sessions (user_id,device_id,token_hash,created_at,last_used_at,expires_at) VALUES (?,?,?,?,?,?)',
            [$userId, $deviceId, $tokenHash, $now, $now, $expires]);
    }

    public function getSession(string $tokenHash, CarbonImmutable $now): ?array
    {
        $r = $this->one('SELECT s.id AS session_id,s.user_id,s.device_id,s.expires_at FROM sessions s '
            .'WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?', [$tokenHash, $now]);
        if ($r) {
            $this->exec('UPDATE sessions SET last_used_at=? WHERE id=?', [$now, $r['session_id']]);
        }
        return $r;
    }

    public function revokeSession(string $tokenHash, CarbonImmutable $now): void
    {
        $this->exec('UPDATE sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL', [$now, $tokenHash]);
    }

    public function extendSession(int $sessionId, CarbonImmutable $expires): void
    {
        $this->exec('UPDATE sessions SET expires_at=? WHERE id=?', [$expires, $sessionId]);
    }

    /** Все входы человека: сессия могла открыться на любом из его ключей, в том числе уже отозванном. */
    public function revokeEmailSessions(string $email, CarbonImmutable $now): void
    {
        $this->exec('UPDATE sessions SET revoked_at=? WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE email=?)', [$now, $email]);
    }

    public function revokeUserSessions(array $userIds, CarbonImmutable $now): void
    {
        if ($userIds) {
            $this->exec('UPDATE sessions SET revoked_at=? WHERE revoked_at IS NULL AND user_id IN ('.self::in(count($userIds)).')', [$now, ...$userIds]);
        }
    }

    public function upsertDevice(int $userId, string $platform, ?string $name, string $token, CarbonImmutable $now): int
    {
        $this->exec('INSERT INTO devices (user_id,platform,device_name,push_token,last_seen_at) VALUES (?,?,?,?,?) '
            .'ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),platform=VALUES(platform),device_name=VALUES(device_name),last_seen_at=VALUES(last_seen_at)',
            [$userId, $platform, $name, $token, $now]);
        return (int) $this->one('SELECT id FROM devices WHERE push_token_hash=SHA2(?,256)', [$token])['id'];
    }

    public function devicesByEmail(string $email): array
    {
        return $this->all('SELECT d.id,d.platform,d.push_token FROM devices d JOIN users u ON u.id=d.user_id WHERE u.email=?', [$email]);
    }

    /** Устройства суперадминов: им уходят push о голосах. */
    public function adminDevices(): array
    {
        return $this->all("SELECT d.id,d.platform,d.push_token FROM devices d JOIN users u ON u.id=d.user_id WHERE u.role='admin' AND u.active=1");
    }

    // ---------- ключи и уведомления ----------
    public function addKey(int $userId, string $keyName, string $reason, string $issuedBy, CarbonImmutable $now): int
    {
        return $this->exec('INSERT INTO `keys` (user_id,key_name,reason,issued_by,issued_at) VALUES (?,?,?,?,?)', [$userId, $keyName, $reason, $issuedBy, $now]);
    }

    public function listKeys(?array $userIds, int $limit = 100): array
    {
        $base = 'SELECT k.id,u.name AS user_name,k.key_name,k.reason,k.issued_by,k.issued_at FROM `keys` k JOIN users u ON u.id=k.user_id ';
        if ($userIds === null) {
            return $this->all($base.'ORDER BY k.id DESC LIMIT ?', [$limit]);
        }
        if (! $userIds) {
            return [];
        }
        return $this->all($base.'WHERE k.user_id IN ('.self::in(count($userIds)).') ORDER BY k.id DESC LIMIT ?', [...$userIds, $limit]);
    }

    public function addNotification(int $userId, ?int $keyId, string $kind, string $title, CarbonImmutable $now): int
    {
        return $this->exec('INSERT INTO notifications (user_id,key_id,kind,title,created_at) VALUES (?,?,?,?,?)', [$userId, $keyId, $kind, $title, $now]);
    }

    public function listNotifications(array $userIds, int $limit = 100): array
    {
        if (! $userIds) {
            return [];
        }
        return $this->all('SELECT n.id,u.name AS user_name,n.key_id,n.kind,n.title,n.email_sent_at,n.push_sent_at,n.delivered_at,n.read_at,n.created_at '
            .'FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.user_id IN ('.self::in(count($userIds)).') ORDER BY n.id DESC LIMIT ?',
            [...$userIds, $limit]);
    }

    public function recentKeyNotification(int $userId, CarbonImmutable $since): ?array
    {
        return $this->one("SELECT id, key_id FROM notifications WHERE user_id=? AND kind='key' AND created_at >= ? ORDER BY id DESC LIMIT 1", [$userId, $since]);
    }

    /** Отпечаток уведомлений для потока SSE: меняется, когда уведомление появилось или заполнилась отметка. */
    public function notificationsSignature(array $userIds): array
    {
        if (! $userIds) {
            return [0, 0, 0, 0, 0, 0];
        }
        $r = $this->one('SELECT COUNT(*) AS n, COALESCE(MAX(id),0) AS last_id, COUNT(email_sent_at) AS e, COUNT(push_sent_at) AS p, '
            .'COUNT(delivered_at) AS d, COUNT(read_at) AS r FROM notifications WHERE user_id IN ('.self::in(count($userIds)).')', $userIds);
        return array_map('intval', [$r['n'], $r['last_id'], $r['e'], $r['p'], $r['d'], $r['r']]);
    }

    public function markNotification(int $id, array $userIds, string $field, CarbonImmutable $now): bool
    {
        if (! in_array($field, self::NOTIF_FIELDS, true) || ! $userIds) {
            return false;
        }
        // CLIENT_FOUND_ROWS как у прежнего API: «нашлось» важнее, чем «изменилось» (поле уже заполнено - всё равно true)
        $found = $this->one('SELECT COUNT(*) AS n FROM notifications WHERE id=? AND user_id IN ('.self::in(count($userIds)).')', [$id, ...$userIds]);
        if (! (int) $found['n']) {
            return false;
        }
        $this->exec("UPDATE notifications SET $field=COALESCE($field,?) WHERE id=? AND user_id IN (".self::in(count($userIds)).')', [$now, $id, ...$userIds]);
        return true;
    }

    // ---------- метрики ----------
    public function queryMetrics(string $server, string $metric, CarbonImmutable $since, int $limit = 2000): array
    {
        return $this->all('SELECT ts,value,labels FROM metrics WHERE server=? AND metric=? AND ts>=? ORDER BY ts LIMIT ?', [$server, $metric, $since, $limit]);
    }

    // ---------- статистика по ключам ----------
    public function keyStatsList(?array $names = null): array
    {
        $cols = 'key_name,up_total,down_total,connections,tracked_since,first_seen_at,last_seen_at,last_client_ip,last_server,last_server_ip';
        if ($names === null) {
            return $this->all("SELECT $cols FROM key_stats ORDER BY key_name");
        }
        if (! $names) {
            return [];
        }
        return $this->all("SELECT $cols FROM key_stats WHERE key_name IN (".self::in(count($names)).') ORDER BY key_name', array_values($names));
    }

    /** @return array<string, array{0:int,1:int}> {ключ: [отдал, скачал]} за часы не раньше $since; $names=null - все ключи */
    public function keyTrafficSums(?array $names, CarbonImmutable $since): array
    {
        if ($names !== null && ! $names) {
            return [];
        }
        [$where, $args] = $names === null ? ['', [$since]] : [' AND key_name IN ('.self::in(count($names)).')', [$since, ...array_values($names)]];
        $rows = $this->all('SELECT key_name, SUM(up_bytes) AS up, SUM(down_bytes) AS down FROM key_traffic WHERE hour>=?'.$where.' GROUP BY key_name', $args);
        $out = [];
        foreach ($rows as $r) {
            $out[$r['key_name']] = [(int) $r['up'], (int) $r['down']];
        }
        return $out;
    }

    public function keyTrafficDaily(string $name, CarbonImmutable $since): array
    {
        return $this->all('SELECT DATE(hour) AS day, SUM(up_bytes) AS up, SUM(down_bytes) AS down FROM key_traffic '
            .'WHERE key_name=? AND hour>=? GROUP BY DATE(hour) ORDER BY day', [$name, $since]);
    }

    public function keyClientIps(string $name, int $limit = 20): array
    {
        return $this->all("SELECT new_value AS ip, SUM(kind='connect') AS connects, MAX(ts) AS last_at FROM key_events "
            ."WHERE key_name=? AND kind IN ('connect','client_ip') AND new_value IS NOT NULL GROUP BY new_value ORDER BY last_at DESC LIMIT ?", [$name, $limit]);
    }

    public function keyEventsList(string $name, int $limit = 50): array
    {
        return $this->all('SELECT id,ts,key_name,kind,old_value,new_value,server,server_ip FROM key_events '
            .'WHERE key_name=? OR key_name IS NULL ORDER BY ts DESC, id DESC LIMIT ?', [$name, $limit]);
    }
}
