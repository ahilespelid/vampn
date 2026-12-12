<?php

use Illuminate\Support\Facades\Route;

Route::get('/', fn () => redirect('/admin'));

// чек к заказу для веб-админки (только вошедшему суперадмину)
Route::middleware(['web', \Filament\Http\Middleware\Authenticate::class.':admin'])->get('/admin/receipt/{oid}', function (int $oid) {
    $o = \Illuminate\Support\Facades\DB::table('orders')->where('id', $oid)->first();
    $path = $o ? \App\Support\Subs::receiptPath((string) config('vampn.receipts_dir'), $o->receipt_file) : null;
    abort_unless($path, 404);
    return response()->file($path, ['Content-Type' => $o->receipt_mime ?: 'application/octet-stream', 'Cache-Control' => 'no-store']);
})->whereNumber('oid')->name('admin.receipt');

// ночная сцена веб-админки: события для анимаций (только вошедшему суперадмину)
Route::middleware(['web', \Filament\Http\Middleware\Authenticate::class.':admin'])->get('/admin/pulse', \App\Http\Controllers\AdminPulseController::class)
    ->name('admin.pulse');
