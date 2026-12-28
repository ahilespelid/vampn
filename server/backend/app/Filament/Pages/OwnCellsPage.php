<?php

namespace App\Filament\Pages;

use App\Filament\Support\Admin;
use App\Services\OwnCells;
use App\Support\ApiError;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Forms\Components\Select;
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

/**
 * Ячейки людей (свои серверы, отданные системе) и закрепление ключей за ячейками.
 * Суперадмин без ограничений: ключ владельцу в его ячейку, свой ключ в любую ячейку («Пользователи» → новый ключ с ячейкой),
 * любой ключ - через выбранную ячейку.
 */
class OwnCellsPage extends Page implements HasTable
{
    use InteractsWithTable;

    protected static ?string $slug = 'owncells';
    protected static ?string $title = 'Серверы людей';
    protected static ?string $navigationLabel = 'Ячейки людей';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedServerStack;
    protected static ?int $navigationSort = -29;

    public ?string $loadError = null;

    public function getSubheading(): ?string
    {
        return 'Свои серверы людей: берутся только чистые; сутки без обрывов - в общий пул; 30 минут без связи - из пула и письмо владельцу; 3 суток - дисквалификация.';
    }

    public function content(Schema $schema): Schema
    {
        return $schema->components([EmbeddedTable::make()]);
    }

    private static function own(): OwnCells
    {
        return app(OwnCells::class)->patient(Admin::WAIT);
    }

    /** Ячейки людей и закрепления: vampn читает файлы на homeserv, поэтому минута в кэше. */
    public function data(bool $fresh = false): array
    {
        if ($fresh) {
            Cache::forget('vampn:owncells');
        }
        try {
            $by = Admin::by();
            $d = Cache::remember('vampn:owncells', 60, fn () => ['cells' => self::own()->all($by), 'pins' => self::own()->pins($by)]);
            $this->loadError = null;
            return $d;
        } catch (ApiError $e) {
            $this->loadError = $e->getMessage();
            return ['cells' => [], 'pins' => []];
        }
    }

    private static function when(?int $unix): ?string
    {
        return $unix ? date('d.m H:i', $unix) : null;
    }

    public function table(Table $table): Table
    {
        return $table
            ->records(function () {
                $out = [];
                foreach ($this->data()['cells'] as $c) {
                    $out[(string) $c['cell']] = $c;
                }
                return $out;
            })
            ->paginated(false)
            ->columns([
                TextColumn::make('cell')->label('Ячейка')->weight('bold')->description(fn (array $record) => $record['ip'] ?? null),
                TextColumn::make('owner')->label('Владелец')->copyable(),
                TextColumn::make('state')->label('Состояние')->badge()->color(fn ($state) => $state === 'активна' ? 'success' : 'danger'),
                IconColumn::make('pool')->label('В пуле')->boolean(),
                TextColumn::make('nopool')->label('Пул')->placeholder('-')->wrap()
                    ->formatStateUsing(fn ($state, array $record) => $state ?: (! $record['pool'] && $record['pool_at'] ? 'в пул '.self::when((int) $record['pool_at']) : null)),
                TextColumn::make('keys')->label('Свои ключи')->formatStateUsing(fn ($state, array $record) => "{$state} из {$record['keys_max']}"),
                TextColumn::make('fails_min')->label('Без связи, мин')->placeholder('-')
                    ->formatStateUsing(fn ($state) => (int) $state > 0 ? (string) $state : '-')
                    ->color(fn ($state) => (int) $state > 0 ? 'danger' : null),
                TextColumn::make('disqualify_at')->label('Дисквалификация')->placeholder('-')
                    ->formatStateUsing(fn ($state) => self::when($state ? (int) $state : null))->color('danger'),
                TextColumn::make('hoster')->label('Хостинг')->placeholder('-')->wrap(),
            ])
            ->emptyStateHeading(fn () => $this->loadError ? 'vampn не ответил' : 'Своих ячеек пока ни у кого нет')
            ->emptyStateDescription(fn () => $this->loadError)
            ->recordActions([
                Action::make('key')->label('Ключ владельцу')->icon(Heroicon::OutlinedKey)->color('gray')
                    ->visible(fn (array $record) => (int) $record['keys'] < (int) $record['keys_max'])
                    ->requiresConfirmation()->modalHeading(fn (array $record) => 'Ключ владельцу в ячейку '.$record['cell'].'?')
                    ->modalDescription(fn (array $record) => 'Свой ключ ячейки для '.$record['owner'].': в счёт трёх не идёт, появится у него в приложении.')
                    ->action(function (array $record) {
                        Admin::run('Ключ в ячейку '.$record['cell'], fn ($ops, string $by) => self::own()->newKey($by, true, (int) $record['cell']));
                        $this->data(fresh: true);
                    }),
                Action::make('delete')->label('Убрать')->icon(Heroicon::OutlinedTrash)->color('danger')
                    ->requiresConfirmation()->modalHeading(fn (array $record) => 'Убрать ячейку '.$record['cell'].'?')
                    ->modalDescription(fn (array $record) => 'Ячейка '.$record['ip'].' ('.$record['owner'].') уйдёт из системы, её свои ключи перестанут работать. Сервер человека не трогается.')
                    ->modalSubmitActionLabel('Убрать')
                    ->action(function (array $record) {
                        Admin::run('Ячейка '.$record['cell'].' убрана', fn ($ops, string $by) => self::own()->remove($by, true, (int) $record['cell']));
                        $this->data(fresh: true);
                    }),
            ]);
    }

    /** Ячейки для выбора: все ячейки системы, в том числе ячейки людей и вне пула. */
    private static function cellOptions(): array
    {
        try {
            $out = [];
            foreach (Admin::ops()->cells(Admin::by()) as $c) {
                $out[(int) $c['cell']] = 'ячейка '.$c['cell'].' · '.($c['ip'] ?? 'без адреса').' · '.$c['state'];
            }
            return $out;
        } catch (ApiError) {
            return [];
        }
    }

    protected function getHeaderActions(): array
    {
        $pins = fn () => implode("\n", array_map(fn ($p) => $p['name'].' → '.$p['pinned'].(($p['current'] ?? null) !== null && $p['current'] !== $p['pinned'] ? ' (сейчас в '.$p['current'].')' : ''),
            $this->data()['pins'])) ?: 'закреплённых ключей нет';
        return [
            Action::make('refresh')->label('Обновить')->icon(Heroicon::OutlinedArrowPath)->color('gray')
                ->action(function () {
                    $this->data(fresh: true);
                    $this->resetTable();
                }),
            Action::make('pins')->label('Закрепления')->icon(Heroicon::OutlinedMapPin)->color('gray')
                ->modalHeading('Ключи, закреплённые за ячейками')->modalDescription($pins)
                ->modalSubmitAction(false)->modalCancelActionLabel('Закрыть'),
            Action::make('pin')->label('Закрепить ключ')->icon(Heroicon::OutlinedLink)->color('primary')
                ->modalHeading('Через какую ячейку идёт ключ')
                ->modalDescription('Любой ключ (свой или любого человека) ходит только через выбранную ячейку, в том числе ячейку человека или вне пула. Лежит - временно через живую ячейку пула, ожила - обратно. Без ячейки - снять закрепление.')
                ->schema([
                    TextInput::make('name')->label('Имя ключа')->required()->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/'),
                    Select::make('cell')->label('Ячейка')->options(fn () => self::cellOptions())->placeholder('снять закрепление'),
                ])->modalSubmitActionLabel('Готово')
                ->action(function (array $data) {
                    $cell = $data['cell'] !== null && $data['cell'] !== '' ? (int) $data['cell'] : null;
                    Admin::run('Ключ '.$data['name'].($cell ? ' через ячейку '.$cell : ': закрепление снято'),
                        fn ($ops, string $by) => self::own()->pin($by, trim($data['name']), $cell));
                    $this->data(fresh: true);
                }),
        ];
    }
}
