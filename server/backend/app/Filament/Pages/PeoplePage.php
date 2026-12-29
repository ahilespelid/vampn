<?php

namespace App\Filament\Pages;

use App\Filament\Resources\UserResource;
use App\Filament\Support\ActsOnKeys;
use App\Filament\Support\IssuesAccess;
use App\Filament\Support\People;
use App\Models\User;
use Filament\Actions\Action;
use Filament\Actions\ActionGroup;
use Filament\Pages\Page;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\Layout\View;
use Filament\Tables\Concerns\InteractsWithTable;
use Filament\Tables\Contracts\HasTable;
use Filament\Tables\Table;
use Illuminate\Contracts\View\View as Html;
use Illuminate\Database\Eloquent\Builder;
use Livewire\Attributes\Url;

/** Люди: поиск и отбор одной строкой, под ними - по строке на человека. Карточка - UserResource\Pages\ViewUser. */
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

    /** номер сервера, пусто - любой */
    #[Url]
    public string $server = '';

    /** seen - кто в сети, тот сверху; seen-asc - сверху те, кто дольше всех не заходил */
    #[Url]
    public string $sort = 'seen';

    #[Url(as: 'q')]
    public $tableSearch = '';

    public function updated(string $name): void
    {
        if (in_array($name, ['state', 'server'], true)) {
            $this->resetPage();
        }
    }

    public function turnSort(): void
    {
        $this->sort = $this->sort === 'seen' ? 'seen-asc' : 'seen';
        $this->resetPage();
    }

    public function clear(): void
    {
        $this->reset('state', 'server', 'tableSearch');
        $this->resetPage();
    }

    private function people(): Builder
    {
        $q = People::filter(People::query(), $this->state);
        return ctype_digit($this->server) ? People::onServer($q, (int) $this->server) : $q;
    }

    /** Enter в поиске: нашёлся один человек - сразу его карточка, на найденном ключе. */
    public function openFound(): void
    {
        $text = trim((string) $this->tableSearch);
        $found = $text === '' ? collect() : People::search($this->people(), $text)->limit(2)->get();
        if ($found->count() === 1) {
            $this->redirect(People::keyUrl(array_key_first(People::keyNames($found[0], $text)) ?? $found[0]->id));
        }
    }

    public function table(Table $table): Table
    {
        return $table
            ->query(fn () => $this->people())
            ->defaultSort(fn (Builder $query) => People::bySeen($query, $this->sort !== 'seen-asc'))
            ->searchUsing(fn ($query, string $search) => People::search($query, $search))
            ->paginated([25, 50, 100])
            ->columns([View::make('filament.person-row')])
            ->recordActions([
                ActionGroup::make([
                    Action::make('open')->label('Открыть карточку')->icon(Heroicon::OutlinedUser)
                        ->url(fn (User $u) => UserResource::getUrl('view', ['record' => $u])),
                    UserResource::keyAction()->visible(fn (User $u) => $u->active && count(People::keyNames($u)) === 1),
                    UserResource::resumeAction(),
                    UserResource::foreverAction(),
                    UserResource::extendAction()->icon(Heroicon::OutlinedCalendarDays)->grouped(),
                    UserResource::limitAction(),
                    UserResource::addKeyAction(),
                    UserResource::subscriptionAction()->icon(Heroicon::OutlinedPencilSquare),
                    UserResource::signOutAction(),
                    UserResource::pauseAction(),
                    UserResource::endForeverAction(),
                    UserResource::blockAction(),
                    UserResource::unblockAction(),
                ])->label('Действия')->icon(Heroicon::Bars3)->iconButton()->color('gray')->dropdownWidth('sm'),
            ])
            ->emptyStateHeading('Никого не нашлось')
            ->emptyStateDescription('Попробуйте часть почты или имени ключа, либо сбросьте отбор.');
    }

    /** @return array<string, int> */
    public function counts(): array
    {
        return array_map(fn (string $f) => People::filter(People::query(), $f)->count(), array_combine(array_keys(People::FILTERS), array_keys(People::FILTERS)));
    }

    /** @return list<int> серверы, на которых есть работающие ключи */
    public function servers(): array
    {
        return User::query()->where('active', 1)->whereNotNull('cell')->distinct()->orderBy('cell')->pluck('cell')->all();
    }

    public function getHeader(): ?Html
    {
        return view('filament.people-bar');
    }

    protected function getHeaderActions(): array
    {
        return [
            $this->issueAction(),
            ActionGroup::make([
                Action::make('connect')->label('Настройка подключения')->icon(Heroicon::OutlinedCog6Tooth)->url(ConnectPage::getUrl()),
                Action::make('many')->label('Несколько ключей сразу')->icon(Heroicon::OutlinedQueueList)->url(UserResource::getUrl('index')),
                ...UserResource::mailActions()->getActions(),
            ])->label('Ещё')->button()->color('gray')->dropdownWidth('sm'),
        ];
    }
}
