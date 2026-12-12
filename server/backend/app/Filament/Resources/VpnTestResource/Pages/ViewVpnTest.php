<?php

namespace App\Filament\Resources\VpnTestResource\Pages;

use App\Filament\Resources\VpnTestResource;
use Filament\Resources\Pages\ViewRecord;

class ViewVpnTest extends ViewRecord
{
    protected static string $resource = VpnTestResource::class;

    public function getTitle(): string
    {
        return mb_strtoupper(mb_substr(static::$resource::getModelLabel(), 0, 1)).mb_substr(static::$resource::getModelLabel(), 1).' #'.$this->record->getKey();
    }

    protected function getHeaderActions(): array
    {
        return VpnTestResource::viewActions();
    }
}
