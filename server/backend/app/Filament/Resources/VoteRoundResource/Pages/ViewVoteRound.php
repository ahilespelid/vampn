<?php

namespace App\Filament\Resources\VoteRoundResource\Pages;

use App\Filament\Resources\VoteRoundResource;
use Filament\Resources\Pages\ViewRecord;

class ViewVoteRound extends ViewRecord
{
    protected static string $resource = VoteRoundResource::class;

    public function getTitle(): string
    {
        return mb_strtoupper(mb_substr(static::$resource::getModelLabel(), 0, 1)).mb_substr(static::$resource::getModelLabel(), 1).' #'.$this->record->getKey();
    }

    protected function getHeaderActions(): array
    {
        return VoteRoundResource::viewActions();
    }
}
