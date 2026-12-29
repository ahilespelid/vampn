<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\PersonSettings;
use App\Support\Subs;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/** Оплаты: деньги через Т-Банк включают подписку сами; старые чеки суперадмин подтверждает или отклоняет вручную. */
class Orders
{
    public function __construct(private Store $store, private Subscriptions $subs, private Mailer $mailer, private Tbank $bank) {}

    /** Новый счёт в банке: заказ с адресом страницы оплаты. */
    public function open(array $acc, int $months, int $total): array
    {
        if (! $this->bank->ready()) {
            throw ApiError::conflict('оплата сейчас недоступна: нет реквизитов');   // по слову «реквизит» старые приложения понимают, что оплата закрыта
        }
        $this->store->cancelOpenOrders((int) $acc['id']);
        $oid = $this->store->createOrder((int) $acc['id'], $acc['email'], $months, $total, \App\Support\Time::now());
        try {
            [$payment, $url] = $this->bank->init($this->store->getOrder($oid), "Подписка vampn, {$months} мес");
        } catch (ApiError $e) {
            $this->store->cancelOrder($oid);
            throw $e;
        }
        $this->store->setOrderPayment($oid, $payment, $url);
        Log::warning("ORDER #{$oid} {$acc['name']} {$months} мес {$total} руб");
        return $this->store->getOrder($oid);
    }

    /** Спросить банк об оплате: уведомление могло задержаться. Банк молчит - заказ как был. */
    public function refresh(array $o): array
    {
        if ($o['payment_id'] && in_array($o['status'], ['created', 'cancelled'], true)) {
            try {
                $this->settle($this->bank->state($o['payment_id']));
            } catch (ApiError $e) {
                Log::warning("ORDER #{$o['id']}: {$e->getMessage()}");
            }
        }
        return $this->store->getOrder((int) $o['id']);
    }

    /** Счета за последние дни, о которых банк не сообщил. */
    public function refreshAll(CarbonImmutable $now): int
    {
        $paid = 0;
        foreach ($this->bank->ready() ? $this->store->ordersToCheck($now->subDays(3)) : [] as $o) {
            $o = $this->refresh($o);
            if ($o['status'] === 'verified') {
                $this->turnOn($o, $now);
                $paid++;
            }
        }
        return $paid;
    }

    /**
     * Что сообщил банк: деньги пришли - срок продлён (один раз, сколько бы ни сообщали), вернулись - срок снят.
     * Ключи после оплаты включает turnOn: это небыстро, а банк ждёт ответ десять секунд.
     */
    public function settle(array $b): array
    {
        $o = $this->store->getOrderByPayment((string) ($b['PaymentId'] ?? ''));
        if (! $o || ($b['OrderId'] ?? null) !== $this->bank->orderId((int) $o['id'])) {
            throw ApiError::notFound('нет такого платежа');
        }
        $oid = (int) $o['id'];
        $now = \App\Support\Time::now();
        $status = (string) ($b['Status'] ?? '');
        if ($status === Tbank::PAID) {
            if ((int) ($b['Amount'] ?? 0) !== (int) $o['amount'] * 100) {
                Log::error("ORDER #{$oid}: банк назвал сумму ".($b['Amount'] ?? '?')." коп., а в заказе {$o['amount']} руб");
                throw ApiError::conflict('сумма не совпала с заказом');
            }
            DB::transaction(function () use ($o, $oid, $now) {
                DB::table('users')->where('email', $o['email'])->lockForUpdate()->pluck('id');   // два платежа сразу не затрут срок друг друга
                if ($this->store->claimOrderPaid($oid, $now)) {
                    $this->extend($o, $now);
                }
            });
        } elseif (in_array($status, Tbank::RETURNED, true) && $o['status'] !== 'rejected') {
            $this->takeBack($o, 'Т-Банк', 'деньги возвращены', $now);
        } elseif (in_array($status, Tbank::CLOSED, true)) {
            $this->store->cancelOrder($oid);
        }
        return $this->store->getOrder($oid);
    }

    /** Включить ключи, отключённые за неоплату. Повтор ничего не меняет; после конца срока не включает. */
    public function turnOn(array $o, CarbonImmutable $now): string
    {
        $note = 'ключ появится в приложении в течение минуты';
        if ($o['status'] !== 'verified' || ! $o['period_until'] || $o['period_until'] <= $now) {
            return $note;
        }
        if (PersonSettings::pausedAt($o['email'])) {
            return $note;   // на паузу поставили уже после этой оплаты
        }
        $off = KeyPool::toTurnOn($this->store->keysByEmail($o['email']));
        if (! $off) {
            return '';   // продлил вовремя: ключи и так работают
        }
        $lock = Cache::lock('order-on-'.md5($o['email']), 600);
        if (! $lock->get()) {
            return $note;   // уже включает уведомление банка или приложение
        }
        try {
            foreach ($off as $k) {
                $u = $this->store->getUserById((int) $k['id']);
                if (! $u['active']) {   // пока ждали, мог включить другой запрос
                    $note = $this->subs->activate($u, $now);
                }
            }
        } finally {
            $lock->release();
        }
        return $note;
    }

    public function verify(int $oid, string $by): array
    {
        $o = $this->store->getOrder($oid);
        if (! $o) {
            throw ApiError::notFound('нет такого заказа');
        }
        $now = \App\Support\Time::now();
        if (! $this->store->claimOrderVerified($oid, $by, $now)) {
            throw ApiError::conflict('подтвердить можно только заказ с загруженным чеком');
        }
        if (! $o['period_until']) {   // чек ждал проверки: доступ открывается сейчас
            $this->grant($o, $now);
            $until = $this->store->getOrder($oid)['period_until']->setTimezone(config('vampn.admin_tz'))->format('d.m.Y');
            $this->mailer->sendText($o['email'], 'vampn: оплата подтверждена',
                "Оплата по заказу #{$oid} подтверждена, подписка vampn действует до {$until}.\n\nКлюч есть в приложении vampn.\n");
        }
        Log::warning("ORDER #{$oid} verified by {$by}");
        return $this->store->getOrder($oid);
    }

    /** Чек подтверждён: срок и ключи. */
    private function grant(array $o, CarbonImmutable $now): void
    {
        $this->extend($o, $now);
        $this->turnOn($this->store->getOrder((int) $o['id']), $now);
    }

    /** Срок получают все ключи человека. */
    private function extend(array $o, CarbonImmutable $now): void
    {
        $store = $this->store;
        $oid = (int) $o['id'];
        $user = $store->getUserById((int) $o['user_id']);
        PersonSettings::endPause($user['email'], $now);   // заплатил - значит, пользуется: пауза кончилась, её дни вернулись
        // подписка одна на человека: срок считается от самого дальнего оплаченного у его работающих ключей
        $keys = KeyPool::pool($store->keysByEmail($user['email']));
        $paid = null;
        foreach ($keys as $k) {
            if (($k['active'] || KeyPool::paused($k)) && $k['paid_until'] && ($paid === null || $k['paid_until'] > $paid)) {
                $paid = $k['paid_until'];
            }
        }
        $start = ($paid && $paid > $now) ? $paid : $now;
        $until = Subs::addMonths($start, (int) $o['months']);
        $store->setOrderPeriod($oid, $start, $until);
        $store->setPaidUntilEmail($user['email'], $until);
        $store->addEvent((int) $user['id'], 'paid', null, sprintf('%d мес, заказ #%d', $o['months'], $oid), 'app');
        Log::warning("ORDER #{$oid} {$user['name']} до {$until}");
    }

    /** Чек не сошёлся со счётом: срок заказа снимается; не осталось оплаченного срока - ключи человека отключаются. */
    public function reject(int $oid, string $by, ?string $reason): array
    {
        $o = $this->store->getOrder($oid);
        if (! $o) {
            throw ApiError::notFound('нет такого заказа');
        }
        if (! in_array($o['status'], ['receipt_uploaded', 'verified'], true)) {
            throw ApiError::conflict('отклонить можно только заказ с загруженным чеком');
        }
        if ($o['pay_kind'] === 'tbank') {
            throw ApiError::conflict('деньги возвращают в кабинете Т-Банка: после возврата подписка снимется сама');
        }
        return $this->takeBack($o, $by, trim((string) $reason) ?: 'чек не совпал со счётом', \App\Support\Time::now());
    }

    /** Снять срок заказа; не осталось оплаченного - отключить ключи. */
    private function takeBack(array $o, string $by, string $reason, CarbonImmutable $now): array
    {
        $oid = (int) $o['id'];
        $bank = $o['pay_kind'] === 'tbank';
        $subject = $bank ? 'vampn: деньги возвращены' : 'vampn: оплата не подтверждена';
        $why = $bank ? "Деньги за заказ #{$oid} возвращены." : "Оплата по заказу #{$oid} не подтвердилась: {$reason}.";
        $this->store->setOrderChecked($oid, 'rejected', $by, $now, $reason);
        $user = $this->store->getUserById((int) $o['user_id']);
        if ($user && ! $o['period_until']) {   // чек ещё не включал доступ: снимать нечего, прежний срок остаётся
            $this->mailer->sendText($user['email'], $subject, "{$why}\n\nОформить подписку снова можно в приложении vampn.\n");
        } elseif ($user) {
            $paid = $user['paid_until'];
            if ($paid && $o['period_until'] && $paid > $o['period_until'] && $o['period_from']) {
                $newUntil = $paid->subSeconds($o['period_until']->getTimestamp() - $o['period_from']->getTimestamp());   // потом продлевали
            } else {
                $newUntil = ($o['period_from'] && $o['period_from'] > $now) ? $o['period_from'] : null;
            }
            $this->store->setPaidUntilEmail($user['email'], $newUntil);
            $off = [];
            foreach (KeyPool::pool($this->store->keysByEmail($user['email'])) as $k) {
                if ($k['active'] && ! in_array(Subs::accountState($k, $now), Subs::WORKING_STATES, true)) {
                    $this->subs->suspend($k['name'], (int) $k['id'], 'payment_rejected', $now);
                    $off[] = $k['name'];
                }
            }
            if ($off) {
                $this->mailer->sendText($user['email'], $subject, sprintf("%s\n\n%s «%s». Оформить подписку снова можно в приложении vampn.\n",
                    $why, count($off) === 1 ? 'Отключён ключ' : 'Отключены ключи', implode('», «', $off)));
            }
        }
        Log::warning("ORDER #{$oid} rejected by {$by}: {$reason}");
        return $this->store->getOrder($oid);
    }
}
