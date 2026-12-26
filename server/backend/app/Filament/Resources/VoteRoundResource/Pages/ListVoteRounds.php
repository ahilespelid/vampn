<?php

namespace App\Filament\Resources\VoteRoundResource\Pages;

use App\Filament\Resources\VoteRoundResource;
use App\Filament\Widgets\LiveVotes;
use Filament\Resources\Pages\ListRecords;

class ListVoteRounds extends ListRecords
{
    protected static string $resource = VoteRoundResource::class;

    protected static ?string $title = 'Просьбы людей';

    protected function getHeaderWidgets(): array
    {
        return [LiveVotes::class];
    }
}
