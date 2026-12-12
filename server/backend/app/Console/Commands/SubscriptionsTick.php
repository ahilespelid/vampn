<?php

namespace App\Console\Commands;

use App\Services\Subscriptions;
use App\Support\Time;
use Illuminate\Console\Command;

/** Письма за 3 дня до конца подписки и отключение ключей с истёкшим сроком (раньше: python3 -m vampn_api.subscriptions). */
class SubscriptionsTick extends Command
{
    protected $signature = 'vampn:subscriptions';

    protected $description = 'подписки: напомнить о конце срока и отключить ключи с истёкшим сроком';

    public function handle(Subscriptions $subs): int
    {
        [$reminded, $revoked] = $subs->tick(Time::now());
        $this->info("подписки: напомнили {$reminded}, отключили {$revoked}");
        return self::SUCCESS;
    }
}
