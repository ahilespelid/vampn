<?php

use Illuminate\Support\Facades\Route;

// кабинет для всех: вход по коду на почту, ключи (через API /v1, как в приложениях); админка - /admin, только суперадмин
Route::get('/', fn () => response()->view('cabinet')->header('Cache-Control', 'no-store'))->name('cabinet');
// ссылка на ключ от друга: с vampn на Android открывается приложение (App Links), без него - кабинет и сразу «принять»
Route::get('/share/{code}', fn () => response()->view('cabinet')->header('Cache-Control', 'no-store'))
    ->where('code', '[A-Za-z0-9_-]{16,64}')->name('share');
// App Links: ссылки /share/... открывает приложение com.vampn с этой подписью (сертификат APK, SHA-256)
Route::get('/.well-known/assetlinks.json', fn () => response()->json([[
    'relation' => ['delegate_permission/common.handle_all_urls'],
    'target' => ['namespace' => 'android_app', 'package_name' => 'com.vampn',
        'sha256_cert_fingerprints' => array_values(array_filter(array_map('trim', explode(',', (string) config('vampn.android_cert_sha256')))))],
]]));

// чек к заказу для веб-админки (только вошедшему суперадмину)
Route::middleware(['web', \Filament\Http\Middleware\Authenticate::class.':admin'])->get('/admin/receipt/{oid}', function (int $oid) {
    $o = \Illuminate\Support\Facades\DB::table('orders')->where('id', $oid)->first();
    $path = $o ? \App\Support\Subs::receiptPath((string) config('vampn.receipts_dir'), $o->receipt_file) : null;
    abort_unless($path, 404);
    return response(\App\Support\Subs::readReceipt($path), 200, ['Content-Type' => $o->receipt_mime ?: 'application/octet-stream', 'Cache-Control' => 'no-store']);
})->whereNumber('oid')->name('admin.receipt');

// ночная сцена веб-админки: события для анимаций (только вошедшему суперадмину)
Route::middleware(['web', \Filament\Http\Middleware\Authenticate::class.':admin'])->get('/admin/pulse', \App\Http\Controllers\AdminPulseController::class)
    ->name('admin.pulse');
