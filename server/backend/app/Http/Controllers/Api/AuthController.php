<?php

namespace App\Http\Controllers\Api;

use App\Services\AuthService;
use App\Services\Core;
use App\Support\ApiError;
use App\Support\Subs;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/** Вход, покупка подписки с экрана входа, «кто я», устройства. */
class AuthController extends Base
{
    private const DEVICE = [
        'device' => 'nullable|array',
        'device.platform' => 'nullable|in:android,ios',
        'device.name' => 'nullable|string|max:128',
        'device.push_token' => 'nullable|string|max:512',
    ];

    public function __construct(Core $core, private AuthService $auth)
    {
        parent::__construct($core);
    }

    public function health()
    {
        return ['ok' => true];
    }

    public function request(Request $r)
    {
        $b = $this->body($r, ['email' => 'required|string|max:255']);
        $this->auth->requestCode($b['email'], $this->clientIp($r));
        return ['ok' => true];   // одинаково для любой почты
    }

    private function device(array $b): ?array
    {
        $d = $b['device'] ?? null;
        return $d ? ['platform' => $d['platform'] ?? 'android', 'name' => $d['name'] ?? null, 'push_token' => $d['push_token'] ?? null] : null;
    }

    public function verify(Request $r)
    {
        $b = $this->body($r, ['email' => 'required|string|max:255', 'code' => 'required|string|max:8'] + self::DEVICE);
        [$token, $expires, $accounts] = $this->auth->verifyCode($b['email'], $b['code'], $this->clientIp($r), $this->device($b));
        return $this->core->loginView($b['email'], $token, $expires, $accounts);
    }

    public function plans()
    {
        return ['plans' => Subs::plansView(), 'currency' => 'RUB', 'methods' => $this->core->store->activePaymentKinds()];
    }

    public function buyRequest(Request $r)
    {
        $b = $this->body($r, ['email' => 'required|string|max:255']);
        $this->auth->requestCode($b['email'], $this->clientIp($r), allowUnknown: true);
        return ['ok' => true];
    }

    /** Код подтверждён: вход, а для новой почты - учётка с красивым именем, которая ждёт оплаты (ключа пока нет). */
    public function buyVerify(Request $r)
    {
        $b = $this->body($r, ['email' => 'required|string|max:255', 'code' => 'required|string|max:8'] + self::DEVICE);
        $store = $this->core->store;
        $create = function (string $email) use ($store) {
            $name = Subs::prettyName(fn ($n) => $store->nameTaken($n));
            $uid = $store->createPendingUser($name, $email, $this->core->now());
            $store->addEvent($uid, 'created', null, $email, 'app');
            Log::warning("BUY new account {$name}");
            return $store->loginAccountsByEmail($email);
        };
        [$token, $expires, $accounts] = $this->auth->verifyCode($b['email'], $b['code'], $this->clientIp($r), $this->device($b), $create);
        return $this->core->loginView($b['email'], $token, $expires, $accounts);
    }

    public function logout(Request $r)
    {
        $this->auth->logout($this->p($r)->token);
        return ['ok' => true];
    }

    public function me(Request $r)
    {
        $p = $this->p($r);
        return $this->core->userView($p->email, $p->accounts);
    }

    public function devices(Request $r)
    {
        $b = $this->body($r, ['platform' => 'nullable|in:android,ios', 'name' => 'nullable|string|max:128', 'push_token' => 'nullable|string|max:512']);
        if (empty($b['push_token'])) {
            throw ApiError::badRequest('нужен push_token');
        }
        $p = $this->p($r);
        return ['id' => $this->core->store->upsertDevice($p->userId, $b['platform'] ?? 'android', $b['name'], $b['push_token'], $this->core->now())];
    }
}
