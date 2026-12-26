<?php

namespace App\Filament\Resources\PaymentMethodResource\Pages;

use App\Filament\Resources\PaymentMethodResource;
use Filament\Resources\Pages\ListRecords;

class ListPaymentMethods extends ListRecords
{
    protected static string $resource = PaymentMethodResource::class;

    protected static ?string $title = 'Реквизиты';

    public function getSubheading(): ?string
    {
        return 'Их видит человек, когда оплачивает подписку в приложении: включённые - по очереди.';
    }

    protected function getHeaderActions(): array
    {
        return [PaymentMethodResource::createAction()];
    }
}
