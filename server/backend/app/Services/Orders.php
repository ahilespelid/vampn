<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Subs;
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
        if ($o['status'] !== 'receipt_uploaded') {
            throw ApiError::conflict('подтвердить можно только заказ с загруженным чеком');
        }
        $this->store->setOrderChecked($oid, 'verified', $by, \App\Support\Time::now());
        Log::warning("ORDER #{$oid} verified by {$by}");
        return $this->store->getOrder($oid);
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
        if ($user) {
            $paid = $user['paid_until'];
            if ($paid && $o['period_until'] && $paid > $o['period_until'] && $o['period_from']) {
                $newUntil = $paid->subSeconds($o['period_until']->getTimestamp() - $o['period_from']->getTimestamp());   // потом продлевали
            } else {
                $newUntil = ($o['period_from'] && $o['period_from'] > $now) ? $o['period_from'] : null;
            }
            $this->store->setPaidUntilEmail($user['email'], $newUntil);
            $off = [];
            foreach (KeyPool::pool($this->store->keysByEmail($user['email'])) as $k) {
                if ($k['active'] && ! in_array(Subs::accountState($k, $now), Subs::ALLOWED_STATES, true)) {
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
