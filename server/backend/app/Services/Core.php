<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyNames;
use App\Support\KeyPool;
use App\Support\PersonSettings;
use App\Support\Security;
use App\Support\Subs;
use App\Support\Time;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Log;

/** Общие правила для обработчиков API: ключи, передача, подписка, виды ответов (create_app в server/api/vampn_api/main.py). */
class Core
{
    public const ONLINE_SECONDS = 180;

    public function __construct(
        public Store $store,
        public Vampn $vampn,
        public Mailer $mailer,
        public Push $push,
        public Subscriptions $subs,
        public KeyDevices $devices,
    ) {}

    public function now(): CarbonImmutable
    {
        return Time::now();
    }

    public const ON_PAUSE = 'доступ на паузе: оставшиеся дни сохранятся, ключи включит поддержка';

    /** На паузе человек не создаёт и не включает ключи сам. */
    public function notPaused(string $email): void
    {
        if (PersonSettings::pausedAt($email)) {
            throw ApiError::conflict(self::ON_PAUSE);
        }
    }

    /** Учётка, ключом которой можно управлять: своя (по почте) или любая для админа; свой ключ без подписки - 402. */
    public function accountFor(Principal $p, string $name): array
    {
        if (! Security::validName($name)) {
            throw ApiError::badRequest('плохое имя');
        }
        foreach ($p->accounts as $a) {
            if ($a['name'] === $name) {
                if (KeyPool::removed($a)) {
                    throw ApiError::conflict('ключ удалён: создайте новый на вкладке «Ключи»');
                }
                if (KeyPool::paused($a)) {
                    throw ApiError::conflict(self::ON_PAUSE);
                }
                $state = Subs::accountState($a, $this->now());
                if (! in_array($state, Subs::WORKING_STATES, true) && ! $p->isAdmin()) {
                    throw ApiError::paymentRequired('нужна подписка', ['name' => $a['name'], 'state' => $state]);
                }
                return $a;
            }
        }
        if ($p->isAdmin()) {
            $u = $this->store->getUser($name);
            if ($u && $u['active']) {
                return $u;
            }
        }
        throw ApiError::notFound('нет такого пользователя');
    }

    public function publicAccount(array $a): array
    {
        return ['name' => $a['name'], 'profile' => KeyPool::profile($a), 'role' => $a['role'],
            'subscription' => Subs::subscriptionView($a, $this->now())];
    }

    public function userView(string $email, array $accounts): array
    {
        $email = Security::normalizeEmail($email);
        $role = in_array('admin', array_column($accounts, 'role'), true) ? 'admin' : 'user';
        $incoming = $this->liveIncoming($email);
        $held = array_values(array_filter($incoming, fn ($sh) => $sh['status'] === 'accepted'));
        $now = $this->now();
        $lent = [];
        foreach ($accounts as $a) {
            if ($a['active'] && $this->heldByFriend((int) $a['id'], $now)) {
                $lent[] = $a['name'];
            }
        }
        // имя, которое человек дал ключу, видно везде, где он ключ выбирает
        $prefs = $this->store->keyPrefs($email);
        $named = fn (array $k) => $k + ['label' => $prefs[$k['name'] ?? '']['label'] ?? null];
        $views = array_values(array_filter($accounts, fn ($a) => ! KeyPool::removed($a))) ?: array_slice($accounts, 0, 1);   // ключей нет - остаётся запись о подписке
        $waits = $role !== 'admin' && $accounts && ! array_filter($accounts, fn ($a) => $a['active']);
        return ['email' => $email, 'role' => $role, 'trial_days' => $waits && $this->subs->trialKey($email) ? Subs::TRIAL_DAYS : null,
            'can_create' => $accounts && KeyPool::canCreate($role === 'admin', $this->store->keysByEmail($email), $now),
            'accounts' => array_map(fn ($a) => $named($this->publicAccount($a)) + $this->placeOf($a, $now), $views),
            // принятых ключей сколько угодно: shared_keys - все, shared_key - первый (старые версии приложения)
            'shared_key' => $held ? $named($this->incomingView($held[0])) : null,
            'shared_keys' => array_map(fn ($sh) => $named($this->incomingView($sh)), $held),
            'offers' => count(array_filter($incoming, fn ($sh) => $sh['status'] === 'offered')), 'lent' => $lent];
    }

    /** Где ключ: here, other, free или sent - код отдан другому, но ещё не вставлен; removed - ключа нет, его надо создать. */
    public function placeOf(array $key, CarbonImmutable $now): array
    {
        if (KeyPool::removed($key)) {
            return ['place' => null, 'place_name' => null, 'removed' => true];
        }
        $v = $this->devices->view((int) $key['id']);
        return $v['place'] === 'free' && $this->liveShare((int) $key['id'], $now) ? ['place' => 'sent'] + $v : $v;
    }

    /**
     * Вход. В приложении бесплатные дни начинаются сразу; кабинет на сайте присылает trial=ask: там они ждут,
     * пока человек войдёт в приложение.
     */
    public function loginView(string $email, string $token, CarbonImmutable $expires, array $accounts, bool $ask = false): array
    {
        if (! $ask && $this->subs->startTrial(Security::normalizeEmail($email), $this->now())) {
            $accounts = $this->store->loginAccountsByEmail(Security::normalizeEmail($email));
        }
        return ['token' => $token, 'expires_at' => Time::iso($expires), 'user' => $this->userView($email, $accounts)];
    }

    // ---------- ключи человека и передача ключа ----------
    public function liveIncoming(string $email): array
    {
        return array_values(array_filter($this->store->sharesTo($email), fn ($sh) => in_array($sh['status'], KeyPool::LIVE, true)));
    }

    public function shareView(array $sh): array
    {
        return ['id' => (int) $sh['id'], 'status' => $sh['status'], 'via' => $sh['via'], 'to_email' => $sh['to_email'],
            'created_at' => Time::iso($sh['created_at']), 'accepted_at' => Time::iso($sh['accepted_at']),
            'expires_at' => (in_array($sh['via'], KeyPool::TOKEN_VIAS, true) && $sh['status'] === 'offered') ? Time::iso($sh['token_expires_at']) : null];
    }

    public function incomingView(array $sh): array
    {
        $key = $this->store->getUserById((int) $sh['key_user_id']);
        return ['id' => (int) $sh['id'], 'status' => $sh['status'], 'via' => $sh['via'], 'name' => $key['name'] ?? null, 'profile' => KeyPool::profile($key),
            'owner_email' => $sh['owner_email'], 'active' => (bool) ($key && $key['active']),
            'created_at' => Time::iso($sh['created_at']), 'accepted_at' => Time::iso($sh['accepted_at'])]
            + ($sh['status'] === 'accepted' ? $this->devices->view((int) $sh['key_user_id']) : []);
    }

    /** Живая передача ключа: просроченный QR закрывается здесь же. */
    public function liveShare(int $keyId, CarbonImmutable $now): ?array
    {
        foreach ($this->store->liveSharesForKeys([$keyId]) as $sh) {
            if (KeyPool::liveQrExpired($sh, $now)) {
                $this->store->endShare((int) $sh['id'], 'expired', $now);
                continue;
            }
            return $sh;
        }
        return null;
    }

    public function heldByFriend(int $keyId, CarbonImmutable $now): ?array
    {
        $sh = $this->liveShare($keyId, $now);
        return ($sh && $sh['status'] === 'accepted') ? $sh : null;
    }

    /** Свой ключ по имени (из действующих). Чужие - только через передачу, даже у суперадмина. */
    public function ownKey(Principal $p, string $name): array
    {
        if (! Security::validName($name)) {
            throw ApiError::badRequest('плохое имя');
        }
        foreach ($this->store->keysByEmail($p->email) as $k) {
            if ($k['name'] === $name && KeyPool::inPool($k) && ! KeyPool::removed($k)) {
                return $k;
            }
        }
        throw ApiError::notFound('нет такого ключа');
    }

    public function notifyPerson(string $email, string $title, string $pushBody = 'Откройте приложение vampn'): ?int
    {
        $accs = $this->store->loginAccountsByEmail($email);
        if (! $accs) {
            return null;
        }
        $nid = $this->store->addNotification((int) $accs[0]['id'], null, 'info', $title, $this->now());
        $devices = $this->store->devicesByEmail($email);
        if ($devices && $this->push->send($devices, $title, $pushBody) > 0) {
            $this->store->markNotification($nid, [(int) $accs[0]['id']], 'push_sent_at', $this->now());
        }
        return $nid;
    }

    /** Перевыпуск того же ключа: новый появляется у владельца в приложении. @return array{0:?int,1:int} */
    public function reissueKey(array $acc, string $issuedBy): array
    {
        $this->vampn->runOk('reissue', $acc['name']);
        $this->devices->release((int) $acc['id']);   // прежние настройки больше нигде не работают
        $now = $this->now();
        // vampn сам заводит ключ и уведомление в базе: второе не создаём
        $recent = $this->store->recentKeyNotification((int) $acc['id'], $now->subMinutes(2));
        if ($recent) {
            [$keyId, $nid] = [$recent['key_id'] !== null ? (int) $recent['key_id'] : null, (int) $recent['id']];
        } else {
            $keyId = $this->store->addKey((int) $acc['id'], $acc['name'], 'reissued', $issuedBy, $now);
            $nid = $this->store->addNotification((int) $acc['id'], $keyId, 'key', 'Новый ключ VPN', $now);
        }
        $devices = $this->store->devicesByEmail($acc['email']);
        if ($devices && $this->push->send($devices, 'Новый ключ VPN', 'Откройте приложение, чтобы получить ключ') > 0) {
            $this->store->markNotification($nid, [(int) $acc['id']], 'push_sent_at', $this->now());
        }
        return [$keyId, $nid];
    }

    /** Закрыть передачу; если ключ был у друга - он возвращается владельцу перевыпущенным. */
    public function finishShare(array $sh, string $status, string $issuedBy): void
    {
        $now = $this->now();
        $this->store->endShare((int) $sh['id'], $status, $now);
        $key = $this->store->getUserById((int) $sh['key_user_id']);
        $name = $key['name'] ?? '?';
        if ($sh['status'] === 'accepted' && $key && $key['active'] && $status !== 'revoked') {
            try {
                $this->reissueKey($key, $issuedBy);
            } catch (ApiError $e) {
                Log::warning("SHARE #{$sh['id']}: перевыпуск {$name} не прошёл: {$e->getMessage()}");
                $this->devices->release((int) $key['id']);
            }
        }
        $toFriend = ['recalled' => 'Владелец забрал ключ VPN «%s»', 'revoked' => 'Ключ VPN «%s» отозван владельцем',
            'cancelled' => 'Владелец отменил передачу ключа VPN «%s»'];
        $toOwner = ['returned' => 'Ключ VPN «%s» вернулся к вам, он перевыпущен', 'declined' => 'Ключ VPN «%s» не приняли, он остался у вас'];
        if (isset($toFriend[$status]) && $sh['to_email']) {
            $this->notifyPerson($sh['to_email'], sprintf($toFriend[$status], $name));
        } elseif (isset($toOwner[$status])) {
            $this->notifyPerson($sh['owner_email'], sprintf($toOwner[$status], $name));
        }
        Log::warning("SHARE #{$sh['id']} {$status}: {$name}");
    }

    /**
     * Новый ключ почты или замена её ключа $old.
     * Имена: первый ключ - основа (admin), дальше admin2, admin3 - самый маленький свободный номер; новый ключ
     * встаёт в ячейку первого действующего ключа человека (не в «самую свободную»: она может быть мёртвой).
     * Замена: новый ключ под тем же именем (vampn reissue - новые ключи, старый перестаёт работать),
     * старая строка со статистикой уходит в историю как имя.ММДД.
     *
     * @return array{name: string, note: string, replaced: ?string}
     */
    public function issueKey(string $email, ?array $old, CarbonImmutable $now, string $by): array
    {
        $store = $this->store;
        $taken = fn (string $n) => $store->nameTaken($n);
        if ($old) {
            $old = $store->userByName($old['name']) ?? $old;
            $sh = $this->liveShare((int) $old['id'], $now);
            if ($sh) {
                $this->finishShare($sh, 'revoked', 'system');   // ключ у друга перестанет работать после перевыпуска
            }
            $hist = KeyNames::historyName($old['name'], $now, $taken);
            $uid = $store->retireNameAnd($old, $hist, $now, fn () => $store->createReplacementRow($old, $now));
            $store->addEvent((int) $old['id'], 'replaced', $old['name'], $hist, 'app');
            $store->addEvent($uid, 'created', $hist, $email, 'app');
            $note = 'ключ заменён: новый уже в приложении';
            if (! empty($old['active'])) {
                try {
                    $this->reissueKey($store->getUserById($uid), $by);
                } catch (ApiError $e) {
                    Log::warning("vampn reissue {$old['name']} не прошёл ({$e->getMessage()})");
                    $note = 'ключ заменён, но сервер VPN сейчас не ответил: новый ключ появится, когда он ответит (или перевыпустите ещё раз)';
                }
            }
            Log::warning("KEY REPLACED {$old['name']} for {$email}: старый в истории как {$hist}");
            return ['name' => $old['name'], 'note' => $note, 'replaced' => $old['name']];
        }

        $keys = $store->keysByEmail($email);
        foreach ($keys as $k) {
            if (KeyPool::removed($k)) {   // единственный ключ удаляли: он же, с новыми ключами шифрования и прежним сроком
                $note = $this->subs->activate($store->getUserById((int) $k['id']), $now);
                Log::warning("KEY NEW {$k['name']} for {$email}: снова после удаления");
                return ['name' => $k['name'], 'note' => $note, 'replaced' => null];
            }
        }
        [$exempt, $paid] = KeyPool::inheritedSubscription($keys);
        $base = KeyNames::base($keys) ?? Subs::prettyName($taken);
        $pool = array_column(KeyPool::pool($keys), 'name');
        $prev = null;
        for ($n = 1; $n < 1000; $n++) {
            $name = KeyNames::nth($base, $n);
            if (in_array($name, $pool, true)) {
                continue;
            }
            $prev = $store->userByName($name);
            if ($prev && strcasecmp((string) $prev['email'], $email) !== 0) {
                continue;   // так назван чужой ключ - следующий номер
            }
            break;
        }
        $make = fn () => $store->createKeyUser($name, $email, $now, $exempt, $paid);
        // имя было у этого человека раньше (ключ отозван) - прежняя строка уходит в историю, имя достаётся новому ключу
        $uid = $prev ? $store->retireNameAnd($prev, KeyNames::historyName($name, $now, $taken), $now, $make) : (int) $make();
        $store->addEvent($uid, 'created', null, $email, 'app');
        $cell = $this->personCell($email);
        $note = $this->subs->activate($store->getUserById($uid), $now, $cell);
        Log::warning("KEY NEW {$name} for {$email}".($cell ? " (ячейка {$cell})" : ''));
        return ['name' => $name, 'note' => $note, 'replaced' => null];
    }

    /** Ячейка первого действующего ключа человека: туда встаёт его новый или возвращённый ключ (null - пусть выберет vampn). */
    public function personCell(string $email): ?int
    {
        foreach (array_reverse(KeyPool::pool($this->store->keysByEmail($email))) as $k) {   // от новых к старым: первый - последний
            $row = $this->store->userByName($k['name']);
            if ($row && ! empty($row['active']) && ! empty($row['cell'])) {
                return (int) $row['cell'];
            }
        }
        return null;
    }

    /**
     * Человек сам отключает свой ключ: последний работающий нельзя (без него не войти в vampn),
     * и последний работающий ключ суперадмина - тоже. Удалить последний можно: вход остаётся (KeyPool::REMOVED).
     */
    public function guardOwnKeyOff(Principal $p, array $key, string $what): void
    {
        if (empty($key['active'])) {
            return;
        }
        $live = array_filter(KeyPool::pool($this->store->keysByEmail($p->email)), fn ($k) => ! empty($k['active']));
        if (count($live) <= 1) {
            throw ApiError::conflict("это ваш последний работающий ключ: без него не войти в vampn, {$what} его нельзя. Его можно перевыпустить или передать");
        }
        if (($key['role'] ?? null) === 'admin' && $this->store->activeAdminCount() <= 1) {
            throw ApiError::conflict("это последний ключ суперадмина: {$what} его нельзя");
        }
    }

    /** Без этого ключа человеку не войти: других действующих или ждущих оплаты нет. */
    public function lastKey(Principal $p, array $key): bool
    {
        return ! array_filter($this->store->loginAccountsByEmail($p->email), fn ($a) => (int) $a['id'] !== (int) $key['id']);
    }

    /** Удалить единственный ключ: он перестаёт работать везде, а вход и срок остаются за человеком. */
    public function removeLast(array $key, CarbonImmutable $now): void
    {
        $sh = $this->liveShare((int) $key['id'], $now);
        if ($sh) {
            $this->finishShare($sh, 'revoked', 'system');
        }
        $this->subs->suspend($key['name'], (int) $key['id'], KeyPool::REMOVED, $now);
        $this->devices->release((int) $key['id']);
    }

    /** Отозвать ключ насовсем (остаётся в истории): передача закрывается, строка уходит из users.conf. */
    public function retireKey(array $key, string $reason, CarbonImmutable $now): void
    {
        $sh = $this->liveShare((int) $key['id'], $now);
        if ($sh) {
            $this->finishShare($sh, 'revoked', 'system');
        }
        try {
            $this->vampn->runOk('del', $key['name'], timeout: 180);
        } catch (ApiError $e) {
            Log::warning("vampn del {$key['name']} не прошёл ({$e->getMessage()}): ключ уберёт синхронизация");
        }
        $this->store->revokeUser($key['name'], $reason, $now);
        $this->store->addEvent((int) $key['id'], 'revoked', null, $reason, 'app');
        $this->devices->release((int) $key['id']);
    }

    /** Друг принял ключ. Принятых ключей у человека может быть сколько угодно. */
    public function acceptShare(array $sh, Principal $p): array
    {
        if (! $this->store->acceptShare((int) $sh['id'], $p->email, $this->now())) {
            throw ApiError::conflict('ключ уже забрал другой человек или передачу отменили');
        }
        $key = $this->store->getUserById((int) $sh['key_user_id']);
        if ($key && $this->devices->used((int) $key['id'])) {   // ключ уже стоял у хозяина: там он перестаёт работать
            try {
                $this->reissueKey($key, $p->email);
            } catch (ApiError $e) {
                Log::warning("SHARE #{$sh['id']}: перевыпуск {$key['name']} не прошёл: {$e->getMessage()}");
                $this->devices->release((int) $key['id']);
            }
        }
        $this->notifyPerson($sh['owner_email'], sprintf('Ключ VPN «%s» принят: %s', $key['name'] ?? '?', $p->email));
        Log::warning("SHARE #{$sh['id']} accepted by {$p->email}");
        return $this->incomingView($this->store->getShare((int) $sh['id']));
    }

    public function myShare(Principal $p, int $sid): array
    {
        $sh = $this->store->getShare($sid);
        if (! $sh || $sh['to_email'] !== Security::normalizeEmail($p->email)) {
            throw ApiError::notFound('нет такой передачи');
        }
        return $sh;
    }

    public function hasOwnKey(Principal $p): bool
    {
        if ($p->isAdmin()) {
            return true;
        }
        foreach ($p->accounts as $a) {
            if ($a['active']) {
                return true;
            }
        }
        return false;
    }

    public function notWithFriend(array $acc): void
    {
        $sh = $this->heldByFriend((int) $acc['id'], $this->now());
        if ($sh) {
            throw ApiError::conflict("ключ передан на {$sh['to_email']}: сначала заберите его", ['shared_to' => $sh['to_email']]);
        }
    }

    // ---------- заказы и реквизиты ----------
    public function orderView(array $o, bool $full = false): array
    {
        $u = $this->store->getUserById((int) $o['user_id']);
        $view = [
            'id' => (int) $o['id'], 'account' => $u['name'] ?? null, 'months' => (int) $o['months'], 'amount' => (int) $o['amount'],
            'status' => $o['status'],
            'requisites' => ['kind' => $o['pay_kind'], 'bank' => $o['pay_bank'], 'holder' => $o['pay_holder'],
                'card' => $o['pay_card'], 'phone' => $o['pay_phone'], 'alipay' => $o['pay_alipay']],
            'pay_url' => $o['status'] === 'created' ? $o['pay_url'] : null,
            'receipt' => (bool) $o['receipt_file'], 'created_at' => Time::iso($o['created_at']), 'receipt_at' => Time::iso($o['receipt_at']),
            'period_from' => Time::iso($o['period_from']), 'period_until' => Time::iso($o['period_until']),
            'checked_at' => Time::iso($o['checked_at']), 'reject_reason' => $o['reject_reason'],
        ];
        if ($full) {
            $view += ['email' => $o['email'], 'checked_by' => $o['checked_by'],
                'account_state' => $u ? Subs::accountState($u, $this->now()) : null];
        }
        return $view;
    }

    // ---------- статистика по ключам ----------
    public function keyView(string $name, ?array $user, ?array $st, array $sums, CarbonImmutable $now): array
    {
        $st = $st ?? [];
        $seen = $st['last_seen_at'] ?? null;
        $age = $seen ? $now->getTimestamp() - $seen->getTimestamp() : null;
        $view = [
            'name' => $name,
            'profile' => $user ? KeyPool::profile($user) : null,
            'role' => $user['role'] ?? null,
            'active' => $user ? (bool) $user['active'] : null,
            'added_at' => $user ? Time::iso($user['created_at'] ?? null) : null,
            'removed_at' => ($user && ! $user['active']) ? Time::iso($user['revoked_at'] ?? null) : null,
            'removed_reason' => ($user && ! $user['active']) ? $user['revoked_reason'] : null,
            'tracked_since' => Time::iso($st['tracked_since'] ?? null),
            'first_seen_at' => Time::iso($st['first_seen_at'] ?? null),
            'last_seen_at' => Time::iso($seen),
            'online' => $seen !== null && $age >= 0 && $age <= self::ONLINE_SECONDS,
            'connections' => (int) ($st['connections'] ?? 0),
            'up_total' => (int) ($st['up_total'] ?? 0),
            'down_total' => (int) ($st['down_total'] ?? 0),
            'last_client_ip' => $st['last_client_ip'] ?? null,
            'last_server' => $st['last_server'] ?? null,
            'last_server_ip' => $st['last_server_ip'] ?? null,
        ];
        foreach (['24h' => 1, '7d' => 7, '30d' => 30] as $label => $days) {
            [$up, $down] = $sums[$days][$name] ?? [0, 0];
            $view['up_'.$label] = $up;
            $view['down_'.$label] = $down;
        }
        return $view;
    }

    public function trafficSums(?array $names, CarbonImmutable $now): array
    {
        $out = [];
        foreach ([1, 7, 30] as $d) {
            $out[$d] = $this->store->keyTrafficSums($names, Time::hourFloor($now->subDays($d)));
        }
        return $out;
    }
}
