<?php

namespace App\Filament\Pages;

use App\Filament\Support\Admin;
use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\Cells;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Forms\Components\TextInput;
use Filament\Pages\Page;
use Filament\Schemas\Components\EmbeddedTable;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Concerns\InteractsWithTable;
use Filament\Tables\Contracts\HasTable;
use Filament\Tables\Table;
use Illuminate\Support\Facades\Cache;

/** Кабинеты хостинга (Timeweb, OneDash): баланс, кабинет по умолчанию, добавить по ключу API, убрать. */
class HostingPage extends Page implements HasTable
{
    use InteractsWithTable;

    protected static ?string $slug = 'hosting';
    protected static ?string $title = 'Кабинеты хостинга';
    protected static ?string $navigationLabel = 'Хостинг';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedBuildingLibrary;
    protected static ?int $navigationSort = -20;

    public ?string $loadError = null;

    public function getSubheading(): ?string
    {
        return 'Откуда vampn арендует серверы: новый - в самом дешёвом из добавленных. Ключ API передаётся vampn напрямую и нигде не сохраняется в журнале.';
    }

    public function content(Schema $schema): Schema
    {
        return $schema->components([EmbeddedTable::make()]);
    }

    /** Кабинеты с балансом: vampn спрашивает хостинги, поэтому 2 минуты в кэше. */
    public function accounts(bool $fresh = false): array
    {
        if ($fresh) {
            Cache::forget('vampn:accounts');
        }
        try {
            $rows = Cache::remember('vampn:accounts', 120, fn () => Admin::ops()->accounts(Admin::by()));
            $this->loadError = null;
        } catch (ApiError $e) {
            $this->loadError = $e->getMessage();
            return [];
        }
        $out = [];
        foreach ($rows as $a) {
            $out[$a['name']] = $a;
        }
        return $out;
    }

    public function table(Table $table): Table
    {
        return $table
            ->records(fn () => $this->accounts())
            ->paginated(false)
            ->columns([
                TextColumn::make('name')->label('кабинет')->weight('bold')
                    ->description(fn (array $record) => in_array($record['name'], Cells::RESERVED, true) ? ($record['name'] === 'main' ? 'основной' : 'запасной') : null),
                TextColumn::make('provider')->label('хостинг')->badge()->color('gray'),
                TextColumn::make('balance')->label('баланс')->placeholder('-')
                    ->formatStateUsing(fn ($state, array $record) => $state === null ? '-' : number_format((float) $state, 2, ',', ' ').' '.($record['currency'] ?? '')),
                IconColumn::make('default')->label('по умолчанию')->boolean(),
                TextColumn::make('status')->label('ключ API')->badge()
                    ->formatStateUsing(fn ($state) => $state === 'ok' ? 'работает' : ($state === 'denied' ? 'отклонён' : $state))
                    ->color(fn ($state) => $state === 'ok' ? 'success' : 'danger'),
                TextColumn::make('message')->label('ответ хостинга')->placeholder('-')->wrap(),
            ])
            ->emptyStateHeading(fn () => $this->loadError ? 'vampn не ответил' : 'Кабинетов нет')
            ->emptyStateDescription(fn () => $this->loadError ?? 'Добавьте кабинет по ключу API: без него vampn не сможет арендовать серверы.')
            ->recordActions([
                Action::make('default')->label('по умолчанию')->icon(\Filament\Support\Icons\Heroicon::OutlinedStar)->color('gray')
                    ->visible(fn (array $record) => ! $record['default'])
                    ->requiresConfirmation()->modalHeading(fn (array $record) => 'Кабинет «'.$record['name'].'» - по умолчанию?')
                    ->modalDescription('Аренда без явного кабинета пойдёт в него (если сторож не выберет кабинет дешевле сам).')
                    ->action(function (array $record) {
                        Admin::run('Кабинет по умолчанию: '.$record['name'], fn (AdminOps $ops, string $by) => $ops->accountDefault($record['name'], $by));
                        $this->accounts(fresh: true);
                    }),
                Action::make('delete')->label('убрать')->icon(Heroicon::OutlinedTrash)->color('danger')
                    ->visible(fn (array $record) => ! in_array($record['name'], Cells::RESERVED, true))
                    ->requiresConfirmation()->modalHeading(fn (array $record) => 'Убрать кабинет «'.$record['name'].'»?')
                    ->modalDescription('vampn забудет его ключ API: серверы в этом кабинете останутся, но продлевать и арендовать там vampn перестанет.')
                    ->modalSubmitActionLabel('убрать')
                    ->action(function (array $record) {
                        Admin::run('Кабинет убран: '.$record['name'], fn (AdminOps $ops, string $by) => $ops->accountDel($record['name'], $by));
                        $this->accounts(fresh: true);
                    }),
            ]);
    }

    protected function getHeaderActions(): array
    {
        return [
            Action::make('refresh')->label('обновить')->icon(Heroicon::OutlinedArrowPath)->color('gray')
                ->action(function () {
                    $this->accounts(fresh: true);
                    $this->resetTable();
                }),
            Action::make('add')->label('добавить кабинет')->icon(Heroicon::OutlinedPlusCircle)->color('primary')
                ->modalHeading('Добавить кабинет хостинга')
                ->modalDescription('Timeweb или OneDash - vampn поймёт по ключу. Ключ уходит vampn напрямую (stdin), в базу и журнал не попадает.')
                ->schema([
                    TextInput::make('name')->label('имя кабинета')->required()->maxLength(24)->regex(Cells::ACCT_NAME)->placeholder('onedash2')
                        ->helperText('латиница в нижнем регистре, цифры, _ и -; main и spare заняты'),
                    TextInput::make('token')->label('ключ API')->password()->revealable()->required()->maxLength(4096)->autocomplete('off'),
                ])->modalSubmitActionLabel('добавить')
                ->action(function (array $data) {
                    Admin::run('Кабинет добавлен: '.$data['name'], fn (AdminOps $ops, string $by) => $ops->accountAdd($data['name'], $data['token'], $by));
                    $this->accounts(fresh: true);
                }),
        ];
    }
}
