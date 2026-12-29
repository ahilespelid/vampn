<?php

namespace App\Http\Controllers\Api;

use App\Services\AuthService;
use App\Services\Core;
use App\Support\ApiError;
use App\Support\Security;
use App\Support\Settings;
use App\Support\Subs;
use App\Support\Time;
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
        'trial' => 'nullable|string|max:8',   // ask - кабинет на сайте: бесплатные дни пока не начинать
    ];

    private const PASSWORD = 'string|max:'.Security::PASSWORD_MAX;

    /** Код из письма; password - новый пароль этой почты (прежние версии приложений его не присылают). */
    private const CODE = ['email' => 'required|string|max:255', 'code' => 'required|string|max:8', 'password' => 'nullable|'.self::PASSWORD];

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
        return ['ok' => true, 'resend_in' => $this->auth->requestCode($b['email'], $this->clientIp($r))];   // одинаково для любой почты
    }

    private function device(array $b): ?array
    {
        $d = $b['device'] ?? null;
        return $d ? ['platform' => $d['platform'] ?? 'android', 'name' => $d['name'] ?? null, 'push_token' => $d['push_token'] ?? null] : null;
    }

    public function verify(Request $r)
    {
        $b = $this->body($r, self::CODE + self::DEVICE);
        [$token, $expires, $accounts] = $this->auth->verifyCode($b['email'], $b['code'], $this->clientIp($r), $this->device($b), password: $b['password']);
        return $this->core->loginView($b['email'], $token, $expires, $accounts, $b['trial'] === 'ask');
    }

    /** Почта и пароль. Суперадмину вместо входа приходит code_required: тот же запрос нужно повторить с кодом из письма. */
    public function login(Request $r)
    {
        $b = $this->body($r, ['email' => 'required|string|max:255', 'password' => self::PASSWORD.'|required', 'code' => 'nullable|string|max:8'] + self::DEVICE);
        $in = $this->auth->login($b['email'], $b['password'], $this->clientIp($r), $this->device($b), $b['code']);
        if (is_int($in)) {
            return ['code_required' => true, 'resend_in' => $in];
        }
        return $this->core->loginView($b['email'], $in[0], $in[1], $in[2], $b['trial'] === 'ask');
    }

    public function plans()
    {
        return ['plans' => Subs::plansView(), 'currency' => 'RUB', 'methods' => app(\App\Services\Tbank::class)->ready() ? ['tbank'] : []];
    }

    /** Может ли новый человек завести учётку сам (настройка в админке). */
    private function signupOpen(): bool
    {
        return Settings::get('self_signup') === '1';
    }

    public function buyRequest(Request $r)
    {
        $b = $this->body($r, ['email' => 'required|string|max:255']);
        return ['ok' => true, 'resend_in' => $this->auth->requestCode($b['email'], $this->clientIp($r), allowUnknown: $this->signupOpen())];   // регистрация закрыта: ответ тот же, письмо - только своим
    }

    /** Код подтверждён: вход, а для новой почты - учётка с красивым именем, которая ждёт оплаты (ключа пока нет), и приветственное письмо. */
    public function buyVerify(Request $r)
    {
        $b = $this->body($r, self::CODE + self::DEVICE);
        $store = $this->core->store;
        $create = function (string $email) use ($store) {
            $name = Subs::prettyName(fn ($n) => $store->nameTaken($n));
            $uid = $store->createPendingUser($name, $email, $this->core->now());
            $store->addEvent($uid, 'created', null, $email, 'app');
            Log::warning("BUY new account {$name}");
            // приветственное письмо уходит после ответа: регистрация его не ждёт; учётка уже есть, поэтому и при ошибке дальше
            \Illuminate\Support\defer(fn () => $this->core->mailer->sendWelcome($email, opened: false), always: true);
            return $store->loginAccountsByEmail($email);
        };
        [$token, $expires, $accounts] = $this->auth->verifyCode($b['email'], $b['code'], $this->clientIp($r), $this->device($b),
            $this->signupOpen() ? $create : null, password: $b['password']);
        return $this->core->loginView($b['email'], $token, $expires, $accounts, $b['trial'] === 'ask');
    }

    public function logout(Request $r)
    {
        $this->auth->logout($this->p($r)->token);
        return ['ok' => true];
    }

    public function me(Request $r)
    {
        $p = $this->p($r);
        // вошёл раньше и так и не оплатил; бесплатные дни начинаются в приложении, а не в кабинете на сайте (trial=ask)
        $accounts = $r->query('trial') !== 'ask' && $this->core->subs->startTrial($p->email, $this->core->now()) ? $this->core->store->loginAccountsByEmail($p->email) : $p->accounts;
        return $this->core->userView($p->email, $accounts) + ['expires_at' => Time::iso($p->expiresAt)];
    }

    /** «N дней бесплатно»: человек включает их сам. */
    public function startTrial(Request $r)
    {
        $p = $this->p($r);
        if (! $this->core->subs->startTrial($p->email, $this->core->now())) {
            throw ApiError::conflict('бесплатные дни уже были или сейчас не выдаются');
        }
        return ['user' => $this->core->userView($p->email, $this->core->store->loginAccountsByEmail($p->email))];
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
