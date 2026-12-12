<?php

namespace App\Filament\Resources\OrderResource\Pages;

use App\Filament\Resources\OrderResource;
use Filament\Resources\Pages\ViewRecord;

class ViewOrder extends ViewRecord
{
    protected static string $resource = OrderResource::class;

    public function getTitle(): string
    {
        return mb_strtoupper(mb_substr(static::$resource::getModelLabel(), 0, 1)).mb_substr(static::$resource::getModelLabel(), 1).' #'.$this->record->getKey();
    }

    protected function getHeaderActions(): array
    {
        return OrderResource::viewActions();
    }
}
