<?php

namespace App\Filament\Pages;

use App\Filament\Widgets\LiveVotes;
use App\Filament\Widgets\NightPulse;
use App\Filament\Widgets\Overview;
use App\Filament\Widgets\RecentJobs;
use App\Filament\Widgets\RecentTests;
use Filament\Pages\Dashboard as BaseDashboard;

class Dashboard extends BaseDashboard
{
    protected static ?string $title = 'Ночная смена';

    protected static ?string $navigationLabel = 'Обзор';

    public function getSubheading(): ?string
    {
        return 'Город спит. Трафик - нет.';
    }

    public function getWidgets(): array
    {
        return [Overview::class, NightPulse::class, LiveVotes::class, RecentJobs::class, RecentTests::class];
    }

    public function getColumns(): int|array
    {
        return ['md' => 2, 'xl' => 2];
    }
}
