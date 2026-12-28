<?php

namespace App\Filament\Auth;

use App\Models\User;
use App\Services\AuthService;
use App\Services\Store;
use App\Support\ApiError;
use App\Support\Security;
use Filament\Actions\Action;
use Filament\Auth\Http\Responses\Contracts\LoginResponse;
use Filament\Facades\Filament;
use Filament\Forms\Components\TextInput;
use Filament\Notifications\Notification;
use Filament\Schemas\Schema;
use Illuminate\Contracts\Support\Htmlable;
use Illuminate\Validation\ValidationException;

/**
 * Вход в веб-админку по коду на почту - как в приложении (те же коды, лимиты и блокировки), но только для суперадмина.
 * Шаг 1: почта -> код уходит, если это почта суперадмина (ответ одинаковый для любой почты). Шаг 2: код -> вход.
 */
class CodeLogin extends \Filament\Auth\Pages\Login
{
    public bool $codeSent = false;

    public function form(Schema $schema): Schema
    {
        return $schema->components([
            TextInput::make('email')->label('Почта')->email()->required()->autocomplete('email')->autofocus()
                ->disabled(fn () => $this->codeSent)->dehydrated(),
            // не numeric(): он делает из кода число, и код с нулём впереди («0496») терял ноль и не подходил
            TextInput::make('code')->label('Код из письма')->inputMode('numeric')->regex('/^\d{4}$/')->length(4)->autocomplete('one-time-code')->extraInputAttributes(['x-init' => '$nextTick(() => $el.focus())'])
                ->visible(fn () => $this->codeSent)->required(fn () => $this->codeSent),
        ]);
    }

    public function getHeading(): string|Htmlable|null
    {
        return $this->codeSent ? 'Введите код из письма' : 'Вход';
    }

    public function getTitle(): string|Htmlable
    {
        return 'Вход';
    }

    public function getSubheading(): string|Htmlable|null
    {
        return $this->codeSent ? '4 цифры, действуют '.intdiv((int) config('vampn.code_ttl_seconds'), 60).' минут.' : 'Пароля нет: пришлём код на почту администратора.';
    }

    protected function getAuthenticateFormAction(): Action
    {
        return Action::make('authenticate')->label(fn () => $this->codeSent ? 'Войти' : 'Получить код')->submit('authenticate');
    }

    protected function getFormActions(): array
    {
        return [
            $this->getAuthenticateFormAction(),
            Action::make('startOver')->label('Другая почта или новый код')->link()->color('gray')->action('startOver')
                ->visible(fn () => $this->codeSent)->extraAttributes(['class' => 'vp-again']),
        ];
    }

    /** Вернуться к почте: ошиблись адресом или письмо не пришло. Лимиты на коды те же. */
    public function startOver(): void
    {
        $this->codeSent = false;
        $this->data['code'] = null;
        $this->resetErrorBag();
    }

    private function ip(): string
    {
        $xff = (string) request()->header('X-Forwarded-For', '');
        $parts = explode(',', $xff);
        return mb_substr(trim(end($parts)) ?: (request()->server('REMOTE_ADDR') ?: 'unknown'), 0, 45);
    }

    private function adminAccount(string $email): ?array
    {
        foreach (app(Store::class)->loginAccountsByEmail($email) as $a) {
            if ($a['role'] === 'admin' && $a['active']) {
                return $a;
            }
        }
        return null;
    }

    public function authenticate(): ?LoginResponse
    {
        $data = $this->form->getState();
        $email = Security::normalizeEmail($data['email'] ?? '');
        $auth = app(AuthService::class);
        try {
            if (! $this->codeSent) {
                if ($this->adminAccount($email)) {   // не суперадмину код не отправляется, но ответ тот же
                    $auth->requestCode($email, $this->ip());
                }
                $this->codeSent = true;
                return null;
            }
            [, , $accounts] = $auth->verifyCode($email, (string) ($data['code'] ?? ''), $this->ip(), issueSession: false);
        } catch (ApiError $e) {
            if ($e->status === 429) {
                Notification::make()->title($e->getMessage())->danger()->send();
                return null;
            }
            throw ValidationException::withMessages(['data.code' => $e->getMessage()]);
        }
        $admin = null;
        foreach ($accounts as $a) {
            if ($a['role'] === 'admin' && $a['active']) {
                $admin = $a;
                break;
            }
        }
        if (! $admin) {
            throw ValidationException::withMessages(['data.code' => 'веб-админка только для суперадмина']);
        }
        Filament::auth()->login(User::query()->findOrFail($admin['id']));
        session()->regenerate();
        return app(LoginResponse::class);
    }
}
