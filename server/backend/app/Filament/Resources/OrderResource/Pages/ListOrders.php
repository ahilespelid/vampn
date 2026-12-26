<?php

namespace App\Filament\Resources\OrderResource\Pages;

use App\Filament\Resources\OrderResource;
use Filament\Resources\Pages\ListRecords;
use Filament\Tables\Table;
use Livewire\Attributes\Url;

class ListOrders extends ListRecords
{
    protected static string $resource = OrderResource::class;

    protected static ?string $title = 'Оплаты';

    /** check - только чеки на проверке, all - все оплаты (вкладки раздела) */
    #[Url]
    public string $show = 'check';

    public function table(Table $table): Table
    {
        return parent::table($table)->modifyQueryUsing(fn ($query) => $this->show === 'all' ? $query : $query->where('status', 'receipt_uploaded'));
    }
}
