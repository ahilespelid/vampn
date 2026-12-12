<?php

namespace App\Filament\Widgets;

use Filament\Widgets\Widget;

/** Пульс ночи: кто в сети и лента событий (задания, просьбы, тесты VPN) - живьём, вместе с ночной сценой. */
class NightPulse extends Widget
{
    protected string $view = 'filament.widgets.night-pulse';

    protected int|string|array $columnSpan = 'full';

    protected static ?int $sort = 2;

    protected static bool $isLazy = false;
}
