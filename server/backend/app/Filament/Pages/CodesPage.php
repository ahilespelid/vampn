<?php

namespace App\Filament\Pages;

use App\Filament\Support\IssuesAccess;
use App\Services\AccessCodes;
use App\Support\ApiError;
use Filament\Actions\Action;
use Filament\Notifications\Notification;
use Filament\Pages\Page;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Коды доступа: кому выданы, введены или нет. Открывается из «Людей», кнопка «Ещё». */
class CodesPage extends Page
{
    use IssuesAccess;

    protected static ?string $slug = 'codes';

    protected static ?string $title = 'Коды доступа';

    protected string $view = 'filament.codes';

    protected function getHeaderActions(): array
    {
        return [$this->issueAction()->label('Выпустить код')->arguments(['how' => 'code'])];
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
}
