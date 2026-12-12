<?php

namespace App\Filament\Widgets;

use App\Filament\Resources\JobResource;
use App\Models\VampnJob;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Table;
use Filament\Widgets\TableWidget;

class RecentJobs extends TableWidget
{
    protected static ?string $heading = 'Последние задания';

    protected static ?int $sort = 3;

    protected int|string|array $columnSpan = 'full';

    public function table(Table $table): Table
    {
        return $table
            ->query(VampnJob::query()->latest('id')->limit(10))
            ->paginated(false)
            ->poll('5s')
            ->recordUrl(fn (VampnJob $r) => JobResource::getUrl('view', ['record' => $r]))
            ->columns([
                TextColumn::make('created_at')->label('когда')->since(),
                TextColumn::make('sub')->label('команда')->formatStateUsing(fn ($state, VampnJob $r) => $r->sub.($r->cell ? " · яч. {$r->cell}" : ''))->badge()->color('gray'),
                TextColumn::make('requested_by')->label('кто')->placeholder('система')->limit(22),
                TextColumn::make('status')->label('итог')->badge()->color(fn (string $state) => JobResource::statusColor($state))
                    ->formatStateUsing(fn (string $state) => JobResource::statusLabel($state)),
            ]);
    }
}
