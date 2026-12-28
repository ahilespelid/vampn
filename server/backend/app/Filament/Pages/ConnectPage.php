<?php

namespace App\Filament\Pages;

use App\Filament\Resources\UserResource;
use App\Filament\Support\ActsOnKeys;
use App\Filament\Support\Admin;
use App\Filament\Support\IssuesAccess;
use App\Filament\Support\People;
use App\Models\User;
use App\Services\AccessCodes;
use App\Support\ApiError;
use App\Services\Tbank;
use App\Support\Settings;
use App\Support\Time;
use Filament\Actions\Action;
use Filament\Notifications\Notification;
use Filament\Pages\Page;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use Livewire\Attributes\Url;

/** Подключение и ключи: кто сейчас подключается, выданные коды и настройка того, как люди подключаются сами. */
class ConnectPage extends Page
{
    use ActsOnKeys;
    use IssuesAccess;

    public const TABS = ['flow' => 'Кто подключается', 'codes' => 'Коды доступа', 'settings' => 'Настройка'];
    public const STAGES = ['Почта подтверждена', 'Доступ открыт', 'Ключ выпущен', 'Подключился'];
    public const FRESH_DAYS = 7;

    protected static ?string $slug = 'connect';

    protected static ?string $title = 'Подключение и ключи';

    protected string $view = 'filament.connect';

    #[Url]
    public string $tab = 'flow';

    /** Новые люди за неделю: на каком они шаге и как попали. @return list<array{u: User, stage: int, how: string}> */
    public function flow(): array
    {
        $people = People::query()->having('joined_at', '>=', Time::db(Time::now()->subDays(self::FRESH_DAYS)))->where('users.role', '<>', 'admin')
            ->orderByDesc('users.id')->limit(50)->get();
        $emails = $people->pluck('email')->all();
        $orders = DB::table('orders')->whereIn('email', $emails)->whereIn('status', ['receipt_uploaded', 'verified'])->orderBy('id')->get()->keyBy('email');
        $codes = DB::table('access_codes')->whereIn('used_by', $emails)->get()->keyBy('used_by');
        // ключ создан, если vampn назначил сервер или сам add прошёл без ошибки: доступ бывает открыт и раньше ключа
        $added = DB::table('jobs')->where('sub', 'add')->where('status', 'done')->where('exit_code', 0)
            ->where('created_at', '>=', Time::db(Time::now()->subDays(self::FRESH_DAYS)))->pluck('arg')->mapWithKeys(fn ($a) => [strtok($a, ' ') => true]);
        return $people->map(function (User $u) use ($orders, $codes, $added) {
            $state = UserResource::state($u);
            $stage = match (true) {
                ! $u->active => 1,
                (bool) People::seenAt($u) => 4,
                $u->cell || isset($added[$u->name]) => 3,
                default => 2,
            };
            $how = match (true) {
                isset($codes[$u->email]) => 'по вашему коду',
                isset($orders[$u->email]) => 'сам, '.($orders[$u->email]->status === 'verified' ? 'оплатил ' : 'прислал чек за ').People::months((int) $orders[$u->email]->months),
                $state === 'pending' => 'сам, пока не оплатил',
                ! $u->active => mb_strtolower(People::subscription($u)[1]),
                default => 'доступ выдали вы',
            };
            return ['u' => $u, 'stage' => $stage, 'how' => $how];
        })->all();
    }

    public function codes(): Collection
    {
        return DB::table('access_codes')->whereNull('cancelled_at')->orderByRaw('used_at IS NOT NULL')->orderByDesc('id')->limit(100)->get();
    }

    public function dropCodeAction(): Action
    {
        return Action::make('dropCode')->label('Отменить')->color('danger')->link()->requiresConfirmation()
            ->modalHeading('Отменить код?')->modalDescription('Ввести его больше не получится. Кто уже подключён, останется подключён.')
            ->modalSubmitActionLabel('Отменить код')->modalCancelActionLabel('Оставить')
            ->action(function (array $arguments): void {
                try {
                    app(AccessCodes::class)->cancel((int) ($arguments['id'] ?? 0));
                    Notification::make()->title('Код отменён')->success()->send();
                } catch (ApiError $e) {
                    Notification::make()->title('Код не отменён')->body($e->getMessage())->danger()->send();
                }
            });
    }

    public function demoAction(): Action
    {
        return Action::make('demo')->label('Показать по шагам')->color('gray')->modalHeading('Как человек подключается сам')
            ->modalSubmitAction(false)->modalCancelActionLabel('Понятно')
            ->modalContent(fn () => view('filament.admin.steps', ['open' => Settings::get('self_signup') === '1', 'free' => Settings::get('free_key') === '1']));
    }

    public function save(string $name, string $value): void
    {
        try {
            Settings::set($name, $value);
            Notification::make()->title('Настройка сохранена')->success()->send();
        } catch (InvalidArgumentException) {
            Notification::make()->title('Настройка не сохранена')->body('Такое значение не подходит.')->danger()->send();
        }
    }

    public function setting(string $name): string
    {
        return Settings::get($name);
    }

    public function bank(): bool
    {
        return app(Tbank::class)->ready();
    }

    public function servers(): array
    {
        return Admin::servers();
    }
}
