<?php

namespace App\Filament\Resources\UserResource\Pages;

use App\Filament\Resources\UserResource;
use App\Filament\Support\ActsOnKeys;
use App\Filament\Support\IssuesAccess;
use App\Filament\Support\People;
use App\Filament\Support\Seen;
use App\Models\Order;
use App\Models\User;
use App\Support\KeyPool;
use Filament\Actions\ActionGroup;
use Filament\Resources\Pages\ViewRecord;
use Illuminate\Contracts\Support\Htmlable;
use Illuminate\Support\Collection;
use Illuminate\Support\HtmlString;

/** Карточка человека: подписка, все его ключи, оплаты и история. Открывается по любому его ключу. */
class ViewUser extends ViewRecord
{
    use ActsOnKeys;
    use IssuesAccess;

    protected static string $resource = UserResource::class;

    protected string $view = 'filament.person';

    /** Человек целиком: запись с той же почтой, по которой его видно в «Людях». */
    public function person(): User
    {
        $this->record->refresh();   // после действия карточка показывает уже новое
        return People::find((string) $this->record->email) ?? $this->record;
    }

    /** @return Collection<int, User> */
    public function keys(): Collection
    {
        return User::query()->leftJoin('key_stats as s', 's.key_name', '=', 'users.name')
            ->leftJoin('key_prefs as p', fn ($j) => $j->on('p.email', '=', 'users.email')->on('p.key_name', '=', 'users.name'))
            ->where('users.email', $this->record->email)->orderBy('users.id')
            ->get(['users.*', 's.last_seen_at as seen_at', 's.up_total', 's.down_total', 'p.kind', 'p.label', 'p.device'])
            ->map(fn (User $k) => $k->setAttribute('gone', KeyPool::gone($k->toArray()))->setAttribute('seen_at', Seen::at($k->seen_at, $k->name)));
    }

    public function orders(): Collection
    {
        return Order::query()->where('email', $this->record->email)->latest('id')->limit(20)->get();
    }

    public function getTitle(): string
    {
        return (string) ($this->record->email ?? $this->record->name);
    }

    public function getHeading(): string|Htmlable
    {
        return new HtmlString('<span class="vp-hero">'.People::moon($this->person(), 60).'<span>'.e($this->getTitle()).'</span></span>');
    }

    public function getSubheading(): string
    {
        [$main, $more] = People::subscription($this->person());
        return $main.', '.$more;
    }

    protected function getHeaderActions(): array
    {
        return [
            $this->subscriptionAction()->color('primary'),
            ActionGroup::make([$this->makeAdminAction(), $this->makeUserAction()])->label('Ещё')->button()->color('gray'),
        ];
    }
}
