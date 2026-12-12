<?php

namespace App\Filament\Resources;

use App\Filament\Resources\UserResource\Pages\ListUsers;
use App\Filament\Resources\UserResource\Pages\ViewUser;
use App\Models\User;
use App\Support\Subs;
use App\Support\Time;
use BackedEnum;
use Filament\Actions\ViewAction;
use Filament\Infolists\Components\TextEntry;
use Filament\Resources\Resource;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Filters\TernaryFilter;
use Filament\Tables\Table;
use Illuminate\Support\Facades\DB;

/** Пользователи (ключи): ячейка, подписка, последнее подключение. Изменения - через приложение (те же правила API). */
class UserResource extends Resource
{
    protected static ?string $model = User::class;
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedUsers;
    protected static ?string $navigationLabel = 'Пользователи';
    protected static ?string $modelLabel = 'пользователь';
    protected static ?string $pluralModelLabel = 'пользователи';
    protected static string|\UnitEnum|null $navigationGroup = 'Люди и оплата';
    protected static ?int $navigationSort = 1;

    public const STATE = ['admin' => 'суперадмин', 'exempt' => 'без подписки', 'active' => 'оплачено', 'unpaid' => 'без срока',
        'pending' => 'ждёт оплаты', 'suspended' => 'отключён'];

    public static function canCreate(): bool
    {
        return false;
    }

    public static function state(User $u): string
    {
        return Subs::accountState(['role' => $u->role, 'subscription_exempt' => $u->subscription_exempt, 'active' => $u->active,
            'revoked_reason' => $u->revoked_reason, 'paid_until' => $u->paid_until ? Time::parse($u->paid_until) : null], Time::now());
    }

    public static function table(Table $table): Table
    {
        return $table
            ->defaultSort('id', 'desc')
            ->modifyQueryUsing(fn ($query) => $query->leftJoin('key_stats', 'key_stats.key_name', '=', 'users.name')
                ->select('users.*', 'key_stats.last_seen_at as seen_at', DB::raw('COALESCE(key_stats.up_total,0)+COALESCE(key_stats.down_total,0) as traffic')))
            ->columns([
                TextColumn::make('name')->label('ключ')->description(fn (User $u) => $u->profile())->searchable(query: fn ($query, string $search) => $query->where('users.name', 'like', "%{$search}%"))->sortable(),
                TextColumn::make('email')->label('почта')->searchable(query: fn ($query, string $search) => $query->where('users.email', 'like', "%{$search}%"))->sortable(),
                TextColumn::make('cell')->label('ячейка')->placeholder('1')->sortable(),
                IconColumn::make('active')->label('работает')->boolean(),
                TextColumn::make('state')->label('подписка')->getStateUsing(fn (User $u) => self::STATE[self::state($u)] ?? '')->badge()
                    ->color(fn (User $u) => match (self::state($u)) { 'active', 'admin', 'exempt' => 'success', 'unpaid' => 'gray', 'pending' => 'warning', default => 'danger' }),
                TextColumn::make('paid_until')->label('оплачено до')->dateTime('d.m.Y')->placeholder('-')->sortable(),
                TextColumn::make('seen_at')->label('подключался')->since()->placeholder('ни разу')->sortable(),
                TextColumn::make('traffic')->label('трафик')->formatStateUsing(fn ($state) => $state ? number_format($state / 1073741824, 2, ',', ' ').' ГБ' : '-')->sortable()->toggleable(),
                TextColumn::make('revoked_reason')->label('почему отключён')->placeholder('-')->toggleable(isToggledHiddenByDefault: true),
            ])
            ->filters([
                SelectFilter::make('cell')->label('ячейка')->options(fn () => User::query()->whereNotNull('cell')->distinct()->orderBy('cell')->pluck('cell', 'cell')->all())
                    ->query(fn ($query, array $data) => $data['value'] ? $query->where('users.cell', $data['value']) : $query),
                TernaryFilter::make('active')->label('работает')->queries(true: fn ($query) => $query->where('users.active', 1), false: fn ($query) => $query->where('users.active', 0)),
                SelectFilter::make('role')->label('роль')->options(['admin' => 'суперадмин', 'user' => 'пользователь'])
                    ->query(fn ($query, array $data) => $data['value'] ? $query->where('users.role', $data['value']) : $query),
            ])
            ->recordActions([ViewAction::make()->label('подробно')]);
    }

    public static function infolist(Schema $schema): Schema
    {
        return $schema->components([
            Section::make(fn (User $u) => $u->profile() ?: $u->name)->columns(4)->columnSpanFull()->schema([
                TextEntry::make('email')->label('почта')->copyable(),
                TextEntry::make('role')->label('роль')->formatStateUsing(fn ($state) => $state === 'admin' ? 'суперадмин' : 'пользователь'),
                TextEntry::make('cell')->label('ячейка')->placeholder('1'),
                TextEntry::make('state')->label('подписка')->state(fn (User $u) => self::STATE[self::state($u)] ?? ''),
                TextEntry::make('paid_until')->label('оплачено до')->dateTime('d.m.Y H:i')->placeholder('-'),
                TextEntry::make('created_at')->label('заведён')->dateTime('d.m.Y H:i'),
                TextEntry::make('revoked_at')->label('отключён')->dateTime('d.m.Y H:i')->placeholder('-'),
                TextEntry::make('revoked_reason')->label('почему')->placeholder('-'),
            ]),
            Section::make('Последние события')->columnSpanFull()->schema([
                TextEntry::make('events')->hiddenLabel()->listWithLineBreaks()->state(fn (User $u) => DB::table('user_events')->where('user_id', $u->id)
                    ->orderByDesc('id')->limit(20)->get()->map(fn ($e) => Time::parse($e->created_at)->setTimezone(config('vampn.admin_tz'))->format('d.m.Y H:i')
                        ." · {$e->event} · ".trim(($e->old_value ?? '').' → '.($e->new_value ?? ''), ' →')." ({$e->source})")->all())->placeholder('нет'),
            ]),
        ]);
    }

    public static function viewActions(): array
    {
        return [];
    }

    public static function getPages(): array
    {
        return ['index' => ListUsers::route('/'), 'view' => ViewUser::route('/{record}')];
    }
}
