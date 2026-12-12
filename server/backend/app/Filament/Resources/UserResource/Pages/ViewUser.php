<?php

namespace App\Filament\Resources\UserResource\Pages;

use App\Filament\Resources\UserResource;
use Filament\Resources\Pages\ViewRecord;

class ViewUser extends ViewRecord
{
    protected static string $resource = UserResource::class;

    public function getTitle(): string
    {
        return mb_strtoupper(mb_substr(static::$resource::getModelLabel(), 0, 1)).mb_substr(static::$resource::getModelLabel(), 1).' #'.$this->record->getKey();
    }

    protected function getHeaderActions(): array
    {
        return UserResource::viewActions();
    }
}
