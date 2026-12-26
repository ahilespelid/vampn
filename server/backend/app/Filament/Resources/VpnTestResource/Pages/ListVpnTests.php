<?php

namespace App\Filament\Resources\VpnTestResource\Pages;

use App\Filament\Resources\VpnTestResource;
use Filament\Resources\Pages\ListRecords;

class ListVpnTests extends ListRecords
{
    protected static string $resource = VpnTestResource::class;

    protected static ?string $title = 'Тесты VPN';
}
