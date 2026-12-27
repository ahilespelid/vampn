<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Subs;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Log;

/** Проверка чеков суперадмином: подтвердить или отклонить (из приложения и из веб-админки). */
class Orders
{
    public function __construct(private Store $store, private Subscriptions $subs, private Mailer $mailer) {}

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

    /** Заказ оплачен: срок получают все ключи человека, отключённые за неоплату включаются. */
    public function grant(array $o, CarbonImmutable $now): string
    {
        $store = $this->store;
        $oid = (int) $o['id'];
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
        $store->setOrderPeriod($oid, $start, $until);
        $store->setPaidUntilEmail($user['email'], $until);
        $store->addEvent((int) $user['id'], 'paid', null, sprintf('%d мес, заказ #%d', $o['months'], $oid), 'app');
        $note = $this->subs->activate($store->getUserById((int) $user['id']), $now);
        foreach ($keys as $k) {   // остальные ключи человека, отключённые за неоплату, включаются тоже
            if ((int) $k['id'] !== (int) $user['id'] && ! $k['active']) {
                $this->subs->activate($store->getUserById((int) $k['id']), $now);
            }
        }
        Log::warning("ORDER #{$oid} {$user['name']} до {$until}");
        return $note;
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
        $now = \App\Support\Time::now();
        $reason = trim((string) $reason) ?: 'чек не совпал со счётом';
        $this->store->setOrderChecked($oid, 'rejected', $by, $now, $reason);
        $user = $this->store->getUserById((int) $o['user_id']);
        if ($user && ! $o['period_until']) {   // чек ещё не включал доступ: снимать нечего, прежний срок остаётся
            $this->mailer->sendText($user['email'], 'vampn: оплата не подтверждена', sprintf(
                "Оплата по заказу #%d не подтвердилась: %s.\n\nОформить подписку снова можно в приложении vampn.\n", $oid, $reason));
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
                $this->mailer->sendText($user['email'], 'vampn: оплата не подтверждена', sprintf(
                    "Оплата по заказу #%d не подтвердилась: %s.\n\n%s «%s» отключён. Оформить подписку снова можно в приложении vampn.\n",
                    $oid, $reason, count($off) === 1 ? 'Ключ' : 'Ключи', implode('», «', $off)));
            }
        }
        Log::warning("ORDER #{$oid} rejected by {$by}: {$reason}");
        return $this->store->getOrder($oid);
    }
}
