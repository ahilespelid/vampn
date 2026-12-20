<?php

namespace App\Filament\Resources\UserResource\Pages;

use App\Filament\Resources\UserResource;
use Filament\Resources\Pages\ListRecords;

class ListUsers extends ListRecords
{
    protected static string $resource = UserResource::class;

    public function getSubheading(): ?string
    {
        return 'Строка - ключ, человек - почта. Кнопка «управление» у ключа; галочки слева - действия сразу со многими.';
    }

    protected function getHeaderActions(): array
    {
        return [UserResource::createAction(), UserResource::mailActions()];
    }
}
