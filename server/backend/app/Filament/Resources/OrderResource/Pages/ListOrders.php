<?php

namespace App\Filament\Resources\OrderResource\Pages;

use App\Filament\Resources\OrderResource;
use Filament\Resources\Pages\ListRecords;
use Filament\Tables\Table;

class ListOrders extends ListRecords
{
    protected static string $resource = OrderResource::class;

    protected static ?string $title = 'Оплаты';

    /** Брошенные счета не показываем: человек открыл оплату и передумал. */
    public function table(Table $table): Table
    {
        return parent::table($table)->modifyQueryUsing(fn ($query) => $query->whereNotIn('status', ['created', 'cancelled']));
    }
}
