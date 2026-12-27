<?php

namespace App\Filament\Pages;

use App\Filament\Support\Admin;
use App\Models\User;
use App\Services\AdminOps;
use App\Services\Countries;
use App\Support\ApiError;
use App\Support\Cells;
use App\Support\VampnArgs;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Forms\Components\Radio;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Filament\Pages\Page;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Support\Icons\Heroicon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\HtmlString;

/**
 * Наши серверы: сверху состояние одной фразой, ниже страны и серверы в них. Всё про один сервер - в его окне («Открыть»),
 * редкое - в сложенном «Для мастера». Ячейка в коде vampn - это сервер VPN.
 */
class CellsPage extends Page
{
    protected static ?string $slug = 'cells';
    protected static ?string $title = 'Серверы';
    protected static ?string $navigationLabel = 'Серверы';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedServerStack;
    protected static ?int $navigationSort = -30;

    protected string $view = 'filament.cells';

    /** сторож считает сервер живым, пока связь с ним свежее 5 минут (cell_live в скрипте vampn) */
    private const SILENT = 300;

    public ?string $loadError = null;

    private ?array $loaded = null;

    /** @return array<int, array> серверы из vampn cells со страной и состоянием (минута в кэше; «Обновить» - заново) */
    public function cells(): array
    {
        if ($this->loaded !== null) {
            return $this->loaded;
        }
        try {
            $rows = Admin::ops()->cellsCached(Admin::by());
            $this->loadError = null;
        } catch (ApiError $e) {
            $this->loadError = $e->getMessage();
            return $this->loaded = [];
        }
        $out = [];
        foreach (app(Countries::class)->mark($rows) as $c) {
            $out[(int) $c['cell']] = $c + ['label' => self::label($c), 'land' => self::land($c['country']), 'st' => self::health($c)];
        }
        return $this->loaded = $out;
    }

    /** Имя по умолчанию (vampn, vampn_2) человеку ничего не говорит - вместо него «Сервер 2». */
    public static function label(array $c): string
    {
        return preg_match('/^vampn(_\d+)?$/', (string) $c['name']) ? 'Сервер '.$c['cell'] : (string) $c['name'];
    }

    public static function land(?string $code): ?string
    {
        return $code ? (\Locale::getDisplayRegion('-'.$code, 'ru') ?: $code) : null;
    }

    /** @return array{kind: string, text: string, more: string} kind: ok | wait | bad | gone */
    public static function health(array $c): array
    {
        $state = mb_strtolower((string) $c['state']);
        if (str_contains($state, 'удал')) {
            return ['kind' => 'gone', 'text' => 'Сервера нет', 'more' => 'удалён у хостинга'];
        }
        if (str_contains($state, 'ошиб')) {
            return ['kind' => 'bad', 'text' => 'Не подключился', 'more' => 'откройте и нажмите «Продолжить»'];
        }
        if ($state !== 'активна') {
            return ['kind' => 'wait', 'text' => str_contains($state, 'созда') ? 'Подключается' : 'Состояние: '.$c['state'], 'more' => 'обычно до 10 минут'];
        }
        $age = preg_match('/^(\d+)s$/', (string) $c['handshake'], $m) ? (int) $m[1] : null;
        if ($age === null || $age >= self::SILENT) {
            return ['kind' => 'bad', 'text' => 'Не отвечает'.($age === null ? '' : ' '.self::span($age)), 'more' => 'vampn чинит его сам'];
        }
        return ['kind' => 'ok', 'text' => 'Работает', 'more' => 'был на связи '.self::span($age).' назад'];
    }

    private static function span(int $s): string
    {
        return match (true) {
            $s < 90 => "{$s} с",
            $s < 5400 => intdiv($s, 60).' мин',
            $s < 172800 => intdiv($s, 3600).' ч',
            default => intdiv($s, 86400).' дн',
        };
    }

    /** «1 сервер», «2 сервера», «5 серверов» */
    public static function plural(int $n, string $one, string $few, string $many): string
    {
        $d = $n % 100;
        $form = $d >= 11 && $d <= 14 ? $many : match ($n % 10) { 1 => $one, 2, 3, 4 => $few, default => $many };
        return "{$n} {$form}";
    }

    /** @return array<string, list<array>> страна => серверы; страна без названия - последней */
    public function lands(): array
    {
        $out = [];
        foreach ($this->cells() as $c) {
            if ($c['st']['kind'] !== 'gone') {
                $out[$c['land'] ?? ''][] = $c;
            }
        }
        uksort($out, fn (string $a, string $b) => [$a === '', $a] <=> [$b === '', $b]);
        return $out;
    }

    /** @return array{bad: bool, title: string, text: string, cell: ?int} состояние всех серверов одной фразой */
    public function summary(): array
    {
        $all = array_filter($this->cells(), fn (array $c) => $c['st']['kind'] !== 'gone');
        if ($this->loadError) {
            return ['bad' => true, 'title' => 'Состояние серверов неизвестно', 'cell' => null,
                'text' => 'vampn не ответил: '.$this->loadError.' Проверьте службу vampnjobs на главном сервере и нажмите «Обновить».'];
        }
        if (! $all) {
            return ['bad' => true, 'title' => 'Серверов ещё нет', 'text' => 'Нажмите «Добавить сервер»: подойдёт любой хостинг и любая страна.', 'cell' => null];
        }
        $bad = array_filter($all, fn (array $c) => $c['st']['kind'] === 'bad');
        $ok = count(array_filter($all, fn (array $c) => $c['st']['kind'] === 'ok'));
        $live = 'На связи '.self::plural($ok, 'сервер', 'сервера', 'серверов').' из '.count($all).'.';
        if ($bad) {
            $first = reset($bad);
            $names = implode(', ', array_map(fn (array $c) => $c['label'].($c['land'] ? ' ('.$c['land'].')' : ''), array_slice($bad, 0, 5))).(count($bad) > 5 ? ' и другие' : '');
            return ['bad' => true, 'title' => $ok === 0 ? 'Ни один сервер не отвечает' : (count($bad) === 1 ? 'Один сервер не отвечает' : 'Не отвечают: '.count($bad)),
                'text' => $names.'. '.$live.($ok ? ' Приложения сами переходят на рабочие.' : ' VPN у людей сейчас не работает.'), 'cell' => count($bad) === 1 ? (int) $first['cell'] : null];
        }
        if ($ok === 0) {
            return ['bad' => false, 'title' => 'Серверы ещё подключаются', 'text' => $live, 'cell' => null];
        }
        return ['bad' => false, 'title' => 'Всё работает', 'cell' => null,
            'text' => $live.($ok > 1 ? ' Запас есть, от вас ничего не нужно.' : ' Запаса нет: добавьте второй сервер, чтобы людям было куда перейти.')];
    }

    /** Что сейчас подключается: @return ?array{busy: bool, title: string, text: string} */
    public function progress(): ?array
    {
        if ($this->loadError) {
            return null;
        }
        return Cache::remember('vampn:cells:progress', 8, function () {
            try {
                $j = Admin::ops()->emergency(Admin::by())['job'];
                if (in_array($j['state'], ['queued', 'running'], true)) {
                    return ['busy' => true, 'title' => 'Подключаем ваш сервер', 'text' => $j['step'] ?? 'в очереди'];
                }
                if ($j['state'] === 'failed' && ($j['updated'] ?? 0) > time() - 86400) {
                    return ['busy' => false, 'title' => 'Ваш сервер не подключился', 'text' => $j['message'] ?? $j['step'] ?? 'причина в «Журнале»'];
                }
                $s = Admin::ops()->spawnStatus(Admin::by());
                if (in_array($s['state'], ['queued', 'running'], true)) {
                    return ['busy' => true, 'title' => 'Готовим арендованный сервер', 'text' => $s['detail'] ?: 'в очереди'];
                }
            } catch (ApiError) {
                // ход не узнали - список серверов от этого не страдает
            }
            return ['busy' => false, 'title' => '', 'text' => ''];
        });
    }

    public function refreshCells(): void
    {
        $this->forget();
        $this->cells();
    }

    private function forget(): void
    {
        Cache::forget('vampn:cells');
        Cache::forget('vampn:cells:progress');
        $this->loaded = null;
    }

    /** Команда с итогом в уведомлении; список после неё берётся заново. */
    private function go(string $title, \Closure $fn, ?\Closure $describe = null): void
    {
        Admin::run($title, $fn, $describe);
        $this->forget();
    }

    /** Сервер, для которого открыто окно; номер приходит из браузера, поэтому сверяется со списком. */
    private function cell(Action $action): array
    {
        return $this->cells()[(int) ($action->getArguments()['cell'] ?? 0)] ?? abort(404);
    }

    /** @return array<int, string> рабочие серверы для выбора */
    private function options(?int $except = null): array
    {
        $out = [];
        foreach ($this->cells() as $n => $c) {
            if ($n !== $except && $c['st']['kind'] !== 'gone') {
                $out[$n] = implode(', ', array_filter([$c['label'], $c['land'], 'людей '.$c['users'], $c['st']['kind'] === 'ok' ? null : mb_strtolower($c['st']['text'])]));
            }
        }
        return $out;
    }

    protected function getHeaderActions(): array
    {
        return [
            Action::make('refresh')->label('Обновить')->icon(Heroicon::OutlinedArrowPath)->color('gray')->action(fn () => $this->refreshCells()),
            Action::make('add')->label('Добавить сервер')->icon(Heroicon::OutlinedPlusCircle)->color('primary')->slideOver()->modalWidth('md')
                ->schema([
                    Radio::make('way')->hiddenLabel()->default('have')->live()->required()
                        ->options(['have' => 'У меня уже есть сервер', 'rent' => 'Арендовать автоматически'])
                        ->descriptions(['have' => 'Любая страна и любой хостинг. Нужны адрес и пароль root.', 'rent' => 'vampn сам выберет самый дешёвый в вашем кабинете Timeweb или OneDash. Деньги спишет хостинг.']),
                    TextInput::make('host')->label('Адрес сервера')->placeholder('203.0.113.10')->maxLength(15)
                        ->visible(fn (Get $get) => $get('way') !== 'rent')->required(fn (Get $get) => $get('way') !== 'rent'),
                    TextInput::make('password')->label('Пароль root')->password()->revealable()->autocomplete('off')
                        ->helperText('Нужен один раз и не сохраняется. Сервер должен быть чистым: Debian 12-13 или Ubuntu 22.04-24.04.')
                        ->visible(fn (Get $get) => $get('way') !== 'rent')->required(fn (Get $get) => $get('way') !== 'rent' && blank($get('key'))),
                    Section::make('Вход по ключу или другой порт')->collapsed()->compact()->visible(fn (Get $get) => $get('way') !== 'rent')->schema([
                        TextInput::make('port')->label('Порт ssh')->numeric()->minValue(1)->maxValue(65535)->default(22),
                        Textarea::make('key')->label('Закрытый ключ ssh вместо пароля')->rows(5)->live(onBlur: true)->placeholder('-----BEGIN OPENSSH PRIVATE KEY-----'),
                    ]),
                    Select::make('account')->label('Кабинет хостинга')->placeholder('Самый дешёвый')->options(fn () => self::accountOptions())
                        ->visible(fn (Get $get) => $get('way') === 'rent'),
                ])->modalSubmitActionLabel('Добавить')
                ->action(function (array $data) {
                    if ($data['way'] === 'rent') {
                        $this->go('Аренда сервера началась', fn (AdminOps $ops, string $by) => $ops->spawn($data['account'] ?? null, $by));
                        return;
                    }
                    $secret = filled($data['key'] ?? null) ? $data['key'] : $data['password'];
                    $this->go('Подключение сервера '.$data['host'], fn (AdminOps $ops, string $by) => $ops->emergencyAdd($data['host'],
                        filled($data['port'] ?? null) ? (int) $data['port'] : null, (string) $secret, $by));
                }),
        ];
    }

    /** Действия окна сервера и «Для мастера»: кнопок в шапке у них нет, их открывает страница. */
    protected function resolveActionFromMethod(string $name): ?Action
    {
        foreach ([...$this->serverActions(), ...$this->masterActions()] as $a) {
            if ($a->getName() === $name) {
                return $a;
            }
        }
        return parent::resolveActionFromMethod($name);
    }

    /** Окно «посмотреть» с выводом команды. */
    private static function look(string $name, string $heading, \Closure $content): Action
    {
        return Action::make($name)->modalHeading($heading)->modalWidth('4xl')->modalContent($content)->modalSubmitAction(false)->modalCancelActionLabel('Закрыть');
    }

    /** Команда для сервера с подтверждением. */
    private function ask(string $name, string $label, string $text, string $done, \Closure $fn, string $color = 'primary'): Action
    {
        return Action::make($name)->label($label)->color($color)->requiresConfirmation()
            ->modalHeading(fn (Action $action) => $label.': '.$this->cell($action)['label'].'?')
            ->modalDescription($text)->modalSubmitActionLabel($label)
            ->action(function (Action $action) use ($done, $fn) {
                $c = $this->cell($action);
                $this->go($done.': '.$c['label'], fn (AdminOps $ops, string $by) => $fn($ops, $by, (int) $c['cell']));
            });
    }

    /** @return list<Action> */
    private function serverActions(): array
    {
        return [
            Action::make('server')->slideOver()->modalWidth('md')->modalHeading(fn (Action $action) => $this->cell($action)['label'])
                ->modalContent(fn (Action $action) => view('filament.cell', ['c' => $this->cell($action)]))->modalSubmitAction(false)->modalCancelActionLabel('Закрыть'),
            self::look('test', 'Проверка сервера', fn (Action $action) => self::testView((int) $this->cell($action)['cell'])),
            self::look('status', 'Подробный отчёт', fn (Action $action) => Admin::output(fn (AdminOps $ops, string $by) => $ops->cellStatus((int) $this->cell($action)['cell'], $by))),
            Action::make('rename')->modalWidth('md')->modalHeading('Имя сервера')
                ->modalDescription('Его видят люди в приложении рядом со страной. Сервер у хостинга не переименовывается.')
                ->fillForm(fn (Action $action) => ['name' => $this->cell($action)['name']])
                ->schema([TextInput::make('name')->label('Имя')->required()->maxLength(32)->regex(Cells::CELL_NAME_RE)
                    ->helperText('Латинские буквы, цифры, точка, дефис и подчёркивание, до 32 знаков.')])
                ->modalSubmitActionLabel('Сохранить')
                ->action(function (Action $action, array $data) {
                    $n = (int) $this->cell($action)['cell'];
                    $this->go('Имя сохранено', fn (AdminOps $ops, string $by) => $ops->cellRename($n, (string) $data['name'], $by));
                }),
            Action::make('reboot')->modalWidth('md')->modalHeading(fn (Action $action) => 'Перезагрузить: '.$this->cell($action)['label'].'?')
                ->modalDescription('На минуту-две сервер пропадёт, приложения перейдут на другой.')
                ->schema([Toggle::make('hard')->label('Не отвечает совсем: выключить и включить питание')])->modalSubmitActionLabel('Перезагрузить')
                ->action(function (Action $action, array $data) {
                    $c = $this->cell($action);
                    $this->go('Перезагрузка: '.$c['label'], fn (AdminOps $ops, string $by) => $ops->cellReboot((int) $c['cell'], (bool) ($data['hard'] ?? false), $by));
                }),
            Action::make('rotate')->modalWidth('md')->modalHeading(fn (Action $action) => 'Сменить адрес: '.$this->cell($action)['label'].'?')
                ->modalDescription('Помогает, когда адрес заблокировали. Хостинг выдаст новый, людям уйдут новые ключи.')
                ->schema([Toggle::make('force')->label('Сменить, даже если лимит адресов на сегодня исчерпан')])->modalSubmitActionLabel('Сменить адрес')
                ->action(function (Action $action, array $data) {
                    $c = $this->cell($action);
                    $this->go('Смена адреса: '.$c['label'], fn (AdminOps $ops, string $by) => $ops->cellRotate((int) $c['cell'], (bool) ($data['force'] ?? false), $by));
                }),
            $this->ask('swap', 'Заменить сервер', 'vampn арендует новый сервер, это платно. Люди останутся те же и получат новые ключи. Старый арендованный сервер удалится, когда новый заработает; '
                .'не заработает - останется прежний.', 'Замена началась', fn (AdminOps $o, string $by, int $n) => $o->cellSwap($n, $by), 'danger'),
            $this->ask('swapAbort', 'Прервать замену', 'Прежний сервер останется в работе.', 'Замена прервана', fn (AdminOps $o, string $by, int $n) => $o->cellSwapAbort($n, $by)),
            $this->ask('resume', 'Продолжить подключение', 'Установка пойдёт дальше с того места, где остановилась.', 'Подключение продолжено', fn (AdminOps $o, string $by, int $n) => $o->cellResume($n, $by)),
            Action::make('move')->modalWidth('md')->modalHeading('Перевести людей')
                ->modalDescription('Основным станет ключ выбранного сервера. Прежний ключ останется запасным и продолжит работать.')
                ->schema(fn (Action $action) => [
                    Toggle::make('all')->label('Всех людей этого сервера')->default(true)->live(),
                    Select::make('names')->label('Кого')->multiple()->searchable()->options(fn () => $this->people((int) $this->cell($action)['cell']))
                        ->visible(fn (Get $get) => ! $get('all'))->required(fn (Get $get) => ! $get('all')),
                    Select::make('to')->label('Куда')->options(fn () => $this->options((int) $this->cell($action)['cell']))->required(),
                ])->modalSubmitActionLabel('Перевести')
                ->action(function (Action $action, array $data) {
                    $names = ! empty($data['all']) ? array_keys($this->people((int) $this->cell($action)['cell'])) : array_values($data['names']);
                    $to = (int) $data['to'];
                    // vampn берёт не больше 50 имён за раз
                    Admin::each('Перевод людей: '.count($names), array_chunk($names, VampnArgs::MOVE_MAX_NAMES), fn (array $part) => implode(', ', array_slice($part, 0, 3)).(count($part) > 3 ? ' и ещё '.(count($part) - 3) : ''),
                        fn (AdminOps $ops, string $by, array $part) => $ops->move($part, $to, $by));
                    $this->forget();
                }),
            $this->ask('resendall', 'Отправить ключи ещё раз', 'Каждому человеку этого сервера уйдёт письмо с его ключом. Ключ тот же. Займёт несколько минут.', 'Ключи отправлены',
                fn (AdminOps $o, string $by, int $n) => $o->cellCommand('resendall', $n, $by)),
            $this->ask('users', 'Применить список людей', 'Он применяется и сам, раз в минуту.', 'Список людей применён', fn (AdminOps $o, string $by, int $n) => $o->cellCommand('users', $n, $by)),
            $this->ask('sync', 'Взять адрес из хостинга', 'Нужно, если адрес поменяли в кабинете хостинга вручную.', 'Адрес взят из хостинга', fn (AdminOps $o, string $by, int $n) => $o->cellCommand('sync', $n, $by)),
            $this->ask('mailkey', 'Починить отправку писем', 'Нужно, если с этого сервера не уходят письма с ключами.', 'Отправка писем исправлена', fn (AdminOps $o, string $by, int $n) => $o->cellMailkey($n, $by)),
            $this->ask('delete', 'Убрать сервер', 'Люди сами переедут на другие серверы, ключи к ним у них уже есть. Арендованный через vampn сервер удалится у хостинга вместе с данными, вернуть его нельзя. '
                .'Сервер, который вы подключили сами, у хостинга останется. Если людям некуда переехать, vampn ничего не уберёт.', 'Сервер убран', fn (AdminOps $o, string $by, int $n) => $o->cellDel($n, $by), 'danger'),
        ];
    }

    /** @return array<string, string> люди, у которых этот сервер основной */
    private function people(int $cell): array
    {
        return User::query()->where('active', 1)->where('cell', $cell)->orderBy('name')->get(['name', 'email'])
            ->mapWithKeys(fn (User $u) => [$u->name => $u->email ? $u->email.' ('.$u->name.')' : $u->name])->all();
    }

    /** Редкое и техническое: [действие, что делает, надпись на кнопке]. */
    public function master(): array
    {
        $bots = array_filter($this->cells(), fn (array $c) => $c['bots']);
        return [
            ['rescue', 'Забрать тех, кто не на связи', 'Сначала покажет список, никого не трогая', 'Открыть'],
            ['bots', 'Боты Telegram', $bots ? 'Сейчас работают через: '.reset($bots)['label'] : 'Сейчас работают напрямую', 'Сменить'],
            ['peopleList', 'Кто на каком сервере', 'Полный список с последним подключением', 'Показать'],
            ['spawnStatus', 'Ход подключения и аренды', 'Журнал последней установки', 'Показать'],
            ['adopt', 'Подключить сервер, где vampn уже стоит', 'Если на нём выполнили vampn init', 'Подключить'],
            ['deploy', 'Обновить программу на серверах', 'vampn рассылает её и сам', 'Обновить'],
            ['usersAll', 'Применить список людей везде', 'Применяется и сам, раз в минуту', 'Применить'],
            ['mirrorAll', 'Копия данных со всех серверов', 'По ней восстанавливаются ключи', 'Сделать'],
            ['snapshot', 'Снимок настроек', 'Для разбора ошибок', 'Показать'],
        ];
    }

    /** @return list<Action> */
    private function masterActions(): array
    {
        $all = fn (string $name, string $label, string $text, string $done, \Closure $fn) => Action::make($name)->requiresConfirmation()->modalHeading($label.'?')
            ->modalDescription($text)->modalSubmitActionLabel($label)->action(fn () => $this->go($done, $fn));
        return [
            Action::make('rescue')->modalWidth('md')->modalHeading('Забрать тех, кто не на связи')
                ->modalDescription('Это люди, которые давно не подключались или чей сервер не отвечает. Их основным станет выбранный сервер.')
                ->schema([
                    Select::make('cell')->label('На какой сервер')->options(fn () => $this->options())->required(),
                    TextInput::make('hours')->label('Не на связи дольше, часов')->numeric()->minValue(1)->maxValue(720)->default(1),
                    Toggle::make('real')->label('Перевести сейчас')->helperText('Выключено - только покажет, кого это коснётся.'),
                ])->modalSubmitActionLabel('Выполнить')
                ->action(fn (array $data) => $this->go(! empty($data['real']) ? 'Люди переведены' : 'Кого перевели бы', fn (AdminOps $ops, string $by) => $ops->rescue((int) $data['cell'],
                    $data['hours'] ? (int) $data['hours'] : null, empty($data['real']), $by), fn (array $r) => Admin::brief($r['text'] ?? '', 14, 1500))),
            Action::make('bots')->modalWidth('md')->modalHeading('Через какой сервер работают боты')
                ->modalDescription('Если через выбранный сервер Telegram не откроется, всё вернётся как было.')
                ->schema([Select::make('cell')->label('Сервер')->options(fn () => $this->options())->required()])->modalSubmitActionLabel('Сменить')
                ->action(fn (array $data) => $this->go('Боты переведены', fn (AdminOps $ops, string $by) => $ops->botsSet((int) $data['cell'], $by))),
            self::look('peopleList', 'Кто на каком сервере', fn () => Admin::output(fn (AdminOps $ops, string $by) => $ops->cellsUsers($by))),
            self::look('spawnStatus', 'Ход подключения и аренды', fn () => self::spawnView()),
            Action::make('adopt')->modalWidth('md')->modalHeading('Подключить сервер, где vampn уже стоит')
                ->modalDescription('На сервере уже должна быть выполнена команда vampn init. Людей он не забирает.')
                ->schema([TextInput::make('ip')->label('Адрес сервера')->required()->maxLength(15)->placeholder('203.0.113.10')])->modalSubmitActionLabel('Подключить')
                ->action(fn (array $data) => $this->go('Подключение сервера '.$data['ip'], fn (AdminOps $ops, string $by) => $ops->adopt($data['ip'], null, false, $by))),
            $all('deploy', 'Обновить', 'Текущая программа vampn уйдёт на все серверы. Соединения людей не прервутся.', 'Программа разослана', fn (AdminOps $ops, string $by) => $ops->deploy($by)),
            $all('usersAll', 'Применить', 'Список людей применится на всех серверах сейчас.', 'Список людей применён везде', fn (AdminOps $ops, string $by) => $ops->cellCommand('users', 0, $by)),
            $all('mirrorAll', 'Сделать копию', 'Данные людей скопируются со всех серверов на главный.', 'Копия данных сделана', fn (AdminOps $ops, string $by) => $ops->cellCommand('mirror', 0, $by)),
            self::look('snapshot', 'Снимок настроек', fn () => Admin::output(fn (AdminOps $ops, string $by) => $ops->snapshot($by))),
        ];
    }

    /** Итог проверки сервера (vampn celltest): итог, по строке на проверку, адрес выхода и время. */
    private static function testView(int $n): HtmlString
    {
        try {
            $t = app(AdminOps::class)->cellTest($n, Admin::by());
        } catch (ApiError $e) {
            $job = $e->extra['job'] ?? null;
            $link = $job ? ' <a class="vp-link" href="'.e(Admin::jobUrl($job)).'" target="_blank">задание #'.$job.'</a>' : '';
            return new HtmlString('<p style="color:#ff8a9b">vampn: '.e($e->getMessage()).'</p>'.$link);
        }
        $rows = '';
        foreach ($t['checks'] as $c) {
            [$mark, $color] = $c['ok'] === true ? ['ок', '#8fe3b0'] : ($c['ok'] === false ? ['НЕТ', '#ff8a9b'] : ['·', 'rgba(240,220,205,.6)']);
            $rows .= '<tr><td style="padding:.4rem 1rem .4rem 0;white-space:nowrap;vertical-align:top">'.e($c['label']).'</td>'
                .'<td style="padding:.4rem 1rem .4rem 0;white-space:nowrap;vertical-align:top;font-weight:700;color:'.$color.'">'.$mark.'</td>'
                .'<td style="padding:.4rem 0;vertical-align:top">'.e($c['text']).'</td></tr>';
        }
        $when = $t['ts'] ? \Illuminate\Support\Carbon::createFromTimestamp($t['ts'], 'Europe/Moscow')->format('d.m H:i:s').' МСК' : '';
        $job = $t['job'] ?? null;
        return new HtmlString('<div class="vp-card"><p class="vp-title" style="font-size:1.25rem;color:'.($t['ok'] ? '#8fe3b0' : '#ff8a9b').'">'
            .($t['ok'] ? 'Сервер работает' : 'С сервером что-то не так').'</p>'
            .'<table style="width:100%;margin-top:.6rem;border-collapse:collapse">'.$rows.'</table>'
            .'<p class="vp-muted" style="margin-top:.8rem;font-size:.8rem">'.e(trim($when.($job ? ' · задание #'.$job : ''))).'</p></div>');
    }

    /** Кабинеты хостинга для выбора при аренде. */
    private static function accountOptions(): array
    {
        try {
            $acc = Admin::ops()->accounts(Admin::by());
        } catch (ApiError) {
            return [];
        }
        $out = [];
        foreach ($acc as $a) {
            $out[$a['name']] = $a['name'].' · '.$a['provider'].($a['balance'] !== null ? ' · '.number_format($a['balance'], 0, ',', ' ').' '.($a['currency'] ?? '') : '')
                .($a['status'] !== 'ok' ? ' · '.$a['status'] : '');
        }
        return $out;
    }

    private static function spawnView(): HtmlString
    {
        try {
            $s = Admin::ops()->spawnStatus(Admin::by());
        } catch (ApiError $e) {
            return new HtmlString('<p style="color:#ff8a9b">vampn: '.e($e->getMessage()).'</p>');
        }
        $state = ['none' => 'аренды не было', 'queued' => 'в очереди', 'running' => 'идёт', 'done' => 'готово', 'failed' => 'не вышло'][$s['state']] ?? $s['state'];
        return new HtmlString('<p class="vp-title" style="font-size:1.3rem">'.e($state).($s['detail'] ? ': '.e($s['detail']) : '').'</p>'
            .Admin::pre(implode("\n", $s['log']), 'журнал пуст')->toHtml());
    }
}
