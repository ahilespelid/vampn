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
use App\Support\Time;
use Filament\Actions\ActionGroup;
use Filament\Resources\Pages\ViewRecord;
use Illuminate\Contracts\Support\Htmlable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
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

    /** Коротко об аккаунте: [что, значение]. @return list<array{0: string, 1: string}> */
    public function facts(User $person): array
    {
        $email = $this->record->email;
        $paid = Order::query()->where('email', $email)->where('status', 'verified');
        $now = Time::db(Time::now());
        $in = DB::table('sessions as s')->join('users as u', 'u.id', '=', 's.user_id')->where('u.email', $email)->whereNull('s.revoked_at')->where('s.expires_at', '>', $now);
        return [
            ...($person->role === 'admin' ? [] : [['Ключей', People::keysUsed($person).' из '.People::keyLimit($person)]]),
            ['С нами с', $person->joined_at ? People::date($person->joined_at) : 'не записано'],
            ['Был в сети', People::seen(People::seenAt($person))[0]],
            ['Входов в приложение', (string) $in->count()],
            ['Всего оплатил', People::rub((int) $paid->sum('amount'))],
        ];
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
            $this->foreverAction()->color('primary'),
            $this->extendAction(),
            $this->limitAction()->icon(null),
            $this->resumeAction()->icon(null),
            $this->pauseAction()->icon(null),
            $this->unblockAction(),
            $this->blockAction()->color('gray'),
            ActionGroup::make([$this->subscriptionAction(), $this->signOutAction(), $this->endForeverAction(), $this->makeAdminAction(), $this->makeUserAction()])->label('Ещё')->button()->color('gray'),
        ];
    }
}
