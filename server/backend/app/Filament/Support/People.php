<?php

namespace App\Filament\Support;

use App\Filament\Resources\UserResource;
use App\Models\User;
use App\Support\KeyPool;
use App\Support\PersonSettings;
use App\Support\Subs;
use App\Support\Time;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\HtmlString;

/** Человек в админке - это почта: одна строка, сколько бы ключей у него ни было. */
final class People
{
    public const STAGES = ['Почта подтверждена', 'Доступ открыт', 'Ключ выпущен', 'Подключился'];
    /** столько дней до конца подписки и меньше - «скоро кончится» */
    public const SOON_DAYS = 14;
    public const ONLINE_MINUTES = 3;
    public const KINDS = ['phone' => 'телефон', 'tablet' => 'планшет', 'laptop' => 'ноутбук'];
    public const FILTERS = ['all' => 'Все', 'new' => 'Ещё не подключились', 'paid' => 'Платят', 'soon' => 'Скоро кончится', 'wait' => 'Без ключа', 'trial' => 'Бесплатные дни', 'free' => 'Навсегда',
        'open' => 'Без срока', 'off' => 'Отключены', 'paused' => 'На паузе', 'blocked' => 'Заблокированы'];

    private const ALIVE = 'NOT (%1$s.active = 0 AND COALESCE(%1$s.revoked_reason, \'\') IN (\'deleted\', \'replaced\'))';

    private static function alive(string $t): string
    {
        return sprintf(self::ALIVE, $t);
    }

    /** По одной записи users на почту: ключ суперадмина, иначе работающий, иначе самый старый. Удалённые ключи не в счёт. */
    public static function query(): Builder
    {
        $one = DB::table('users as o')->whereRaw(self::alive('o'))
            ->selectRaw("o.id, ROW_NUMBER() OVER (PARTITION BY COALESCE(o.email, o.name) ORDER BY o.role = 'admin' DESC, o.active DESC, COALESCE(o.revoked_reason, '') = 'paused_by_admin' DESC, o.id) as n");
        $keys = fn () => DB::table('users as k')->whereColumn('k.email', 'users.email')->whereRaw(self::alive('k'));
        return User::query()->joinSub($one, 'one', fn ($j) => $j->on('one.id', '=', 'users.id')->where('one.n', 1))->select('users.*')
            ->selectSub($keys()->leftJoin('key_prefs as p', fn ($j) => $j->on('p.email', '=', 'k.email')->on('p.key_name', '=', 'k.name'))
                ->selectRaw("GROUP_CONCAT(COALESCE(p.kind, '-') ORDER BY k.id)"), 'kinds')
            ->selectSub($keys()->join('key_stats as s', 's.key_name', '=', 'k.name')->selectRaw('MAX(s.last_seen_at)'), 'stat_seen_at')
            ->selectSub($keys()->selectRaw("GROUP_CONCAT(CONCAT(k.id, ':', k.name) ORDER BY k.id)"), 'key_list')
            ->selectSub($keys()->selectRaw('MIN(k.created_at)'), 'joined_at');
    }

    public static function find(string $email): ?User
    {
        return self::query()->where('users.email', $email)->first();
    }

    public static function filter(Builder $q, string $filter): Builder
    {
        $now = Time::now();
        if ($filter === 'all' || ! isset(self::FILTERS[$filter])) {
            return $q;
        }
        if ($filter === 'blocked') {
            return $q->where('users.active', 0)->where('users.revoked_reason', KeyPool::BLOCKED);
        }
        if ($filter === 'paused') {
            return $q->where('users.active', 0)->where('users.revoked_reason', KeyPool::PAUSED);
        }
        if ($filter === 'new') {   // доступ открыт, а ни один ключ ни разу не подключался
            return $q->where('users.active', 1)->where('users.role', '<>', 'admin')
                ->whereNotIn('users.email', self::seenTable()->havingRaw('MAX('.self::SEEN_SQL.') > ?', [self::NEVER])->select('k.email'));
        }
        $q->whereRaw("NOT (users.active = 0 AND COALESCE(users.revoked_reason, '') IN ('blocked', 'paused_by_admin'))")->where('users.role', '<>', 'admin')->where('users.subscription_exempt', $filter === 'free' ? 1 : 0);
        return match ($filter) {
            'paid' => $q->where('users.active', 1)->where('users.paid_until', '>', Time::db($now)),
            'soon' => $q->where('users.active', 1)->where('users.paid_until', '>', Time::db($now))->where('users.paid_until', '<=', Time::db($now->addDays(self::SOON_DAYS))),
            'trial' => $q->where('users.active', 1)->where('users.trial_until', '>', Time::db($now))->where(fn ($w) => $w->whereNull('users.paid_until')->orWhere('users.paid_until', '<=', Time::db($now))),
            'open' => $q->where('users.active', 1)->where(fn ($w) => $w->whereNull('users.trial_until')->orWhere('users.trial_until', '<=', Time::db($now)))->where(fn ($w) => $w->whereNull('users.paid_until')->orWhere('users.paid_until', '<=', Time::db($now))),
            'wait' => $q->where('users.active', 0)->where('users.revoked_reason', 'awaiting_payment'),
            'off' => $q->where('users.active', 0)->whereRaw("COALESCE(users.revoked_reason, '') <> 'awaiting_payment'"),
            default => $q,
        };
    }

    /** У кого есть ключ на этом сервере. */
    public static function onServer(Builder $q, int $cell): Builder
    {
        return $q->whereExists(fn ($e) => $e->from('users as c')->whereColumn('c.email', 'users.email')->where('c.cell', $cell)->where('c.active', 1));
    }

    private const NEVER = '1970-01-02 00:00:00';
    private const SEEN_SQL = "GREATEST(COALESCE(CAST(s.last_seen_at AS DATETIME), CAST('".self::NEVER."' AS DATETIME)), COALESCE(live.t, CAST('".self::NEVER."' AS DATETIME)))";

    /** Почта => последнее подключение, как его показывает seenAt(): key_stats и ответы самих серверов. */
    private static function seenTable(): \Illuminate\Database\Query\Builder
    {
        $live = [];
        foreach (Seen::all() as $name => $at) {
            $live[] = ['n' => (string) $name, 't' => $at];
        }
        $servers = DB::query()->fromRaw("JSON_TABLE(CAST(? AS JSON), '$[*]' COLUMNS (n VARCHAR(190) PATH '$.n', t DATETIME PATH '$.t')) as j", [json_encode($live)])->select('j.n', 'j.t');
        return DB::table('users as k')->whereRaw(self::alive('k'))->whereNotNull('k.email')
            ->leftJoin('key_stats as s', 's.key_name', '=', 'k.name')
            ->leftJoinSub($servers, 'live', fn ($j) => $j->whereRaw('live.n COLLATE utf8mb4_bin = k.name COLLATE utf8mb4_bin'))
            ->groupBy('k.email');
    }

    /** По последнему подключению. Кто не подключался ни разу - дольше всех. */
    public static function bySeen(Builder $q, bool $onlineFirst = true): Builder
    {
        $seen = self::seenTable()->selectRaw('k.email, MAX('.self::SEEN_SQL.') as at');
        $to = $onlineFirst ? 'desc' : 'asc';
        return $q->leftJoinSub($seen, 'seen', 'seen.email', '=', 'users.email')->orderBy('seen.at', $to)->orderBy('users.id', 'desc');
    }

    /** Поиск по почте, имени любого ключа человека, его названию и модели устройства. */
    public static function search(Builder $q, string $text): Builder
    {
        $like = '%'.addcslashes(trim($text), '%_\\').'%';
        return $q->where(fn ($w) => $w->where('users.email', 'like', $like)->orWhereExists(fn ($e) => $e->from('users as f')
            ->leftJoin('key_prefs as fp', fn ($j) => $j->on('fp.email', '=', 'f.email')->on('fp.key_name', '=', 'f.name'))
            ->whereColumn('f.email', 'users.email')->whereRaw(self::alive('f'))
            ->where(fn ($k) => $k->where('f.name', 'like', $like)->orWhere('fp.label', 'like', $like)->orWhere('fp.device', 'like', $like))));
    }

    /** Подписка словами: [главное, подробность, класс цвета]. */
    public static function subscription(User $u): array
    {
        $paid = $u->paid_until ? Time::parse($u->paid_until) : null;
        return match (UserResource::state($u)) {
            'suspended' => UserResource::blocked($u) ? ['Заблокирован', 'ключи не работают, войти нельзя', 'vp-bad']
                : (UserResource::paused($u) ? ['На паузе', self::pausedLeft($u), 'vp-warn'] : ['Отключён', UserResource::REASON[$u->revoked_reason ?? ''] ?? 'причина не записана', 'vp-muted']),
            'admin' => ['Суперадмин', 'подписка не нужна', 'vp-muted'],
            'exempt' => ['Навсегда', 'без оплаты', 'vp-muted'],
            'pending' => ['Без ключа', 'бесплатные дни ещё не включал', 'vp-muted'],
            'active' => ['До '.self::date($paid), 'осталось '.self::days(self::daysLeft($u)), self::soon($u) ? 'vp-warn' : 'vp-muted'],
            'free' => $u->trial_until ? ['Бесплатные дни', 'до '.self::date($u->trial_until), 'vp-muted'] : ['Бесплатно', 'ключ за регистрацию', 'vp-muted'],
            'unpaid' => ['Без срока', $paid ? 'срок кончился '.self::date($paid) : 'ключ работает, срок не задан', 'vp-muted'],
            default => ['Отключён', UserResource::REASON[$u->revoked_reason ?? ''] ?? 'причина не записана', 'vp-muted'],
        };
    }

    /** Сколько дней останется, когда паузу снимут. */
    private static function pausedLeft(User $u): string
    {
        $from = PersonSettings::pausedAt((string) $u->email);
        $until = $u->paid_until ?? $u->trial_until;
        $left = $from && $until ? (int) ceil($from->diffInDays(Time::parse($until), false)) : 0;
        return $u->subscription_exempt ? 'доступ навсегда' : ($left > 0 ? 'сохранено '.self::days($left) : 'ключи выключены');
    }

    /** Ключи человека, как их считает приложение. @return list<array> */
    private static function ownKeys(User $u): array
    {
        return app(\App\Services\Store::class)->keysByEmail((string) $u->email);
    }

    public static function keysUsed(User $u): int
    {
        return count(KeyPool::counted(self::ownKeys($u)));
    }

    public static function keyLimit(User $u): int
    {
        return (int) KeyPool::limitFor(false, self::ownKeys($u));
    }

    public static function daysLeft(User $u): int
    {
        return $u->paid_until ? max(0, (int) ceil(Time::now()->diffInDays(Time::parse($u->paid_until), false))) : 0;
    }

    public static function soon(User $u): bool
    {
        return UserResource::state($u) === 'active' && self::daysLeft($u) <= self::SOON_DAYS;
    }

    /** Луна - остаток подписки: полная, пока больше 30 дней, потом убывает. Рядом всегда есть текст. */
    public static function moon(?User $u, int $size = 28, ?string $state = null, float $lit = 1): HtmlString
    {
        $state ??= $u ? UserResource::state($u) : 'suspended';
        if ($u && $state === 'active') {
            $lit = max(.08, min(1, self::daysLeft($u) / 30));
        }
        $lit = in_array($state, ['active', 'admin', 'exempt', 'free', 'unpaid'], true) ? $lit : 0;
        $color = in_array($state, ['admin', 'exempt'], true) ? 'var(--vp-gold)' : 'var(--vp-moon)';
        $ring = $state === 'pending' ? 'stroke="var(--vp-gold)" stroke-dasharray="3 3"' : 'stroke="var(--vp-edge)"';
        $rx = round(abs(1 - 2 * $lit) * 12, 2);
        return new HtmlString("<svg width=\"{$size}\" height=\"{$size}\" viewBox=\"0 0 28 28\" aria-hidden=\"true\"><circle cx=\"14\" cy=\"14\" r=\"12\" fill=\"#24242c\" {$ring} stroke-width=\"1.5\"/>"
            .($lit > 0 ? "<path fill=\"{$color}\" d=\"M14 2A12 12 0 0 0 14 26A{$rx} 12 0 0 ".($lit > .5 ? 0 : 1).' 14 2Z"/>' : '').'</svg>');
    }

    /** «2 ключа: телефон, ноутбук» */
    public static function keys(User $u): string
    {
        $kinds = array_filter(explode(',', (string) $u->kinds), fn ($k) => $k !== '');
        $named = array_unique(array_filter(array_map(fn ($k) => self::KINDS[$k] ?? null, $kinds)));
        return KeyPool::count(count($kinds)).($named ? ': '.implode(', ', $named) : '');
    }

    /** Последнее подключение человека по любому его ключу (запись из query()). */
    public static function seenAt(User $u): ?string
    {
        return Seen::at($u->stat_seen_at, ...array_values(self::keyNames($u)));
    }

    /** Докуда человек дошёл: [сколько шагов из STAGES пройдено, как попал]. Отключённым и заблокированным шаги не нужны - null. */
    public static function path(User $u): ?array
    {
        $state = UserResource::state($u);
        if ($state === 'admin' || (! $u->active && $state !== 'pending')) {
            return null;
        }
        // ключ создан, если vampn назначил сервер или сам add прошёл без ошибки: доступ бывает открыт и раньше ключа
        $made = fn () => DB::table('jobs')->where('sub', 'add')->where('status', 'done')->where('exit_code', 0)->where('arg', 'like', addcslashes($u->name, '%_\\').' %')->exists();
        $stage = match (true) {
            ! $u->active => 1,
            (bool) self::seenAt($u) => 4,
            $u->cell || $made() => 3,
            default => 2,
        };
        $order = DB::table('orders')->where('email', $u->email)->whereIn('status', ['receipt_uploaded', 'verified'])->orderByDesc('id')->first();
        return [$stage, match (true) {
            (bool) $order => 'сам, '.($order->status === 'verified' ? 'оплатил ' : 'прислал чек за ').self::months((int) $order->months),
            $state === 'pending' => 'сам, пока без ключа',
            $state === 'free' => 'сам, бесплатно',
            default => 'доступ выдали вы',
        }];
    }

    /** Ключи человека (запись из query()): номер => имя; найденные поиском - первыми. @return array<int, string> */
    public static function keyNames(User $u, string $search = ''): array
    {
        $keys = [];
        foreach (array_filter(explode(',', (string) $u->key_list)) as $k) {
            [$id, $name] = explode(':', $k, 2) + [1 => ''];
            $keys[(int) $id] = $name;
        }
        if (($search = trim($search)) !== '') {
            $hit = array_filter($keys, fn (string $n) => mb_stripos($n, $search) !== false);
            $keys = $hit + $keys;
        }
        return $keys;
    }

    /** Карточка человека, открытая на этом ключе. */
    public static function keyUrl(int $id): string
    {
        return UserResource::getUrl('view', ['record' => $id]).'#key-'.$id;
    }

    /** Чем пользуются: своё название или тип, рядом модель, которую сообщило приложение. */
    public static function device(User $k): string
    {
        return implode(', ', array_filter([$k->label ?: (self::KINDS[$k->kind] ?? null), $k->device])) ?: 'устройство не выбрано';
    }

    /** Когда подключался: [текст, класс цвета]. */
    public static function seen(?string $at): array
    {
        if (! $at) {
            return ['ещё не подключался', 'vp-muted'];
        }
        $t = Time::parse($at);
        return $t >= Time::now()->subMinutes(self::ONLINE_MINUTES) ? ['сейчас в сети', 'vp-good'] : [$t->locale('ru')->diffForHumans(Time::now(), ['syntax' => \Carbon\CarbonInterface::DIFF_RELATIVE_TO_NOW]), 'vp-muted'];
    }

    public static function online(): int
    {
        $from = Time::db(Time::now()->subMinutes(self::ONLINE_MINUTES));
        $live = array_map('strval', array_keys(array_filter(Seen::all(), fn (string $at) => $at >= $from)));
        return DB::table('users as u')->leftJoin('key_stats as s', 's.key_name', '=', 'u.name')
            ->where(fn ($w) => $w->where('s.last_seen_at', '>=', $from)->orWhereIn('u.name', $live))->distinct()->count('u.email');
    }

    public static function date(mixed $at): string
    {
        $t = Time::parse($at)->setTimezone(config('vampn.admin_tz'))->locale('ru');
        return $t->isoFormat($t->year === Time::now()->year ? 'D MMMM' : 'D MMMM YYYY');
    }

    public static function days(int $n): string
    {
        return self::plural($n, 'день', 'дня', 'дней');
    }

    public static function months(int $n): string
    {
        return self::plural($n, 'месяц', 'месяца', 'месяцев');
    }

    public static function rub(int $n): string
    {
        return number_format($n, 0, ',', "\u{00A0}")."\u{00A0}₽";
    }

    public static function plural(int $n, string $one, string $few, string $many): string
    {
        $d = $n % 100 > 10 && $n % 100 < 20 ? 0 : $n % 10;
        return $n.' '.($d === 1 ? $one : ($d >= 2 && $d <= 4 ? $few : $many));
    }

    /** Открыт ли человеку доступ уже сейчас: тогда новый ключ получает его подписку. */
    public static function connected(?string $email): ?User
    {
        $u = $email ? self::find(mb_strtolower(trim($email))) : null;
        return $u && $u->active && in_array(UserResource::state($u), Subs::ALLOWED_STATES, true) ? $u : null;
    }
}
