<?php

namespace App\Http\Controllers\Api;

use App\Services\Orders;
use App\Services\Principal;
use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Subs;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/** Подписка: заказы, чеки, реквизиты; проверка чеков суперадмином. */
class OrdersController extends Base
{
    public const ALIPAY_BANK = 'Alipay';

    private function orderAccount(Principal $p, ?string $name): array
    {
        $now = $this->core->now();
        if ($name) {
            $acc = null;
            foreach ($p->accounts as $a) {
                if ($a['name'] === $name) {
                    $acc = $a;
                    break;
                }
            }
            if (! $acc) {
                throw ApiError::notFound('нет такого ключа');
            }
        } else {
            // подписка одна на человека: заказ привязывается к первому ключу, срок получают все его ключи
            $payable = array_values(array_filter($p->accounts, fn ($a) => ! in_array(Subs::accountState($a, $now), ['admin', 'exempt'], true)));
            if (! $payable) {
                throw ApiError::badRequest('платить не за что: подписка не нужна');
            }
            $acc = $payable[0];
        }
        if (in_array(Subs::accountState($acc, $now), ['admin', 'exempt'], true)) {
            throw ApiError::conflict('для этого ключа подписка не нужна');
        }
        return $acc;
    }

    public function create(Request $r)
    {
        $b = $this->body($r, ['months' => 'required|integer', 'account' => 'nullable|string|max:32', 'kind' => 'nullable|in:transfer,alipay']);
        $kind = $b['kind'] ?? 'transfer';
        $acc = $this->orderAccount($this->p($r), $b['account']);
        $total = Subs::planTotal((int) $b['months']);
        $now = $this->core->now();
        $store = $this->core->store;
        $method = $store->pickPaymentMethod($now, $kind);
        if (! $method) {
            throw ApiError::conflict($kind === 'transfer' ? 'оплата сейчас недоступна: нет реквизитов, напишите администратору'
                : 'оплата на Alipay сейчас недоступна, выберите перевод');
        }
        $store->cancelOpenOrders((int) $acc['id']);
        $oid = $store->createOrder((int) $acc['id'], $acc['email'], (int) $b['months'], $total, $method, $now);
        Log::warning("ORDER #{$oid} {$acc['name']} {$b['months']} мес {$total} руб");
        return $this->core->orderView($store->getOrder($oid));
    }

    public function mine(Request $r)
    {
        return ['orders' => array_map(fn ($o) => $this->core->orderView($o), $this->core->store->listOrders($this->p($r)->ids(), limit: 50))];
    }

    /** Скриншот чека = подтверждение оплаты: ключ выдаётся сразу, админ сверяет чек со счётом потом. */
    public function receipt(Request $r, int $oid)
    {
        $b = $this->body($r, ['image' => 'required|string|max:12000000', 'mime' => 'required|string|max:32']);
        $p = $this->p($r);
        $store = $this->core->store;
        $o = $store->getOrder($oid);
        if (! $o || ! in_array((int) $o['user_id'], $p->ids(), true)) {
            throw ApiError::notFound('нет такого заказа');
        }
        if ($o['status'] !== 'created') {
            throw ApiError::conflict(in_array($o['status'], ['receipt_uploaded', 'verified'], true) ? 'чек к этому заказу уже загружен' : 'заказ закрыт');
        }
        [$data, $mime, $ext] = Subs::decodeReceipt($b['image'], $b['mime'], (int) config('vampn.receipt_max_bytes'));
        $file = Subs::saveReceipt((string) config('vampn.receipts_dir'), $oid, $data, $ext);
        $now = $this->core->now();
        $user = $store->getUserById((int) $o['user_id']);
        // подписка одна на человека: срок считается от самого дальнего оплаченного у его работающих ключей
        $keys = KeyPool::pool($store->keysByEmail($user['email']));
        $paid = null;
        foreach ($keys as $k) {
            if ($k['active'] && $k['paid_until'] && ($paid === null || $k['paid_until'] > $paid)) {
                $paid = $k['paid_until'];
            }
        }
        $start = ($paid && $paid > $now) ? $paid : $now;
        $until = Subs::addMonths($start, (int) $o['months']);
        $store->setOrderReceipt($oid, $file, $mime, $now, $start, $until);
        $store->setPaidUntilEmail($user['email'], $until);
        $store->addEvent((int) $user['id'], 'paid', null, sprintf('%d мес, заказ #%d', $o['months'], $oid), 'app');
        $note = $this->core->subs->activate($store->getUserById((int) $user['id']), $now);
        foreach ($keys as $k) {   // остальные ключи человека, отключённые за неоплату, включаются тоже
            if ((int) $k['id'] !== (int) $user['id'] && ! $k['active']) {
                $this->core->subs->activate($store->getUserById((int) $k['id']), $now);
            }
        }
        foreach ($store->listUsers() as $a) {
            if ($a['role'] === 'admin' && $a['active']) {
                $store->addNotification((int) $a['id'], null, 'info', sprintf('Чек на проверку: заказ #%d, %d ₽, %s', $oid, $o['amount'], $user['name']), $now);
            }
        }
        Log::warning("RECEIPT order #{$oid} {$user['name']} до {$until}");
        return ['order' => $this->core->orderView($store->getOrder($oid)), 'note' => $note,
            'user' => $this->core->userView($p->email, $store->loginAccountsByEmail($p->email))];
    }

    // ---------- суперадмин ----------
    public function adminList(Request $r)
    {
        $status = $r->query('status');
        if ($status && ! in_array($status, ['created', 'receipt_uploaded', 'verified', 'rejected', 'cancelled'], true)) {
            throw ApiError::badRequest('нет такого статуса');
        }
        $limit = max(1, min((int) $r->query('limit', 200), 500));
        return ['orders' => array_map(fn ($o) => $this->core->orderView($o, true), $this->core->store->listOrders(null, $status ?: null, $limit))];
    }

    public function adminReceipt(int $oid)
    {
        $o = $this->core->store->getOrder($oid);
        $path = $o ? Subs::receiptPath((string) config('vampn.receipts_dir'), $o['receipt_file']) : null;
        if (! $path) {
            throw ApiError::notFound('чека нет');
        }
        return response(file_get_contents($path), 200, ['Content-Type' => $o['receipt_mime'] ?: 'application/octet-stream', 'Cache-Control' => 'no-store']);
    }

    public function adminVerify(Request $r, int $oid)
    {
        return $this->core->orderView(app(Orders::class)->verify($oid, $this->p($r)->email), true);
    }

    /** Чек не сошёлся со счётом: срок заказа снимается; не осталось оплаченного срока - ключ отключается. */
    public function adminReject(Request $r, int $oid)
    {
        $b = $this->body($r, ['reason' => 'nullable|string|max:255']);
        return $this->core->orderView(app(Orders::class)->reject($oid, $this->p($r)->email, $b['reason'] ?? null), true);
    }

    public static function cleanAlipay(?string $v): ?string
    {
        if ($v === null || trim($v) === '') {
            return null;
        }
        $v = implode(' ', preg_split('/\s+/', trim($v)));
        if (! preg_match('/^[A-Za-z0-9+@._ -]{3,64}$/', $v)) {
            throw ApiError::badRequest('счёт Alipay: телефон с кодом страны, почта или ID');
        }
        return $v;
    }

    public static function cleanCard(?string $v): ?string
    {
        if ($v === null || trim($v) === '') {
            return null;
        }
        $digits = preg_replace('/\D/', '', $v);
        if (strlen($digits) < 13 || strlen($digits) > 19 || preg_match('/[^0-9 -]/', trim($v))) {
            throw ApiError::badRequest('номер карты: 13-19 цифр');
        }
        return $digits;
    }

    public static function cleanPhone(?string $v): ?string
    {
        if ($v === null || trim($v) === '') {
            return null;
        }
        $d = preg_replace('/\D/', '', $v);
        if (strlen($d) === 11 && in_array($d[0], ['7', '8'], true)) {
            return '+7'.substr($d, 1);
        }
        if (strlen($d) === 10) {
            return '+7'.$d;
        }
        throw ApiError::badRequest('телефон для СБП: +7 и 10 цифр');
    }

    public function methods()
    {
        return ['methods' => array_map(fn ($m) => $this->core->methodView($m), $this->core->store->listPaymentMethods())];
    }

    public function methodCreate(Request $r)
    {
        $b = $this->body($r, ['kind' => 'nullable|in:transfer,alipay', 'bank' => 'nullable|string|max:64', 'holder_name' => 'required|string|min:1|max:128',
            'card_number' => 'nullable|string|max:32', 'sbp_phone' => 'nullable|string|max:32', 'alipay_account' => 'nullable|string|max:64',
            'active' => 'nullable|boolean']);
        $store = $this->core->store;
        $active = $b['active'] ?? true;
        $by = $this->p($r)->email;
        if (($b['kind'] ?? 'transfer') === 'alipay') {
            $account = self::cleanAlipay($b['alipay_account']);
            if (! $account) {
                throw ApiError::badRequest('нужен счёт Alipay: телефон с кодом страны, почта или ID');
            }
            $mid = $store->createPaymentMethod(self::ALIPAY_BANK, trim($b['holder_name']), null, null, (bool) $active, 'alipay', $account);
            Log::warning("PAYMENT METHOD #{$mid} (alipay) added by {$by}");
            return $this->core->methodView($store->getPaymentMethod($mid));
        }
        if (trim((string) $b['bank']) === '') {
            throw ApiError::badRequest('укажите банк');
        }
        [$card, $phone] = [self::cleanCard($b['card_number']), self::cleanPhone($b['sbp_phone'])];
        if (! $card && ! $phone) {
            throw ApiError::badRequest('нужен номер карты или телефон для СБП');
        }
        $mid = $store->createPaymentMethod(trim($b['bank']), trim($b['holder_name']), $card, $phone, (bool) $active);
        Log::warning("PAYMENT METHOD #{$mid} added by {$by}");
        return $this->core->methodView($store->getPaymentMethod($mid));
    }

    public function methodPatch(Request $r, int $mid)
    {
        $store = $this->core->store;
        $m = $store->getPaymentMethod($mid);
        if (! $m) {
            throw ApiError::notFound('нет таких реквизитов');
        }
        $sent = $r->json()->all();
        $b = $this->body($r, ['bank' => 'nullable|string|min:1|max:64', 'holder_name' => 'nullable|string|min:1|max:128',
            'card_number' => 'nullable|string|max:32', 'sbp_phone' => 'nullable|string|max:32', 'alipay_account' => 'nullable|string|max:64',
            'active' => 'nullable|boolean']);
        $f = [];
        if (array_key_exists('bank', $sent) && $b['bank']) {
            $f['bank'] = trim($b['bank']);
        }
        if (array_key_exists('holder_name', $sent) && $b['holder_name']) {
            $f['holder_name'] = trim($b['holder_name']);
        }
        if (array_key_exists('card_number', $sent)) {
            $f['card_number'] = self::cleanCard($b['card_number']);
        }
        if (array_key_exists('sbp_phone', $sent)) {
            $f['sbp_phone'] = self::cleanPhone($b['sbp_phone']);
        }
        if (array_key_exists('alipay_account', $sent)) {
            $f['alipay_account'] = self::cleanAlipay($b['alipay_account']);
        }
        if (array_key_exists('active', $sent) && $b['active'] !== null) {
            $f['active'] = $b['active'] ? 1 : 0;
        }
        if (($m['kind'] ?: 'transfer') === 'alipay') {
            unset($f['card_number'], $f['sbp_phone'], $f['bank']);
            if (! (array_key_exists('alipay_account', $f) ? $f['alipay_account'] : $m['alipay_account'])) {
                throw ApiError::badRequest('нужен счёт Alipay: телефон с кодом страны, почта или ID');
            }
        } else {
            unset($f['alipay_account']);
            $card = array_key_exists('card_number', $f) ? $f['card_number'] : $m['card_number'];
            $phone = array_key_exists('sbp_phone', $f) ? $f['sbp_phone'] : $m['sbp_phone'];
            if (! $card && ! $phone) {
                throw ApiError::badRequest('нужен номер карты или телефон для СБП');
            }
        }
        $store->updatePaymentMethod($mid, $f);
        Log::warning("PAYMENT METHOD #{$mid} changed by {$this->p($r)->email}");
        return $this->core->methodView($store->getPaymentMethod($mid));
    }
}
