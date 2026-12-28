<?php

namespace App\Http\Controllers\Api;

use App\Services\Orders;
use App\Services\Principal;
use App\Services\Tbank;
use App\Support\ApiError;
use App\Support\Subs;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/** Подписка: заказы и оплата через Т-Банк; старые чеки проверяет суперадмин. */
class OrdersController extends Base
{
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
        $b = $this->body($r, ['months' => 'required|integer', 'account' => 'nullable|string|max:32', 'kind' => 'nullable|string|max:16']);
        if (($b['kind'] ?? null) !== 'tbank') {   // приложение, которое умеет только перевод и чек
            throw ApiError::conflict('перевод по реквизитам закрыт: обновите приложение vampn');
        }
        $acc = $this->orderAccount($this->p($r), $b['account']);
        return $this->core->orderView(app(Orders::class)->open($acc, (int) $b['months'], Subs::planTotal((int) $b['months'])));
    }

    /** Оплачен ли заказ. Как только деньги пришли, ответ ждёт, пока включится ключ. */
    public function show(Request $r, int $oid)
    {
        $p = $this->p($r);
        $o = $this->core->store->getOrder($oid);
        if (! $o || ! in_array((int) $o['user_id'], $p->ids(), true)) {
            throw ApiError::notFound('нет такого заказа');
        }
        $orders = app(Orders::class);
        $o = $orders->refresh($o);
        $note = $o['status'] === 'verified' ? $orders->turnOn($o, $this->core->now()) : '';
        return ['order' => $this->core->orderView($o), 'note' => $note,
            'user' => $this->core->userView($p->email, $this->core->store->loginAccountsByEmail($p->email))];
    }

    /** Уведомление Т-Банка. Ответ банку - ровно OK, иначе он будет повторять; ключи включаются уже после ответа. */
    public function bankNotify(Request $r, Tbank $bank)
    {
        $n = json_decode($r->getContent(), true);   // как прислал банк: подпись считается по нетронутым значениям
        if (! is_array($n) || ! $bank->genuine($n)) {
            Log::warning('TBANK: уведомление с чужой подписью');
            throw ApiError::forbidden('подпись не сошлась');
        }
        $orders = app(Orders::class);
        try {
            $o = $orders->settle($n);
            defer(fn () => $orders->turnOn($o, $this->core->now()));
        } catch (ApiError $e) {   // не наш заказ или другая сумма: повтор не поможет, запись есть в журнале
            Log::error('TBANK: '.($n['OrderId'] ?? '?').' '.($n['Status'] ?? '?').': '.$e->getMessage());
        }
        return response('OK', 200, ['Content-Type' => 'text/plain']);
    }

    public function mine(Request $r)
    {
        return ['orders' => array_map(fn ($o) => $this->core->orderView($o), $this->core->store->listOrders($this->p($r)->ids(), limit: 50))];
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
        return response(Subs::readReceipt($path), 200, ['Content-Type' => $o['receipt_mime'] ?: 'application/octet-stream', 'Cache-Control' => 'no-store']);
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
}
