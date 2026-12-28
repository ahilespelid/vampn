<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Settings;
use App\Support\Subs;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Log;

/** Включение и отключение ключа за оплату и ежедневный обход сроков (tick из subscriptions.py). */
class Subscriptions
{
    public function __construct(private Store $store, private Vampn $vampn, private Mailer $mailer) {}

    /** Отключить ключ за неоплату, оставив вход в приложение (vampn del сразу; не вышло - отключит синхронизация). */
    public function suspend(string $name, int $userId, string $reason, CarbonImmutable $now): void
    {
        try {
            $this->vampn->runOk('del', $name, timeout: 180);
        } catch (ApiError $e) {
            Log::warning("vampn del {$name} не прошёл ({$e->getMessage()}): ключ отключит синхронизация");
        }
        $this->store->revokeUser($name, $reason, $now);
        $this->store->addEvent($userId, 'revoked', null, $reason, 'app');
    }

    /**
     * Включить ключ после оплаты: vampn add, иначе - пометка в базе для синхронизации.
     * $cell - в какую ячейку завести; без неё - в выбранную в настройках, а если не выбрана, vampn add берёт самую свободную.
     */
    public function activate(array $user, CarbonImmutable $now, ?int $cell = null): string
    {
        if (empty($user['active']) && ($user['revoked_reason'] ?? null) === KeyPool::BLOCKED) {
            return 'человек заблокирован: ключ заработает, когда его разблокируют';
        }
        $note = '';
        if (empty($user['active'])) {
            $cell ??= Settings::int('new_key_cell') ?: null;
            try {
                $note = trim($this->vampn->runOk('add', $user['name'].' '.$user['email'].($cell ? ' '.$cell : ''), timeout: 180));
            } catch (ApiError $e) {
                Log::warning("vampn add {$user['name']} не прошёл ({$e->getMessage()}): ключ добавит синхронизация");
            }
            $this->store->restoreUser($user['name'], $user['email']);
            $this->store->addEvent((int) $user['id'], 'restored', null, $user['email'], 'app');
        }
        return $note !== '' ? $note : 'ключ появится в приложении в течение минуты';
    }

    /**
     * Открыть доступ человеку: бесплатно ($months = null) или на срок, от конца оплаченного или с этого момента.
     * Ключи, которые ждали оплаты или отключены за неоплату, включаются; отозванные остаются отозванными.
     */
    public function open(string $email, ?int $months, CarbonImmutable $now): string
    {
        $keys = KeyPool::pool($this->store->keysByEmail($email));
        if (! $keys) {
            throw ApiError::notFound('нет такого человека');
        }
        $first = (int) end($keys)['id'];
        if ($months === null) {
            $this->store->setExemptEmail($email, true);
            $this->store->addEvent($first, 'exempt_changed', 'false', 'true', 'app');
        } else {
            $paid = null;
            foreach ($keys as $k) {
                $paid = $k['paid_until'] && ($paid === null || $k['paid_until'] > $paid) ? $k['paid_until'] : $paid;
            }
            $until = Subs::addMonths($paid && $paid > $now ? $paid : $now, $months);
            $this->store->setPaidUntilEmail($email, $until);
            $this->store->addEvent($first, 'subscription_changed', null, 'до '.$until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y H:i'), 'app');
        }
        $note = '';
        foreach ($keys as $k) {
            if (! $k['active'] && in_array($k['revoked_reason'], KeyPool::PAY_REASONS, true)) {
                $note = $this->activate($this->store->getUserById((int) $k['id']), $now);
            }
        }
        return $note;
    }

    /**
     * Зарегистрировался сам: первый ключ включается сразу, бесплатно и без срока (настройка free_key).
     * Только тем, кто ещё ни разу не платил и ждёт оплаты; чек на проверке ведёт обычным путём.
     */
    public function welcome(string $email, CarbonImmutable $now): bool
    {
        if (Settings::get('free_key') !== '1') {
            return false;
        }
        $keys = KeyPool::pool($this->store->keysByEmail($email));
        foreach ($keys as $k) {
            if ($k['active'] || $k['revoked_reason'] !== 'awaiting_payment') {
                return false;
            }
        }
        if (! $keys || $this->store->listOrders(array_column($keys, 'id'), 'receipt_uploaded', 1)) {
            return false;
        }
        $first = end($keys);
        if (! $this->store->claimFree((int) $first['id'])) {
            return false;
        }
        $this->store->addEvent((int) $first['id'], 'subscription_changed', null, 'бесплатный ключ', 'app');
        $this->activate($first, $now);   // $first прочитан до включения: vampn add ещё не было
        Log::warning("FREE KEY {$first['name']}");
        return true;
    }

    private static function byEmail(array $rows): array
    {
        $g = [];
        foreach ($rows as $u) {
            $g[$u['email']][] = $u;
        }
        return $g;
    }

    /** Письма за REMIND_DAYS дней до конца срока и отключение ключей с истёкшим сроком; одно письмо на почту. */
    public function tick(CarbonImmutable $now, int $maxRevokes = 20): array
    {
        $reminded = 0;
        foreach (self::byEmail($this->store->subscriptionsToRemind($now, $now->addDays(Subs::REMIND_DAYS))) as $email => $rows) {
            $min = min(array_map(fn ($u) => $u['paid_until'], $rows));
            $this->mailer->sendText($email, 'vampn: подписка скоро закончится', Subs::remindText(array_column($rows, 'name'), $min));
            foreach ($rows as $u) {
                $this->store->markReminded((int) $u['id'], $now);
            }
            $reminded++;
        }
        $revoked = 0;
        foreach (self::byEmail(array_slice($this->store->subscriptionsExpired($now), 0, $maxRevokes)) as $email => $rows) {
            foreach ($rows as $u) {
                $this->suspend($u['name'], (int) $u['id'], 'subscription_expired', $now);
                $revoked++;
            }
            $this->mailer->sendText($email, 'vampn: подписка закончилась', Subs::expiredText(array_column($rows, 'name')));
        }
        return [$reminded, $revoked];
    }
}
