<?php

namespace App\Filament\Widgets;

use App\Filament\Support\Admin;
use App\Filament\Support\People;
use App\Support\ApiError;
use Filament\Widgets\Widget;

/** «Сейчас» на Обзоре: сколько людей в сети и как серверы. Спрашивает vampn, поэтому грузится после страницы. */
class RightNow extends Widget
{
    protected string $view = 'filament.widgets.right-now';

    /** @return array{online: int, people: int, cells: ?array} cells null - vampn не ответил */
    protected function getViewData(): array
    {
        try {
            $cells = Admin::ops()->cellsCached(Admin::by());
        } catch (ApiError) {
            $cells = null;
        }
        return ['online' => People::online(), 'people' => People::query()->count(), 'cells' => $cells];
    }
}
