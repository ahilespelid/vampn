<?php

namespace App\Filament\Pages;

use App\Filament\Support\Admin;
use App\Services\Tbank;
use App\Support\Settings;
use Filament\Actions\Action;
use Filament\Notifications\Notification;
use Filament\Pages\Page;
use InvalidArgumentException;

/** Как люди подключаются сами: регистрация, оплата, сколько ключей и на каком сервере. Открывается из «Людей», кнопка «Ещё». */
class ConnectPage extends Page
{
    protected static ?string $slug = 'connect';

    protected static ?string $title = 'Настройка подключения';

    protected string $view = 'filament.connect';

    protected function getHeaderActions(): array
    {
        return [$this->demoAction()];
    }

    public function demoAction(): Action
    {
        return Action::make('demo')->label('Как человек подключается')->color('gray')->modalHeading('Как человек подключается сам')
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
