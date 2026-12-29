<?php

namespace App\Http\Controllers\Api;

use App\Services\AdminOps;
use App\Services\Countries;
use App\Services\KeyDevices;
use App\Services\Vampn;
use App\Services\Principal;
use App\Support\ApiError;
use App\Support\KeyConfs;
use App\Support\KeyPool;
use App\Support\Security;
use App\Support\Subs;
use App\Support\Time;
use App\Support\VampnArgs;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * Ключи: ссылка и .conf, перевыпуск, свои ключи (выпустить до трёх, удалить), закрепление и подпись,
 * передача другу (по почте, QR, файлом .vampn) и возврат; принимать ключи от других - сколько угодно.
 */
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
        if (strcasecmp((string) $acc['email'], $p->email) === 0) {   // суперадмин, глядя на чужой ключ, его не занимает
            $this->core->devices->take($acc);
        }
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
        // ссылка и .conf - секреты, в базе не хранятся; confs - тот же ключ во всех живых ячейках (основная первой) для встроенного туннеля
        return ['name' => $acc['name'], 'link' => $link, 'conf' => $conf, 'confs' => $this->confs($v, $acc['name'])];
    }

    /** Ключ во всех живых ячейках; не вышло (старый vampn, нет копий) - пусто, приложение подключится одним conf. */
    private function confs(Vampn $v, string $name): array
    {
        try {
            return app(Countries::class)->mark(KeyConfs::parse($v->runOk('keyconfs', $name)));
        } catch (ApiError) {
            return [];
        }
    }

    public function resend(Request $r, string $name)
    {
        $p = $this->p($r);
        $acc = $this->core->accountFor($p, $name);
        $this->core->notWithFriend($acc);
        throw ApiError::conflict(AdminOps::NO_KEY_MAIL);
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
        $prefs = $this->core->store->keyPrefs($p->email);
        $pref = fn (?string $n) => KeyPool::prefsView($prefs[$n ?? ''] ?? null);
        $out = [];
        foreach ($keys as $k) {
            if (KeyPool::removed($k)) {
                continue;
            }
            $sh = KeyPool::inPool($k) ? $this->core->liveShare((int) $k['id'], $now) : null;
            $out[] = ['name' => $k['name'], 'profile' => KeyPool::profile($k), 'active' => (bool) $k['active'], 'in_pool' => KeyPool::inPool($k),
                'state' => Subs::accountState($k, $now), 'on_pause' => KeyPool::paused($k), 'created_at' => Time::iso($k['created_at']),
                'revoked_at' => ! $k['active'] ? Time::iso($k['revoked_at']) : null,
                'revoked_reason' => ! $k['active'] ? $k['revoked_reason'] : null,
                'own_cell' => KeyPool::isOwnCell($k) ? (int) $k['own_cell'] : null,
                'share' => $sh ? $this->core->shareView($sh) : null] + (KeyPool::inPool($k) ? $pref($k['name']) + $this->core->placeOf($k, $now) : KeyPool::prefsView(null));
        }
        $limit = $this->onlyFree($p, $keys, $now) ? 1 : KeyPool::limitFor($p->isAdmin(), $keys);
        return ['limit' => $limit, 'count' => count(KeyPool::counted($keys)), 'keys' => $out,
            'incoming' => array_map(function ($sh) use ($pref) {
                $v = $this->core->incomingView($sh);
                return $v + $pref($v['name']);
            }, $this->core->liveIncoming($p->email))];
    }

    private function onlyFree(Principal $p, array $keys, CarbonImmutable $now): bool
    {
        return ! $p->isAdmin() && KeyPool::onlyFree($keys, $now);
    }

    /** Новый ключ: пока ключей меньше трёх - добавляется (имя-2, имя-3); replace - новый ключ под тем же именем, старый - в историю. */
    public function create(Request $r)
    {
        $b = $this->body($r, ['replace' => 'nullable|string|max:32']);
        $p = $this->p($r);
        $this->core->notPaused($p->email);
        $now = $this->core->now();
        $store = $this->core->store;
        $keys = $store->keysByEmail($p->email);
        $live = KeyPool::pool($keys);
        $ok = false;
        foreach ($live as $k) {
            $ok = $ok || in_array(Subs::accountState($k, $now), Subs::ALLOWED_STATES, true);
        }
        // заменить бесплатный ключ новым или создать его снова после удаления можно, второй - только с подпиской
        $ok = $ok || ((! empty($b['replace']) || ! KeyPool::counted($keys)) && $this->onlyFree($p, $keys, $now));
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
            if (KeyPool::isOwnCell($old)) {
                throw ApiError::conflict('это ключ вашей ячейки: удалите его и выпустите новый в ячейке');
            }
        } else {
            $lim = KeyPool::limitFor($p->isAdmin(), $keys);
            if ($lim !== null && count(KeyPool::counted($keys)) >= $lim) {
                throw ApiError::conflict('у вас уже '.KeyPool::count($lim).': выберите, какой из них заменить новым', ['limit' => $lim]);
            }
        }
        $r = $this->core->issueKey($p->email, $old, $now, $p->email);
        return $r + ['user' => $this->core->userView($p->email, $store->loginAccountsByEmail($p->email))];
    }

    /** Передать ключ другу: по почте (друг уже есть в приложении) или QR-кодом. */
    public function share(Request $r, string $name)
    {
        $b = $this->body($r, ['email' => 'nullable|string|max:255', 'qr' => 'nullable|boolean', 'file' => 'nullable|boolean']);
        $p = $this->p($r);
        $store = $this->core->store;
        $key = $this->core->ownKey($p, $name);
        $acc = $this->core->accountFor($p, $key['name']);   // без подписки делиться нельзя
        if ($this->onlyFree($p, $store->keysByEmail($p->email), $this->core->now())) {
            throw ApiError::paymentRequired('бесплатные дни - для одного устройства, передавать ключи можно с подпиской', ['name' => $key['name'], 'state' => 'free']);
        }
        if (! $acc['active']) {
            throw ApiError::conflict('ключ отключён');
        }
        $now = $this->core->now();
        $sh = $this->core->liveShare((int) $key['id'], $now);
        if ($sh && $sh['status'] === 'accepted') {
            throw ApiError::conflict("ключ передан на {$sh['to_email']}: сначала заберите его", ['shared_to' => $sh['to_email']]);
        }
        $expires = $now->addDays(KeyPool::FILE_TTL_DAYS);
        // скопировали ещё раз, а ключ пока не вставили: тот же код, снова на 7 дней - уже отправленный не пропадает
        $again = $sh && ! empty($b['file']) && $sh['via'] === 'file'
            && ($store->shareByToken(KeyPool::tokenHash(KeyPool::shareToken((int) $sh['id'])))['id'] ?? null) == $sh['id'];
        if ($sh && ! $again) {
            $this->core->finishShare($sh, 'cancelled', $p->email);
        }
        if (! empty($b['file'])) {   // «Скопировать ключ»: кто вставит его в vampn, тот и примет (код живёт 7 дней)
            $sid = $again ? (int) $sh['id'] : $store->createShare((int) $key['id'], $p->email, null, 'file', null, $expires, $now);
            $token = KeyPool::shareToken($sid);
            if (! $store->setShareToken($sid, KeyPool::tokenHash($token), $expires) && ($store->getShare($sid)['status'] ?? '') !== 'offered') {
                throw ApiError::conflict('ключ только что забрали: обновите экран');
            }
            Log::warning("SHARE #{$sid} file {$name} by {$p->email}");
            return $this->core->shareView($store->getShare($sid)) + ['qr' => KeyPool::QR_PREFIX.$token,
                'file' => KeyPool::filePayload($token, $key['name'], KeyPool::profile($key), $p->email, $r->getSchemeAndHttpHost(), $expires),
                'filename' => (KeyPool::profile($key) ?? $key['name']).'.vampn'];
        }
        if (! empty($b['qr'])) {
            [$token, $digest] = KeyPool::newToken();
            $sid = $store->createShare((int) $key['id'], $p->email, null, 'qr', $digest, $now->addMinutes(KeyPool::QR_TTL_MINUTES), $now);
            Log::warning("SHARE #{$sid} qr {$name} by {$p->email}");
            return $this->core->shareView($store->getShare($sid)) + ['qr' => KeyPool::QR_PREFIX.$token];
        }
        $email = Security::normalizeEmail($b['email'] ?? '');
        if (! Security::validEmail($email)) {
            throw ApiError::badRequest('укажите почту или выберите QR-код или файл');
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
        $b = $this->body($r, ['code' => 'required|string|max:4000']);
        $p = $this->p($r);
        $store = $this->core->store;
        $token = KeyPool::tokenFromText(KeyPool::codeFromFile($b['code']) ?? $b['code']);
        if (! $token) {
            throw ApiError::badRequest('это не код и не файл ключа vampn');
        }
        $sh = $store->shareByToken(KeyPool::tokenHash($token));
        // ответ потерялся в дороге, человек вставил ещё раз: ключ уже у него
        if ($sh && $sh['status'] === 'accepted' && $sh['to_email'] === Security::normalizeEmail($p->email)) {
            return $this->core->incomingView($sh);
        }
        if (! $sh || $sh['status'] !== 'offered' || ! in_array($sh['via'], KeyPool::TOKEN_VIAS, true)) {
            throw ApiError::notFound('код не найден или уже использован: попросите новый');
        }
        $now = $this->core->now();
        if (KeyPool::liveQrExpired($sh, $now)) {
            $store->endShare((int) $sh['id'], 'expired', $now);
            throw ApiError::conflict('код устарел: попросите новый');
        }
        $mine = $sh['owner_email'] === Security::normalizeEmail($p->email);
        if ($mine && ! KeyDevices::from()) {
            throw ApiError::conflict('это ваш ключ');
        }
        $key = $store->getUserById((int) $sh['key_user_id']);
        if (! $key || ! $key['active']) {
            throw ApiError::conflict('ключ отключён у владельца');
        }
        if ($mine) {   // вписал свой ключ на втором устройстве: ключ теперь здесь, передавать больше нечего
            $this->core->devices->take($key);
            $store->endShare((int) $sh['id'], 'cancelled', $now);
            return ['own' => true] + $this->core->incomingView($store->getShare((int) $sh['id'])) + $this->core->placeOf($key, $now);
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

    /** Настройки принятого ключа: для встроенного туннеля (conf, confs) и для AmneziaVPN (link). */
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
        $this->core->devices->take(['free' => 0] + $key);
        $v = $this->core->vampn->with(['by' => $p->email]);
        $conf = trim($v->runOk('keyconf', $key['name']));
        if ($conf === '') {
            throw ApiError::commandFailed('vampn не отдал настройки ключа');
        }
        try {   // ключ (токен) для AmneziaVPN: владелец заберёт ключ - его перевыпуск отключит и эту копию
            $link = VampnArgs::extractLink($v->runOk('link', $key['name']));
        } catch (ApiError) {
            $link = null;
        }
        return ['name' => $key['name'], 'conf' => $conf, 'link' => $link, 'confs' => $this->confs($v, $key['name'])];
    }

    /**
     * Удалить свой ключ насовсем (и отданный другу - у друга он тоже перестаёт работать): место из трёх освобождается,
     * ключ остаётся в истории. Последний свой ключ тоже: вход, подписка и остаток бесплатных дней остаются. Чужие ключи (принятые) - только вернуть владельцу.
     */
    public function destroy(Request $r, string $name)
    {
        $p = $this->p($r);
        $now = $this->core->now();
        $store = $this->core->store;
        $key = $this->core->ownKey($p, $name);
        if (($key['role'] ?? null) === 'admin' && ! empty($key['active']) && $store->activeAdminCount() <= 1) {
            throw ApiError::conflict('это последний ключ суперадмина: удалить его нельзя');
        }
        if ($this->core->lastKey($p, $key)) {
            $this->core->removeLast($key, $now);
        } else {
            $this->core->retireKey($key, 'deleted', $now);
        }
        $store->dropKeyPrefs($key['name']);
        Log::warning("KEY DELETED {$key['name']} by {$p->email}");
        return ['ok' => true, 'name' => $key['name'], 'user' => $this->core->userView($p->email, $store->loginAccountsByEmail($p->email))];
    }

    /**
     * Отозвать свой ключ: перестаёт работать везде (в том числе в AmneziaVPN), остаётся в ваших ключах и занимает место,
     * вернуть можно самому (с новыми ключами шифрования). Ключ у друга отзывается иначе - «отозвать у друга» (recall).
     */
    public function revoke(Request $r, string $name)
    {
        $p = $this->p($r);
        $now = $this->core->now();
        $key = $this->core->ownKey($p, $name);
        if (empty($key['active'])) {
            throw ApiError::conflict('ключ и так не работает');
        }
        $sh = $this->core->liveShare((int) $key['id'], $now);
        if ($sh && $sh['status'] === 'accepted') {
            throw ApiError::conflict("ключ передан на {$sh['to_email']}: сначала заберите его", ['shared_to' => $sh['to_email']]);
        }
        $this->core->guardOwnKeyOff($p, $key, 'отозвать');
        if ($sh) {   // код QR или файла ещё не приняли - он больше не действует
            $this->core->finishShare($sh, 'cancelled', $p->email);
        }
        $this->core->subs->suspend($key['name'], (int) $key['id'], KeyPool::OWNER_REVOKED, $now);
        Log::warning("KEY REVOKED BY OWNER {$key['name']} by {$p->email}");
        return ['ok' => true, 'name' => $key['name'],
            'user' => $this->core->userView($p->email, $this->core->store->loginAccountsByEmail($p->email))];
    }

    /** Вернуть свой отозванный ключ: снова заработает с новыми ключами шифрования. Кончилась подписка - сначала оплата. */
    public function restore(Request $r, string $name)
    {
        $p = $this->p($r);
        $now = $this->core->now();
        $this->core->notPaused($p->email);
        $key = $this->core->ownKey($p, $name);
        if (! empty($key['active']) || ($key['revoked_reason'] ?? null) !== KeyPool::OWNER_REVOKED) {
            throw ApiError::conflict('этот ключ вернуть нельзя: его отозвали не вы');
        }
        $expired = ($key['role'] ?? null) !== 'admin' && empty($key['subscription_exempt'])
            && ! empty($key['paid_until']) && Time::parse($key['paid_until']) <= $now;
        if ($expired) {
            throw ApiError::paymentRequired('подписка закончилась: оплатите её, и ключ можно будет вернуть',
                ['name' => $key['name'], 'state' => 'suspended']);
        }
        $cell = $this->core->personCell($p->email);
        $note = $this->core->subs->activate($key, $now, $cell);
        Log::warning("KEY RESTORED BY OWNER {$key['name']} by {$p->email}");
        return ['ok' => true, 'name' => $key['name'], 'note' => $note,
            'user' => $this->core->userView($p->email, $this->core->store->loginAccountsByEmail($p->email))];
    }

    /**
     * Закрепить ключ, подписать его своими словами, выбрать вид устройства: свой ключ или принятый от другого.
     * device присылает приложение, когда включило VPN этим ключом: модель устройства. Чего не прислали, то не меняется.
     */
    public function prefs(Request $r)
    {
        $b = $this->body($r, ['name' => 'required|string|max:64', 'pinned' => 'nullable|boolean', 'label' => 'nullable|string|max:200',
            'kind' => 'nullable|in:'.implode(',', [...KeyPool::KINDS, ...KeyPool::OLD_KINDS]), 'device' => 'nullable|string|max:200']);
        $p = $this->p($r);
        $name = $b['name'];
        if (! Security::validName($name)) {
            throw ApiError::badRequest('плохое имя');
        }
        $mine = false;
        foreach ($this->core->store->keysByEmail($p->email) as $k) {
            $mine = $mine || ($k['name'] === $name && KeyPool::inPool($k));
        }
        foreach ($this->core->liveIncoming($p->email) as $sh) {
            $u = $this->core->store->getUserById((int) $sh['key_user_id']);
            $mine = $mine || ($u && $u['name'] === $name);
        }
        if (! $mine) {
            throw ApiError::notFound('нет такого ключа');
        }
        $cur = $this->core->store->keyPrefs($p->email)[$name] ?? ['pinned' => false, 'label' => null, 'kind' => null, 'device' => null, 'device_at' => null];
        $now = $this->core->now();
        // поле не прислано - остаётся как было (закрепить, не трогая подпись, и наоборот)
        if ($b['pinned'] !== null) {
            $cur['pinned'] = (bool) $b['pinned'];
        }
        if ($r->json()->has('label')) {
            $cur['label'] = KeyPool::cleanLabel($b['label']);
        }
        if ($r->json()->has('kind')) {
            $cur['kind'] = in_array($b['kind'], KeyPool::KINDS, true) ? $b['kind'] : null;
        }
        $device = KeyPool::cleanLabel($b['device']);
        if ($device !== null) {
            $cur['device'] = $device;
            $cur['device_at'] = $now;
        }
        $this->core->store->setKeyPrefs(Security::normalizeEmail($p->email), $name, $cur, $now);
        return ['name' => $name] + KeyPool::prefsView($cur);
    }
}
