<?php

use App\Http\Controllers\Api\AdminController as A;
use App\Http\Controllers\Api\AuthController as Au;
use App\Http\Controllers\Api\CodesController;
use App\Http\Controllers\Api\ControlController as C;
use App\Http\Controllers\Api\JobsController as J;
use App\Http\Controllers\Api\KeysController as K;
use App\Http\Controllers\Api\NotificationsController as N;
use App\Http\Controllers\Api\OrdersController as O;
use App\Http\Controllers\Api\OwnCellController as Own;
use App\Http\Controllers\Api\StatsController as S;
use App\Http\Controllers\Api\TestsController as T;
use Illuminate\Support\Facades\Route;

// API приложения vampn: те же адреса и ответы, что у прежнего API (server/api), плюс голоса, журнал заданий и тест VPN.

Route::get('/health', [Au::class, 'health']);

Route::prefix('v1')->group(function () {
    // вход и покупка подписки с экрана входа
    Route::post('auth/request', [Au::class, 'request']);
    Route::post('auth/verify', [Au::class, 'verify']);
    Route::post('auth/login', [Au::class, 'login']);
    Route::get('plans', [Au::class, 'plans']);
    Route::post('buy/request', [Au::class, 'buyRequest']);
    Route::post('buy/verify', [Au::class, 'buyVerify']);
    // автообновление приложений: последняя версия и сам файл (сервер берёт его с GitHub и сверяет SHA-256)
    Route::get('app/latest', [\App\Http\Controllers\Api\AppReleaseController::class, 'latest']);
    Route::get('app/download/{tag}/{file}', [\App\Http\Controllers\Api\AppReleaseController::class, 'download'])
        ->where(['tag' => '(mobile|desktop)-v[0-9.]+', 'file' => '[A-Za-z0-9._-]+']);
    // эпиграф заставки: его видно и до входа (как на странице входа сайта)
    Route::get('epigraph', [\App\Http\Controllers\Api\EpigraphController::class, 'show']);

    Route::middleware('vampn.auth')->group(function () {
        Route::post('auth/logout', [Au::class, 'logout']);
        Route::get('me', [Au::class, 'me']);
        Route::post('devices', [Au::class, 'devices']);

        Route::post('orders', [O::class, 'create']);
        Route::get('orders', [O::class, 'mine']);
        Route::post('orders/{oid}/receipt', [O::class, 'receipt'])->whereNumber('oid');
        Route::post('codes/redeem', [CodesController::class, 'redeem']);   // код доступа вместо оплаты

        Route::get('status', [C::class, 'status']);
        Route::get('server', [C::class, 'server']);
        Route::post('control/rotate', [C::class, 'rotate']);
        Route::post('control/use', [C::class, 'use']);
        Route::post('control/reboot', [C::class, 'reboot']);
        Route::post('control/emergency', [C::class, 'emergency']);
        Route::get('stats', [C::class, 'stats']);
        Route::get('votes', [C::class, 'votesMine']);
        Route::post('votes', [C::class, 'votePress']);

        Route::get('stats/keys', [S::class, 'keys']);
        Route::get('stats/keys/{name}', [S::class, 'key']);

        Route::get('keys', [K::class, 'index']);
        Route::get('keys/mine', [K::class, 'mine']);
        Route::post('keys/new', [K::class, 'create']);
        Route::post('keys/{name}/link', [K::class, 'link']);
        Route::post('keys/{name}/resend', [K::class, 'resend']);
        Route::post('keys/{name}/reissue', [K::class, 'reissue']);
        Route::post('keys/{name}/share', [K::class, 'share']);
        Route::post('keys/{name}/recall', [K::class, 'recall']);
        Route::post('keys/{name}/delete', [K::class, 'destroy']);
        Route::post('keys/{name}/revoke', [K::class, 'revoke']);
        Route::post('keys/{name}/restore', [K::class, 'restore']);
        Route::post('keys/prefs', [K::class, 'prefs']);
        Route::get('shares', [K::class, 'incoming']);
        Route::post('shares/redeem', [K::class, 'redeem']);
        Route::post('shares/{sid}/accept', [K::class, 'accept'])->whereNumber('sid');
        Route::post('shares/{sid}/decline', [K::class, 'decline'])->whereNumber('sid');
        Route::post('shares/{sid}/return', [K::class, 'giveBack'])->whereNumber('sid');

        // своя ячейка человека: заявка с принятым условием, ход разбора, свои ключи (до 30), убрать
        Route::get('owncells', [Own::class, 'index']);
        Route::post('owncells', [Own::class, 'store']);
        Route::post('owncells/{n}/keys', [Own::class, 'key'])->whereNumber('n');
        Route::post('owncells/{n}/delete', [Own::class, 'destroy'])->whereNumber('n');
        Route::post('shares/{sid}/conf', [K::class, 'conf'])->whereNumber('sid');

        Route::get('notifications', [N::class, 'index']);
        Route::get('notifications/stream', [N::class, 'stream']);
        Route::post('notifications/{nid}/delivered', [N::class, 'delivered'])->whereNumber('nid');
        Route::post('notifications/{nid}/read', [N::class, 'read'])->whereNumber('nid');

        Route::get('tests/services', [T::class, 'services']);
        Route::get('tests', [T::class, 'mine']);
        Route::post('tests', [T::class, 'store']);
    });

    Route::middleware('vampn.auth:admin')->prefix('admin')->group(function () {
        Route::post('keys/resendall', [A::class, 'resendAll']);
        Route::get('mail-status', [A::class, 'mailStatus']);
        Route::get('cells', [A::class, 'cells']);
        Route::get('owncells', [Own::class, 'adminIndex']);
        Route::post('keys/{name}/pin', [Own::class, 'pin']);
        Route::get('hosting/accounts', [A::class, 'accounts']);
        Route::post('hosting/accounts', [A::class, 'accountAdd']);
        Route::post('hosting/accounts/{name}/default', [A::class, 'accountDefault']);
        Route::delete('hosting/accounts/{name}', [A::class, 'accountDel']);
        Route::get('emergency', [A::class, 'emergency']);
        Route::post('emergency', [A::class, 'emergencyAdd']);
        Route::post('emergency/test', [A::class, 'emergencyTest']);
        Route::delete('emergency', [A::class, 'emergencyDel']);
        Route::post('spawn', [A::class, 'spawn']);
        Route::get('spawn', [A::class, 'spawnStatus']);
        Route::get('cells/users', [A::class, 'cellsUsers']);
        Route::post('cells/move', [A::class, 'move']);
        Route::post('cells/rescue', [A::class, 'rescue']);
        Route::post('cells/adopt', [A::class, 'adopt']);
        Route::post('cells/{n}/delete', [A::class, 'cellDel'])->whereNumber('n');
        Route::post('cells/{n}/name', [A::class, 'cellRename'])->whereNumber('n');
        Route::post('cells/{n}/test', [A::class, 'cellTest'])->whereNumber('n');
        Route::post('cells/{n}/swap', [A::class, 'cellSwap'])->whereNumber('n');
        Route::post('cells/{n}/swap/abort', [A::class, 'cellSwapAbort'])->whereNumber('n');
        Route::post('cells/{n}/resume', [A::class, 'cellResume'])->whereNumber('n');
        Route::get('cells/{n}/status', [A::class, 'cellStatus'])->whereNumber('n');
        Route::post('cells/{n}/rotate', [A::class, 'cellRotate'])->whereNumber('n');
        Route::post('cells/{n}/reboot', [A::class, 'cellReboot'])->whereNumber('n');
        Route::post('cells/{n}/users', [A::class, 'cellUsers'])->whereNumber('n');
        Route::post('cells/{n}/mirror', [A::class, 'cellMirror'])->whereNumber('n');
        Route::post('cells/{n}/sync', [A::class, 'cellSync'])->whereNumber('n');
        Route::post('cells/{n}/resendall', [A::class, 'cellResendAll'])->whereNumber('n');
        Route::post('cells/{n}/mailkey', [A::class, 'cellMailkey'])->whereNumber('n');
        Route::get('bots', [A::class, 'bots']);
        Route::post('bots', [A::class, 'botsSet']);
        Route::post('mail/test', [A::class, 'mailTest']);
        Route::post('mail/alert', [A::class, 'mailAlert']);
        Route::post('deploy', [A::class, 'deploy']);
        Route::get('snapshot', [A::class, 'snapshot']);

        Route::get('users', [A::class, 'users']);
        Route::post('users', [A::class, 'userCreate']);
        Route::get('users/suggest-name', [A::class, 'suggestName']);
        Route::patch('users/{name}', [A::class, 'userPatch']);
        Route::get('users/{name}/key', [A::class, 'userKey']);
        Route::post('users/{name}/resend', [A::class, 'userResend']);
        Route::post('users/{name}/reissue', [A::class, 'userReissue']);
        Route::post('users/{name}/delete', [A::class, 'userDelete']);
        Route::get('events', [A::class, 'events']);

        Route::get('orders', [O::class, 'adminList']);
        Route::get('orders/{oid}/receipt', [O::class, 'adminReceipt'])->whereNumber('oid');
        Route::post('orders/{oid}/verify', [O::class, 'adminVerify'])->whereNumber('oid');
        Route::post('orders/{oid}/reject', [O::class, 'adminReject'])->whereNumber('oid');
        Route::get('payment-methods', [O::class, 'methods']);
        Route::post('payment-methods', [O::class, 'methodCreate']);
        Route::patch('payment-methods/{mid}', [O::class, 'methodPatch'])->whereNumber('mid');

        Route::get('votes', [C::class, 'votesAdmin']);
        Route::post('votes/{id}/approve', [C::class, 'voteApprove'])->whereNumber('id');
        Route::post('votes/{id}/reject', [C::class, 'voteReject'])->whereNumber('id');
        Route::get('jobs', [J::class, 'index']);
        Route::get('jobs/{id}', [J::class, 'show'])->whereNumber('id');
        Route::get('tests', [T::class, 'admin']);
    });
});
