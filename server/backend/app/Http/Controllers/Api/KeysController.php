<?php

namespace App\Http\Controllers\Api;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Security;
use App\Support\Subs;
use App\Support\Time;
use App\Support\VampnArgs;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/** Ключи: ссылка и .conf, перевыпуск, до трёх ключей на человека, передача другу и возврат. */
class KeysController extends Base
{
    public function index(Request $r)
    {
        $p = $this->p($r);
        $ids = ($r->boolean('all') && $p->isAdmin()) ? null : $p->ids();
        return ['keys' => array_map(fn ($k) => ['id' => (int) $k['id'], 'user_name' => $k['user_name'], 'key_name' => $k['key_name'],
            'reason' => $k['reason'], 'issued_by' => $k['issued_by'], 'issued_at' => Time::iso($k['issued_at'])], $this->core->store->listKeys($ids))];
    }

    public function link(Request $r, string $name)
    {
        $p = $this->p($r);
        $acc = $this->core->accountFor($p, $name);
        $this->core->notWithFriend($acc);
        $v = $this->core->vampn->with(['by' => $p->email]);
        $link = VampnArgs::extractLink($v->runOk('link', $acc['name']));
        try {   // .conf нужен приложению для QR; если его нет, остаётся одна ссылка
            $conf = trim($v->runOk('keyconf', $acc['name'])) ?: null;
        } catch (ApiError) {
            $conf = null;
        }
        $nid = (int) $r->query('notification_id', 0);
        if ($nid) {
            $ids = $p->isAdmin() ? [(int) $acc['id'], ...$p->ids()] : $p->ids();
            $this->core->store->markNotification($nid, $ids, 'delivered_at', $this->core->now());
        }
        return ['name' => $acc['name'], 'link' => $link, 'conf' => $conf];   // ссылка и .conf - секреты, в базе не хранятся
    }

    public function resend(Request $r, string $name)
    {
        $p = $this->p($r);
        $acc = $this->core->accountFor($p, $name);
        $this->core->notWithFriend($acc);
        $this->core->vampn->with(['by' => $p->email])->runOk('resend', $acc['name']);
        return ['ok' => true];
    }

    /** Тот же ключ с новыми ключами шифрования (старые версии приложения и суперадмин). */
    public function reissue(Request $r, string $name)
    {
        $p = $this->p($r);
        $acc = $this->core->accountFor($p, $name);
        $sh = $this->core->heldByFriend((int) $acc['id'], $this->core->now());
        if ($sh) {   // копия у друга после перевыпуска не работает: передача закрывается
            $this->core->store->endShare((int) $sh['id'], 'recalled', $this->core->now());
            $this->core->notifyPerson($sh['to_email'], sprintf('Владелец забрал ключ VPN «%s»', $acc['name']));
        }
        [$keyId, $nid] = $this->core->reissueKey($acc, $p->accounts[0]['name']);
        return ['key_id' => $keyId, 'notification_id' => $nid];
    }

    public function mine(Request $r)
    {
        $p = $this->p($r);
        $now = $this->core->now();
        $keys = $this->core->store->keysByEmail($p->email);
        $out = [];
        foreach ($keys as $k) {
            $sh = KeyPool::inPool($k) ? $this->core->liveShare((int) $k['id'], $now) : null;
            $out[] = ['name' => $k['name'], 'profile' => KeyPool::profile($k), 'active' => (bool) $k['active'], 'in_pool' => KeyPool::inPool($k),
                'state' => Subs::accountState($k, $now), 'created_at' => Time::iso($k['created_at']),
                'revoked_at' => ! $k['active'] ? Time::iso($k['revoked_at']) : null,
                'revoked_reason' => ! $k['active'] ? $k['revoked_reason'] : null,
                'share' => $sh ? $this->core->shareView($sh) : null];
        }
        return ['limit' => KeyPool::limitFor($p->isAdmin()), 'count' => count(KeyPool::pool($keys)), 'keys' => $out,
            'incoming' => array_map(fn ($sh) => $this->core->incomingView($sh), $this->core->liveIncoming($p->email))];
    }

    /** Новый ключ: пока ключей меньше трёх - добавляется; replace - заменяет выбранный, старый уходит в историю. */
    public function create(Request $r)
    {
        $b = $this->body($r, ['replace' => 'nullable|string|max:32']);
        $p = $this->p($r);
        $now = $this->core->now();
        $store = $this->core->store;
        $keys = $store->keysByEmail($p->email);
        $live = KeyPool::pool($keys);
        $ok = false;
        foreach ($live as $k) {
            $ok = $ok || in_array(Subs::accountState($k, $now), Subs::ALLOWED_STATES, true);
        }
        if (! $p->isAdmin() && ! $ok) {
            throw ApiError::paymentRequired('нужна подписка', ['name' => $live[0]['name'] ?? null,
                'state' => $live ? Subs::accountState($live[0], $now) : 'pending']);
        }
        $old = null;
        if (! empty($b['replace'])) {
            foreach ($live as $k) {
                if ($k['name'] === $b['replace']) {
                    $old = $k;
                    break;
                }
            }
            if (! $old) {
                throw ApiError::notFound('нет такого ключа');
            }
        } else {
            $lim = KeyPool::limitFor($p->isAdmin());
            if ($lim !== null && count($live) >= $lim) {
                throw ApiError::conflict("у вас уже {$lim} ключа: выберите, какой из них заменить новым", ['limit' => $lim]);
            }
        }
        [$exempt, $paid] = KeyPool::inheritedSubscription($keys);
        $name = Subs::prettyName(fn ($n) => $store->nameTaken($n));
        $uid = $store->createKeyUser($name, $p->email, $now, $exempt, $paid);
        $store->addEvent($uid, 'created', null, $p->email, 'app');
        $note = $this->core->subs->activate($store->getUserById($uid), $now);
        if ($old) {
            $this->core->retireKey($old, 'replaced', $now);
            $store->addEvent((int) $old['id'], 'replaced', $old['name'], $name, 'app');
        }
        Log::warning("KEY NEW {$name} for {$p->email}".($old ? " вместо {$old['name']}" : ''));
        return ['name' => $name, 'note' => $note, 'replaced' => $old['name'] ?? null,
            'user' => $this->core->userView($p->email, $store->loginAccountsByEmail($p->email))];
    }

    /** Передать ключ другу: по почте (друг уже есть в приложении) или QR-кодом. */
    public function share(Request $r, string $name)
    {
        $b = $this->body($r, ['email' => 'nullable|string|max:255', 'qr' => 'nullable|boolean']);
        $p = $this->p($r);
        $store = $this->core->store;
        $key = $this->core->ownKey($p, $name);
        $acc = $this->core->accountFor($p, $key['name']);   // без подписки делиться нельзя
        if (! $acc['active']) {
            throw ApiError::conflict('ключ отключён');
        }
        $now = $this->core->now();
        $sh = $this->core->liveShare((int) $key['id'], $now);
        if ($sh && $sh['status'] === 'accepted') {
            throw ApiError::conflict("ключ сейчас у друга ({$sh['to_email']}): сначала заберите его", ['shared_to' => $sh['to_email']]);
        }
        if ($sh) {
            $this->core->finishShare($sh, 'cancelled', $p->email);
        }
        if (! empty($b['qr'])) {
            [$token, $digest] = KeyPool::newToken();
            $sid = $store->createShare((int) $key['id'], $p->email, null, 'qr', $digest, $now->addMinutes(KeyPool::QR_TTL_MINUTES), $now);
            Log::warning("SHARE #{$sid} qr {$name} by {$p->email}");
            return $this->core->shareView($store->getShare($sid)) + ['qr' => KeyPool::QR_PREFIX.$token];
        }
        $email = Security::normalizeEmail($b['email'] ?? '');
        if (! Security::validEmail($email)) {
            throw ApiError::badRequest('укажите почту друга или выберите QR-код');
        }
        if ($email === Security::normalizeEmail($p->email)) {
            throw ApiError::badRequest('это ваша почта');
        }
        if (! $store->loginAccountsByEmail($email)) {
            throw ApiError::notFound('в приложении vampn нет человека с такой почтой: пусть войдёт в приложение или отсканирует QR-код');
        }
        $sid = $store->createShare((int) $key['id'], $p->email, $email, 'email', null, null, $now);
        $this->core->notifyPerson($email, sprintf('Вам передали ключ VPN «%s» (%s)', $name, $p->email), 'Откройте приложение vampn, чтобы принять ключ');
        $this->core->mailer->sendText($email, 'vampn: вам передали ключ',
            sprintf("%s передаёт вам ключ VPN «%s».\n\nОткройте приложение vampn, чтобы принять его.\n", $p->email, $name));
        Log::warning("SHARE #{$sid} email {$name} -> {$email}");
        return $this->core->shareView($store->getShare($sid));
    }

    public function recall(Request $r, string $name)
    {
        $p = $this->p($r);
        $key = $this->core->ownKey($p, $name);
        $sh = $this->core->liveShare((int) $key['id'], $this->core->now());
        if (! $sh) {
            throw ApiError::conflict('ключ никому не передан');
        }
        $this->core->finishShare($sh, $sh['status'] === 'accepted' ? 'recalled' : 'cancelled', $p->email);
        return ['ok' => true, 'reissued' => $sh['status'] === 'accepted'];
    }

    // ---------- что передали мне ----------
    public function incoming(Request $r)
    {
        return ['incoming' => array_map(fn ($sh) => $this->core->incomingView($sh), $this->core->liveIncoming($this->p($r)->email))];
    }

    public function redeem(Request $r)
    {
        $b = $this->body($r, ['code' => 'required|string|max:200']);
        $p = $this->p($r);
        $store = $this->core->store;
        $token = KeyPool::tokenFromText($b['code']);
        if (! $token) {
            throw ApiError::badRequest('это не QR-код ключа vampn');
        }
        $sh = $store->shareByToken(KeyPool::tokenHash($token));
        if (! $sh || $sh['status'] !== 'offered' || $sh['via'] !== 'qr') {
            throw ApiError::notFound('код не найден или уже использован: попросите показать новый');
        }
        $now = $this->core->now();
        if (KeyPool::liveQrExpired($sh, $now)) {
            $store->endShare((int) $sh['id'], 'expired', $now);
            throw ApiError::conflict('код устарел: попросите показать новый');
        }
        if ($sh['owner_email'] === Security::normalizeEmail($p->email)) {
            throw ApiError::conflict('это ваш ключ');
        }
        $key = $store->getUserById((int) $sh['key_user_id']);
        if (! $key || ! $key['active']) {
            throw ApiError::conflict('ключ отключён у владельца');
        }
        return $this->core->acceptShare($sh, $p);
    }

    public function accept(Request $r, int $sid)
    {
        $p = $this->p($r);
        $sh = $this->core->myShare($p, $sid);
        if ($sh['status'] !== 'offered') {
            throw ApiError::conflict('эта передача уже закрыта');
        }
        return $this->core->acceptShare($sh, $p);
    }

    public function decline(Request $r, int $sid)
    {
        $p = $this->p($r);
        $sh = $this->core->myShare($p, $sid);
        if ($sh['status'] !== 'offered') {
            throw ApiError::conflict('эта передача уже закрыта');
        }
        $this->core->finishShare($sh, 'declined', $p->email);
        return ['ok' => true];
    }

    public function giveBack(Request $r, int $sid)
    {
        $p = $this->p($r);
        $sh = $this->core->myShare($p, $sid);
        if ($sh['status'] !== 'accepted') {
            throw ApiError::conflict('ключ уже не у вас');
        }
        $this->core->finishShare($sh, 'returned', $p->email);
        return ['ok' => true];
    }

    /** Настройки туннеля для чужого ключа: только встроенному туннелю, без ссылки и QR. */
    public function conf(Request $r, int $sid)
    {
        $p = $this->p($r);
        $sh = $this->core->myShare($p, $sid);
        if ($sh['status'] !== 'accepted') {
            throw ApiError::conflict('ключ уже не у вас');
        }
        $key = $this->core->store->getUserById((int) $sh['key_user_id']);
        if (! $key || ! $key['active']) {
            throw ApiError::conflict('ключ сейчас отключён у владельца');
        }
        $conf = trim($this->core->vampn->with(['by' => $p->email])->runOk('keyconf', $key['name']));
        if ($conf === '') {
            throw ApiError::commandFailed('vampn не отдал настройки ключа');
        }
        return ['name' => $key['name'], 'conf' => $conf, 'link' => null];
    }
}
