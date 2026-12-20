<?php

namespace App\Filament\Resources\UserResource\Pages;

use App\Filament\Resources\UserResource;
use Filament\Actions\Action;
use Filament\Actions\ActionGroup;
use Filament\Resources\Pages\ViewRecord;

class ViewUser extends ViewRecord
{
    protected static string $resource = UserResource::class;

    public function getTitle(): string
    {
        return 'Ключ '.$this->record->name;
    }

    public function getSubheading(): ?string
    {
        return $this->record->email.' · '.UserResource::subscriptionText($this->record);
    }

    /** После действия страница показывает уже новое состояние ключа (почта, роль, подписка, работает ли). */
    protected function getHeaderActions(): array
    {
        $refresh = fn () => $this->record->refresh();
        return array_map(fn (Action|ActionGroup $a) => $a instanceof ActionGroup
            ? $a->actions(array_map(fn (Action $x) => $x->after($refresh), array_values($a->getActions())))
            : $a->after($refresh), UserResource::viewActions());
    }
}
