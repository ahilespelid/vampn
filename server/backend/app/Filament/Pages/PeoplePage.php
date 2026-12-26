<?php

namespace App\Filament\Pages;

use App\Filament\Resources\UserResource;
use App\Filament\Support\ActsOnKeys;
use App\Filament\Support\IssuesAccess;
use App\Filament\Support\People;
use App\Models\User;
use Filament\Actions\Action;
use Filament\Pages\Page;
use Filament\Tables\Columns\Layout\View;
use Filament\Tables\Concerns\InteractsWithTable;
use Filament\Tables\Contracts\HasTable;
use Filament\Tables\Table;
use Livewire\Attributes\Url;

/** Люди: одна строка на человека, луна показывает остаток подписки. Карточка - UserResource\Pages\ViewUser. */
class PeoplePage extends Page implements HasTable
{
    use ActsOnKeys;
    use InteractsWithTable;
    use IssuesAccess;

    protected static ?string $slug = 'people';

    protected static ?string $title = 'Люди';

    protected string $view = 'filament.people';

    #[Url]
    public string $state = 'all';

    public function pick(string $state): void
    {
        $this->state = $state;
        $this->resetPage();
    }

    public function table(Table $table): Table
    {
        return $table
            ->query(fn () => People::filter(People::query(), $this->state))
            ->defaultSort('users.id', 'desc')
            ->searchPlaceholder('Почта или имя ключа')
            ->searchUsing(fn ($query, string $search) => People::search($query, $search))
            ->paginated([25, 50, 100])
            ->columns([View::make('filament.person-row')])
            ->recordUrl(fn (User $u) => UserResource::getUrl('view', ['record' => $u]))
            ->recordActions([
                UserResource::extendAction()->visible(fn (User $u) => self::needsExtend($u)),
                Action::make('open')->label('Открыть')->button()->color('gray')->hidden(fn (User $u) => self::needsExtend($u))
                    ->url(fn (User $u) => UserResource::getUrl('view', ['record' => $u])),
            ])
            ->emptyStateHeading('Никого не нашлось')
            ->emptyStateDescription('Измените поиск или выпустите доступ новому человеку.');
    }

    private static function needsExtend(User $u): bool
    {
        return People::soon($u) || UserResource::state($u) === 'suspended';
    }

    /** @return array<string, int> */
    public function counts(): array
    {
        return array_map(fn (string $f) => People::filter(People::query(), $f)->count(), array_combine(array_keys(People::FILTERS), array_keys(People::FILTERS)));
    }

    protected function getHeaderActions(): array
    {
        return [$this->issueAction()];
    }
}
