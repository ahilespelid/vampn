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
    public function __construct(private Store $store, private Vampn $vampn, private Mailer $mailer, private KeyDevices $devices) {}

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
        foreach (KeyPool::toTurnOn($keys) as $k) {
            $note = $this->activate($this->store->getUserById((int) $k['id']), $now);
        }
        return $note;
    }

    /**
     * Ключ, на который человек может включить бесплатные дни (настройка free_key), или null. Дни даются один раз и только тому,
     * кто ещё ни разу не платил и ждёт оплаты; чек на проверке ведёт обычным путём. На устройстве, где они уже были, - тоже нет.
     */
    public function trialKey(string $email): ?array
    {
        $all = $this->store->keysByEmail($email);
        $keys = KeyPool::pool($all);
        foreach ($all as $k) {   // и удалённые: второй раз дни не выдаются
            if (! empty($k['free']) || ! empty($k['trial_until'])) {
                return null;
            }
        }
        foreach ($keys as $k) {
            if ($k['active'] || $k['revoked_reason'] !== 'awaiting_payment') {
                return null;
            }
        }
        if (! $keys || Settings::get('free_key') !== '1' || $this->devices->trialSpent($email) || $this->store->listOrders(array_column($keys, 'id'), 'receipt_uploaded', 1)) {
            return null;
        }
        return end($keys);
    }

    /** Включить бесплатные дни: одному ключу, на TRIAL_DAYS с этого момента. false - человеку они не положены. */
    public function startTrial(string $email, CarbonImmutable $now): bool
    {
        $first = $this->trialKey($email);
        $until = $now->addDays(Subs::TRIAL_DAYS);
        if (! $first || ! $this->store->claimFree((int) $first['id'], $until)) {
            return false;
        }
        if (KeyDevices::from()) {   // ключ сразу принадлежит устройству, на котором человек зарегистрировался
            $this->devices->take($first);
            $this->devices->spendTrial(KeyDevices::from(), $email);
        }
        $this->store->addEvent((int) $first['id'], 'subscription_changed', null, 'бесплатно до '.$until->setTimezone(config('vampn.admin_tz'))->format('d.m.Y H:i'), 'app');
        $this->activate($first, $now);   // $first прочитан до включения: vampn add ещё не было
        Log::warning("TRIAL {$first['name']} until {$until}");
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

    /** Письма за REMIND_DAYS дней до конца срока (подписки и бесплатных дней) и отключение ключей с истёкшим сроком; одно письмо на почту. */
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
        foreach ($this->store->trialsEnding($now, $now->addDays(Subs::REMIND_DAYS), $now, true) as $u) {
            $this->mailer->sendText($u['email'], 'vampn: бесплатные дни заканчиваются', Subs::trialRemindText($u['trial_until']));
            $this->store->markReminded((int) $u['id'], $now);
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
        foreach (array_slice($this->store->trialsEnding($now->subYears(10), $now, $now, false), 0, max(0, $maxRevokes - $revoked)) as $u) {
            $this->suspend($u['name'], (int) $u['id'], 'subscription_expired', $now);
            $this->mailer->sendText($u['email'], 'vampn: бесплатные дни закончились', Subs::trialEndedText());
            $revoked++;
        }
        return [$reminded, $revoked];
    }
}
