<?php

// Команды vampn: php artisan vampn:subscriptions (её запускает таймер на хосте, как раньше vampnsubs.timer).

use App\Support\Subs;
use Illuminate\Support\Facades\Artisan;

// Один раз после выкладки: зашифровать чеки, которые легли на диск раньше.
Artisan::command('vampn:seal-receipts', function () {
    $this->info('Зашифровано чеков: '.Subs::sealReceipts((string) config('vampn.receipts_dir')));
})->purpose('Зашифровать чеки об оплате, сохранённые открытыми');
