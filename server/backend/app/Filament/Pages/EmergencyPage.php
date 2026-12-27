<?php

namespace App\Filament\Pages;

use App\Filament\Support\Admin;
use App\Services\AdminOps;
use App\Support\ApiError;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Forms\Components\Radio;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\TextInput;
use Filament\Pages\Page;
use Filament\Schemas\Components\Html;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;
use Illuminate\Support\HtmlString;

/**
 * Аварийный сервер - необязательная резервная ячейка на любом сервере с root-доступом (Debian 12/13, Ubuntu 22.04/24.04).
 * Подключить (пароль root или ключ ssh - не хранятся), проверить, отключить.
 */
class EmergencyPage extends Page
{
    protected static ?string $slug = 'emergency';
    protected static ?string $title = 'Аварийный сервер';
    protected static ?string $navigationLabel = 'Аварийный сервер';
    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedLifebuoy;
    protected static ?int $navigationSort = -10;

    public function getSubheading(): ?string
    {
        return 'Необязательный резерв: любой сервер, к которому есть root. Обычный путь - «Серверы», «Добавить сервер»; здесь подробности последнего подключения.';
    }

    public function content(Schema $schema): Schema
    {
        return $schema->components([
            Section::make('Состояние')->schema([Html::make(fn () => $this->statusHtml())]),
        ]);
    }

    private function statusHtml(): HtmlString
    {
        try {
            $s = Admin::ops()->emergency(Admin::by());
        } catch (ApiError $e) {
            return new HtmlString('<p style="color:#ff8a9b">vampn не ответил: '.e($e->getMessage()).'</p>');
        }
        $tz = config('vampn.admin_tz');
        $when = fn (?int $ts) => $ts ? \Carbon\CarbonImmutable::createFromTimestamp($ts)->setTimezone($tz)->format('d.m.Y H:i') : '-';
        $jobs = ['idle' => 'нет задач', 'queued' => 'в очереди', 'running' => 'идёт', 'ok' => 'готово', 'failed' => 'не вышло'];
        $rows = $s['connected'] ? [
            'адрес' => $s['host'].($s['ssh_port'] && $s['ssh_port'] !== 22 ? ' (ssh '.$s['ssh_port'].')' : ''),
            'система' => $s['os'] ?? '-',
            'файрвол' => $s['firewall'] ?? '-',
            'подключён' => $when($s['added']),
            'сейчас' => $s['active'] ? 'включён: люди идут через него' : 'в резерве',
            'скрипт vampn' => $s['script_current'] === null ? '-' : ($s['script_current'] ? 'актуальный' : 'старый: раздайте vampn на серверы'),
            'последняя проверка' => $s['last_test'] ? $when($s['last_test']['ts']).' · '.($s['last_test']['ok'] ? 'отвечает' : 'не отвечает')
                .($s['last_test']['message'] ? ' · '.$s['last_test']['message'] : '') : 'не было',
        ] : ['состояние' => 'не подключён'];
        $rows['задача'] = ($jobs[$s['job']['state']] ?? $s['job']['state']).($s['job']['kind'] ? ' ('.$s['job']['kind'].')' : '')
            .($s['job']['step'] ? ' · '.$s['job']['step'] : '').($s['job']['message'] ? ' · '.$s['job']['message'] : '');
        $html = '<div class="vp-row" style="align-items:center;margin-bottom:1rem"><div><div class="vp-kicker">аварийный сервер</div><div class="vp-title">'
            .($s['connected'] ? e($s['host']) : 'не подключён').'</div></div>'
            .'<span class="vp-tag" style="font-size:.8rem;padding:.2rem .7rem">'.($s['connected'] ? ($s['active'] ? 'включён' : 'в резерве') : 'нет').'</span></div>'
            .'<table class="vp-mini"><tbody>';
        foreach ($rows as $k => $v) {
            $html .= '<tr><td style="width:14rem" class="vp-muted">'.e($k).'</td><td>'.e($v).'</td></tr>';
        }
        return new HtmlString($html.'</tbody></table>');
    }

    protected function getHeaderActions(): array
    {
        return [
            Action::make('refresh')->label('Обновить')->icon(Heroicon::OutlinedArrowPath)->color('gray')->action(fn () => null),
            Action::make('test')->label('Проверить')->icon(Heroicon::OutlinedSignal)->color('gray')
                ->action(fn () => Admin::run('Проверка аварийного сервера', fn (AdminOps $ops, string $by) => $ops->emergencyTest($by))),
            Action::make('add')->label('Подключить сервер')->icon(Heroicon::OutlinedPlusCircle)->color('primary')
                ->modalHeading('Подключить аварийный сервер')
                ->modalDescription('Нужен root-доступ. Пароль или ключ уходят vampn напрямую и нигде не сохраняются; уже подключённые серверы останутся работать. Не больше 5 попыток за 10 минут.')
                ->schema([
                    TextInput::make('host')->label('IP сервера')->required()->maxLength(15)->placeholder('203.0.113.10'),
                    TextInput::make('port')->label('Порт ssh')->numeric()->minValue(1)->maxValue(65535)->default(22),
                    Radio::make('auth')->label('Вход')->options(['password' => 'пароль root', 'key' => 'ключ ssh (закрытый, без пароля)'])->default('password')->inline()->live(),
                    TextInput::make('password')->label('Пароль root')->password()->revealable()->autocomplete('off')
                        ->visible(fn (Get $get) => $get('auth') !== 'key')->required(fn (Get $get) => $get('auth') !== 'key'),
                    Textarea::make('key')->label('Закрытый ключ ssh')->rows(6)->placeholder('-----BEGIN OPENSSH PRIVATE KEY-----')
                        ->visible(fn (Get $get) => $get('auth') === 'key')->required(fn (Get $get) => $get('auth') === 'key'),
                ])->modalSubmitActionLabel('Подключить')
                ->action(fn (array $data) => Admin::run('Аварийный сервер '.$data['host'], fn (AdminOps $ops, string $by) => $ops->emergencyAdd($data['host'],
                    $data['port'] ? (int) $data['port'] : null, (string) (($data['auth'] ?? 'password') === 'key' ? $data['key'] : $data['password']), $by))),
            Action::make('del')->label('Отключить')->icon(Heroicon::OutlinedNoSymbol)->color('danger')
                ->requiresConfirmation()->modalHeading('Отключить аварийный сервер?')
                ->modalDescription('vampn перестанет им пользоваться; сам сервер у хостинга останется.')->modalSubmitActionLabel('Отключить')
                ->action(fn () => Admin::run('Аварийный сервер отключён', fn (AdminOps $ops, string $by) => $ops->emergencyDel($by))),
        ];
    }
}
