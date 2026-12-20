<?php

namespace App\Filament\Pages;

use App\Filament\Support\Admin;
use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\Cells;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Actions\ActionGroup;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\TagsInput;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Filament\Pages\Page;
use Filament\Schemas\Components\Callout;
use Filament\Schemas\Components\EmbeddedTable;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Concerns\InteractsWithTable;
use Filament\Tables\Contracts\HasTable;
use Filament\Tables\Table;
use Illuminate\Support\HtmlString;

/**
 * Ячейки - серверы VPN: у каждой свои люди и ключи. Всё, что умеют приложения суперадмина: состояние, проверка целиком,
 * переименовать, смена IP, перезагрузка, применить список, копия данных, рассылка, ключ почты, замена сервера, убрать ячейку
 * насовсем (люди переезжают сами), боты; аренда, подключение сервера после vampn init, перенос людей, спасение отвалившихся,
 * снимок настроек, раздача скрипта.
 */
class CellsPage extends Page implements HasTable
{
    use InteractsWithTable;

    protected static ?string $slug = 'cells';
    protected static ?string $title = 'Ячейки';
    protected static ?string $navigationLabel = 'Ячейки';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedServerStack;
    protected static ?int $navigationSort = -30;

    public ?string $loadError = null;

    public function getSubheading(): ?string
    {
        return 'Серверы VPN. Сторож сам держит 2 живые ячейки и 1 запасную; здесь - ручное управление. Команды идут через журнал заданий.';
    }

    public function content(Schema $schema): Schema
    {
        return $schema->components([EmbeddedTable::make()]);
    }

    /** @return array<string, array> ячейки из vampn cells (минута в кэше; «обновить» - заново) */
    public function cells(): array
    {
        try {
            $rows = Admin::ops()->cellsCached(Admin::by());
            $this->loadError = null;
        } catch (ApiError $e) {
            $this->loadError = $e->getMessage();
            return [];
        }
        $out = [];
        foreach ($rows as $c) {
            $out[(string) $c['cell']] = $c;
        }
        return $out;
    }

    public static function stateColor(?string $s): string
    {
        $s = mb_strtolower((string) $s);
        return match (true) {
            str_contains($s, 'актив') || str_contains($s, 'работ') => 'success',
            str_contains($s, 'запас') || str_contains($s, 'готов') => 'info',
            str_contains($s, 'разв') || str_contains($s, 'замен') || str_contains($s, 'созд') => 'warning',
            default => 'danger',
        };
    }

    public function table(Table $table): Table
    {
        return $table
            ->records(fn () => $this->cells())
            ->paginated(false)
            ->columns([
                TextColumn::make('cell')->label('№')->weight('bold'),
                TextColumn::make('name')->label('имя'),
                TextColumn::make('ip')->label('IP')->placeholder('нет адреса')->copyable(),
                TextColumn::make('users')->label('людей')->formatStateUsing(fn ($state, array $record) => "{$record['users']} из {$record['limit']}"),
                TextColumn::make('handshake')->label('последнее рукопожатие')->placeholder('-')
                    ->formatStateUsing(fn ($state) => preg_match('/^(\d+)s$/', (string) $state, $m) ? self::ago((int) $m[1]) : $state),
                TextColumn::make('state')->label('состояние')->badge()->color(fn ($state) => self::stateColor($state)),
                IconColumn::make('bots')->label('боты tg')->boolean()->trueIcon(Heroicon::OutlinedPaperAirplane)->falseIcon(Heroicon::OutlinedMinus),
            ])
            ->emptyStateHeading(fn () => $this->loadError ? 'vampn не ответил' : 'Ячеек нет')
            ->emptyStateDescription(fn () => $this->loadError ? $this->loadError.' Проверьте службу vampnjobs на homeserv и нажмите «обновить».' : null)
            ->recordActions([
                ActionGroup::make(array_map(fn (array $g) => ActionGroup::make($g)->dropdown(false), self::cellGroups()))
                    ->label('управление')->icon(Heroicon::OutlinedAdjustmentsHorizontal)->button()->size('sm')->color('gray')->dropdownWidth('sm'),
            ]);
    }

    private static function ago(int $s): string
    {
        return match (true) {
            $s < 90 => "{$s} с назад",
            $s < 5400 => intdiv($s, 60).' мин назад',
            $s < 172800 => intdiv($s, 3600).' ч назад',
            default => intdiv($s, 86400).' дн назад',
        };
    }

    /** Окно «посмотреть» с выводом команды для ячейки. */
    private static function viewCmd(string $name, string $label, Heroicon $icon, string $heading, \Closure $fn): Action
    {
        return Action::make($name)->label($label)->icon($icon)
            ->modalHeading(fn (array $record) => $heading.' · ячейка '.$record['cell'])->modalWidth('4xl')
            ->modalContent(fn (array $record) => Admin::output(fn (AdminOps $ops, string $by) => $fn($ops, $by, (int) $record['cell'])))
            ->modalSubmitAction(false)->modalCancelActionLabel('закрыть');
    }

    /** Команда для ячейки с подтверждением. */
    private static function doCmd(string $name, string $label, Heroicon $icon, string $title, string $text, \Closure $fn, string $color = 'gray'): Action
    {
        return Action::make($name)->label($label)->icon($icon)->color($color)
            ->requiresConfirmation()->modalHeading(fn (array $record) => $label.' · ячейка '.$record['cell'].'?')
            ->modalDescription($text)->modalSubmitActionLabel($label)
            ->action(fn (array $record) => Admin::run($title.' · ячейка '.$record['cell'], fn (AdminOps $ops, string $by) => $fn($ops, $by, (int) $record['cell'])));
    }

    /** @return list<list<Action>> */
    public static function cellGroups(): array
    {
        return [
            [
                self::viewCmd('status', 'состояние', Heroicon::OutlinedSignal, 'Состояние', fn (AdminOps $o, string $by, int $n) => $o->cellStatus($n, $by)),
                Action::make('test')->label('проверить')->icon(Heroicon::OutlinedShieldCheck)
                    ->modalHeading(fn (array $record) => 'Проверка · ячейка '.$record['cell'].' ('.$record['name'].')')->modalWidth('3xl')
                    ->modalDescription('Адрес сервера с homeserv, туннель homeserv, сам VPN (временный ключ в ячейке и временный туннель с homeserv, потом всё убирается), кто из людей на связи. Обычно 10-30 секунд.')
                    ->modalContent(fn (array $record) => self::testView((int) $record['cell']))
                    ->modalSubmitAction(false)->modalCancelActionLabel('закрыть'),
                Action::make('rename')->label('переименовать')->icon(Heroicon::OutlinedPencilSquare)
                    ->modalHeading(fn (array $record) => 'Переименовать · ячейка '.$record['cell'])
                    ->modalDescription('Подпись ячейки в списках, админках и в выборе ячейки у ключа в приложениях. Сервер у хостинга не переименовывается.')
                    ->fillForm(fn (array $record) => ['name' => $record['name']])
                    ->schema([TextInput::make('name')->label('имя')->required()->maxLength(32)->regex(Cells::CELL_NAME_RE)
                        ->helperText('латиница, цифры, _ . -, до 32 знаков; не занятое другой ячейкой')])
                    ->modalSubmitActionLabel('переименовать')
                    ->action(fn (array $record, array $data) => Admin::run('Ячейка '.$record['cell'].' переименована',
                        fn (AdminOps $ops, string $by) => $ops->cellRename((int) $record['cell'], (string) $data['name'], $by)))
                    ->visible(fn (array $record) => (int) $record['cell'] >= 2),
                self::doCmd('users', 'применить список людей', Heroicon::OutlinedUserGroup, 'Список людей применён',
                    'users.conf применится на сервере ячейки сейчас (сам он применяется в течение минуты).', fn (AdminOps $o, string $by, int $n) => $o->cellCommand('users', $n, $by)),
                self::doCmd('mirror', 'копия данных с сервера', Heroicon::OutlinedCloudArrowDown, 'Копия данных снята',
                    'Скопировать данные пользователей с VPN-сервера ячейки на homeserv сейчас (по ней собираются ключи для рассылки).', fn (AdminOps $o, string $by, int $n) => $o->cellCommand('mirror', $n, $by)),
                self::doCmd('sync', 'подтянуть IP из хостинга', Heroicon::OutlinedArrowPathRoundedSquare, 'IP подтянут',
                    'Взять текущий IP сервера из кабинета хостинга и прописать его в туннель homeserv.', fn (AdminOps $o, string $by, int $n) => $o->cellCommand('sync', $n, $by)),
            ],
            [
                Action::make('rotate')->label('сменить IP')->icon(Heroicon::OutlinedGlobeAlt)->color('warning')
                    ->modalHeading(fn (array $record) => 'Сменить IP · ячейка '.$record['cell'])
                    ->modalDescription('Новый IP берётся у хостинга; людям ячейки после смены уходят новые ключи. Сторож делает это и сам, когда сервер недоступен.')
                    ->schema([Toggle::make('force')->label('принудительно: без резерва и пауз по лимиту')])->modalSubmitActionLabel('сменить IP')
                    ->action(fn (array $record, array $data) => Admin::run('Смена IP · ячейка '.$record['cell'],
                        fn (AdminOps $ops, string $by) => $ops->cellRotate((int) $record['cell'], (bool) ($data['force'] ?? false), $by))),
                Action::make('reboot')->label('перезагрузить сервер')->icon(Heroicon::OutlinedPower)->color('warning')
                    ->modalHeading(fn (array $record) => 'Перезагрузить сервер · ячейка '.$record['cell'])
                    ->modalDescription('Через API хостинга. VPN ячейки пропадёт на минуту-другую.')
                    ->schema([Toggle::make('hard')->label('жёстко: выключить и включить питание')])->modalSubmitActionLabel('перезагрузить')
                    ->action(fn (array $record, array $data) => Admin::run('Перезагрузка · ячейка '.$record['cell'],
                        fn (AdminOps $ops, string $by) => $ops->cellReboot((int) $record['cell'], (bool) ($data['hard'] ?? false), $by))),
            ],
            [
                self::doCmd('resendall', 'ключи людям ячейки заново', Heroicon::OutlinedPaperAirplane, 'Ключи ячейки отправлены',
                    'Каждому человеку ячейки - письмо с его ключом (тот же ключ). Займёт несколько минут.', fn (AdminOps $o, string $by, int $n) => $o->cellCommand('resendall', $n, $by)),
                self::doCmd('mailkey', 'прописать ключ почты', Heroicon::OutlinedKey, 'Ключ почты прописан',
                    'Лечит «relay failed ... Permission denied» при отправке ключей с сервера этой ячейки (ячейки 2 и дальше).', fn (AdminOps $o, string $by, int $n) => $o->cellMailkey($n, $by))
                    ->visible(fn (array $record) => (int) $record['cell'] >= 2),
                self::doCmd('bots', 'боты tg через эту ячейку', Heroicon::OutlinedPaperAirplane, 'Боты переведены',
                    'Выход Telegram для ботов homeserv пойдёт через эту ячейку; не выйдет - всё вернётся как было.', fn (AdminOps $o, string $by, int $n) => $o->botsSet($n, $by))
                    ->visible(fn (array $record) => ! $record['bots']),
            ],
            [
                self::doCmd('resume', 'продолжить развёртывание', Heroicon::OutlinedPlay, 'Развёртывание продолжено',
                    'Если аренда упала, а сервер остался - продолжить развёртывание на нём. Ход - в «ходе аренды».', fn (AdminOps $o, string $by, int $n) => $o->cellResume($n, $by))
                    ->visible(fn (array $record) => (int) $record['cell'] >= 2),
                self::doCmd('swap', 'заменить сервер', Heroicon::OutlinedArrowsRightLeft, 'Замена сервера начата',
                    'Будет арендован новый сервер, ячейка и её люди те же - им уйдут новые ключи; старый сервер удалится, когда новый заработает. Не выйдет - останется прежний.',
                    fn (AdminOps $o, string $by, int $n) => $o->cellSwap($n, $by), 'danger'),
                self::doCmd('swapAbort', 'прервать замену', Heroicon::OutlinedStop, 'Замена прервана',
                    'Остановить идущую замену сервера ячейки; прежний сервер остаётся в работе.', fn (AdminOps $o, string $by, int $n) => $o->cellSwapAbort($n, $by)),
                self::doCmd('delete', 'убрать насовсем', Heroicon::OutlinedTrash, 'Ячейка убрана',
                    'Люди ячейки сами переедут в самую свободную живую ячейку: ключ этой ячейки у них уже есть, он станет основным и уйдёт на почту, приложение получит новый список само. '
                    .'Боты Telegram, если ходят через неё, - туда же. Архив данных ячейки останется на homeserv, сервер у хостинга удалится (подключённый вручную - нет). '
                    .'Если переехать некуда, ячейка не уберётся.',
                    fn (AdminOps $o, string $by, int $n) => $o->cellDel($n, $by), 'danger')
                    ->visible(fn (array $record) => (int) $record['cell'] >= 2),
            ],
        ];
    }

    protected function getHeaderActions(): array
    {
        return [
            Action::make('refresh')->label('обновить')->icon(Heroicon::OutlinedArrowPath)->color('gray')
                ->action(function () {
                    try {
                        Admin::ops()->cellsCached(Admin::by(), fresh: true);
                    } catch (ApiError $e) {
                        $this->loadError = $e->getMessage();
                    }
                    $this->resetTable();
                }),
            Action::make('spawn')->label('арендовать сервер')->icon(Heroicon::OutlinedPlusCircle)->color('primary')
                ->modalHeading('Арендовать сервер под новую ячейку')
                ->modalDescription('vampn арендует самый дешёвый сервер в кабинете и развернёт ячейку (минут 5-10). Ход - «ход аренды».')
                ->schema([Select::make('account')->label('кабинет хостинга')->placeholder('по умолчанию (самый дешёвый из добавленных)')
                    ->options(fn () => self::accountOptions())])
                ->modalSubmitActionLabel('арендовать')
                ->action(fn (array $data) => Admin::run('Аренда сервера', fn (AdminOps $ops, string $by) => $ops->spawn($data['account'] ?? null, $by))),
            ActionGroup::make([
                ActionGroup::make([
                    Action::make('spawnStatus')->label('ход аренды и замены')->icon(Heroicon::OutlinedClock)
                        ->modalHeading('Ход аренды и замены сервера')->modalWidth('4xl')
                        ->modalContent(fn () => self::spawnView())->modalSubmitAction(false)->modalCancelActionLabel('закрыть'),
                    Action::make('people')->label('люди по ячейкам')->icon(Heroicon::OutlinedUsers)
                        ->modalHeading('Люди по ячейкам (vampn list)')->modalWidth('5xl')
                        ->modalContent(fn () => Admin::output(fn (AdminOps $ops, string $by) => $ops->cellsUsers($by)))
                        ->modalSubmitAction(false)->modalCancelActionLabel('закрыть'),
                    Action::make('bots')->label('через какую ячейку боты')->icon(Heroicon::OutlinedPaperAirplane)
                        ->modalHeading('Выход Telegram для ботов homeserv')
                        ->modalContent(fn () => Admin::output(fn (AdminOps $ops, string $by) => $ops->bots($by)))
                        ->modalSubmitAction(false)->modalCancelActionLabel('закрыть'),
                ])->dropdown(false),
                ActionGroup::make([
                    Action::make('move')->label('перенести людей')->icon(Heroicon::OutlinedArrowsRightLeft)
                        ->modalHeading('Перенести людей в ячейку')
                        ->schema([
                            Callout::make('Каждому уйдёт новый ключ, старый перестанет работать.')->warning(),
                            TagsInput::make('names')->label('кого (имена ключей)')->required()->placeholder('имя и Enter')
                                ->suggestions(fn () => \App\Models\User::query()->where('active', 1)->orderBy('name')->pluck('name')->all()),
                            Select::make('cell')->label('куда')->options(fn () => Admin::cellOptions(auto: false))->required(),
                        ])->modalSubmitActionLabel('перенести')
                        ->action(fn (array $data) => Admin::run('Перенос в ячейку '.$data['cell'], fn (AdminOps $ops, string $by) => $ops->move(array_values($data['names']), (int) $data['cell'], $by))),
                    Action::make('rescue')->label('спасти отвалившихся')->icon(Heroicon::OutlinedLifebuoy)
                        ->modalHeading('Спасти отвалившихся')
                        ->modalDescription('Отвалившийся - нет рукопожатия дольше N часов, ни разу не подключался или его ячейка не отвечает. Их переносит в выбранную ячейку с новыми ключами.')
                        ->schema([
                            Select::make('cell')->label('в какую ячейку')->options(fn () => Admin::cellOptions(auto: false))->required(),
                            TextInput::make('hours')->label('без рукопожатия дольше, часов')->numeric()->minValue(1)->maxValue(720)->default(1),
                            Toggle::make('real')->label('перенести по-настоящему (выключено - только показать, кого)')->live(),
                        ])
                        ->modalSubmitActionLabel('выполнить')
                        ->action(fn (array $data) => Admin::run(! empty($data['real']) ? 'Спасение отвалившихся' : 'Кого перенесли бы', fn (AdminOps $ops, string $by) => $ops->rescue((int) $data['cell'],
                            $data['hours'] ? (int) $data['hours'] : null, empty($data['real']), $by), fn (array $r) => Admin::brief($r['text'] ?? '', 14, 1500))),
                    Action::make('adopt')->label('подключить свой сервер')->icon(Heroicon::OutlinedServer)
                        ->modalHeading('Подключить сервер, на котором сделан vampn init')
                        ->modalDescription('Сервер станет ячейкой. По умолчанию людей не переносит; можно сразу забрать в неё отвалившихся (им уйдут новые ключи).')
                        ->schema([
                            TextInput::make('ip')->label('IP сервера')->required()->maxLength(15)->placeholder('203.0.113.10'),
                            Toggle::make('rescue')->label('сразу забрать отвалившихся из всех ячеек')->live(),
                            TextInput::make('hours')->label('без рукопожатия дольше, часов')->numeric()->minValue(1)->maxValue(720)->default(1)
                                ->visible(fn (Get $get) => (bool) $get('rescue')),
                        ])->modalSubmitActionLabel('подключить')
                        ->action(fn (array $data) => Admin::run('Подключение сервера '.$data['ip'], fn (AdminOps $ops, string $by) => $ops->adopt($data['ip'],
                            ! empty($data['rescue']) && $data['hours'] ? (int) $data['hours'] : null, ! empty($data['rescue']), $by))),
                ])->dropdown(false),
                ActionGroup::make([
                    Action::make('mirrorAll')->label('копия данных со всех серверов')->icon(Heroicon::OutlinedCloudArrowDown)
                        ->requiresConfirmation()->modalDescription('Скопировать данные пользователей со всех VPN-серверов сейчас.')
                        ->action(fn () => Admin::run('Копия данных со всех серверов', fn (AdminOps $ops, string $by) => $ops->cellCommand('mirror', 0, $by))),
                    Action::make('usersAll')->label('применить список людей везде')->icon(Heroicon::OutlinedUserGroup)
                        ->requiresConfirmation()->modalDescription('users.conf применится во всех ячейках сейчас.')
                        ->action(fn () => Admin::run('Список людей применён везде', fn (AdminOps $ops, string $by) => $ops->cellCommand('users', 0, $by))),
                    Action::make('deploy')->label('раздать vampn на серверы')->icon(Heroicon::OutlinedArrowUpTray)
                        ->requiresConfirmation()->modalDescription('Отправить текущий скрипт vampn на все VPN-серверы и аварийный (сторож делает это и сам, когда скрипт меняется).')
                        ->action(fn () => Admin::run('Раздача vampn', fn (AdminOps $ops, string $by) => $ops->deploy($by))),
                    Action::make('snapshot')->label('снимок настроек')->icon(Heroicon::OutlinedCamera)
                        ->modalHeading('Снимок настроек vampn')
                        ->modalContent(fn () => Admin::output(fn (AdminOps $ops, string $by) => $ops->snapshot($by)))
                        ->modalSubmitAction(false)->modalCancelActionLabel('закрыть'),
                ])->dropdown(false),
            ])->label('инструменты')->icon(Heroicon::OutlinedWrenchScrewdriver)->button()->color('gray')->dropdownWidth('sm'),
        ];
    }

    /** Итог проверки ячейки (vampn celltest): итог, по строке на проверку, адрес выхода и время. */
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
            .($t['ok'] ? 'Ячейка работает' : 'У ячейки беда').'</p>'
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
