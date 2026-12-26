<?php

namespace App\Filament\Resources\UserResource\Pages;

use App\Filament\Resources\UserResource;
use Filament\Resources\Pages\ListRecords;

class ListUsers extends ListRecords
{
    protected static string $resource = UserResource::class;

    protected static ?string $title = 'Все ключи';

    public function getSubheading(): ?string
    {
        return 'Каждый ключ отдельной строкой. Отметьте несколько, чтобы продлить, перенести или отключить их разом.';
    }

    protected function getHeaderActions(): array
    {
        return [UserResource::createAction(), UserResource::mailActions()];
    }
}
