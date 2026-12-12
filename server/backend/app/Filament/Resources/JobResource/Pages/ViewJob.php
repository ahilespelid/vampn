<?php

namespace App\Filament\Resources\JobResource\Pages;

use App\Filament\Resources\JobResource;
use Filament\Resources\Pages\ViewRecord;

class ViewJob extends ViewRecord
{
    protected static string $resource = JobResource::class;

    public function getTitle(): string
    {
        return mb_strtoupper(mb_substr(static::$resource::getModelLabel(), 0, 1)).mb_substr(static::$resource::getModelLabel(), 1).' #'.$this->record->getKey();
    }

    protected function getHeaderActions(): array
    {
        return JobResource::viewActions();
    }
}
