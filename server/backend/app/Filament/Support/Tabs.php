<?php

namespace App\Filament\Support;

use App\Filament\Pages;
use App\Filament\Resources;
use App\Models\Order;
use Filament\Navigation\NavigationBuilder;
use Filament\Navigation\NavigationItem;
use Filament\Resources\Pages\ViewRecord;
use Filament\Resources\Resource;
use Livewire\Livewire;

use function Filament\Support\original_request;

/** Меню админки: шесть разделов. Страницы одного раздела видны вкладками под заголовком, адреса у них прежние. */
final class Tabs
{
    /** раздел => список [страница или ресурс, подпись вкладки, что добавить к адресу] */
    public static function sections(): array
    {
        return [
            'Обзор' => [[Pages\Dashboard::class, 'Обзор', []]],
            'Подключение и ключи' => [[Pages\ConnectPage::class, 'Подключение', []]],
            'Люди' => [[Pages\PeoplePage::class, 'Люди', []], [Resources\UserResource::class, 'Все ключи', []]],
            'Оплаты' => [
                [Resources\OrderResource::class, 'На проверке', ['show' => 'check']],
                [Resources\OrderResource::class, 'Все оплаты', ['show' => 'all']],
                [Resources\PaymentMethodResource::class, 'Реквизиты', []],
            ],
            'Серверы' => [
                [Pages\CellsPage::class, 'Наши серверы', []],
                [Pages\OwnCellsPage::class, 'Серверы людей', []],
                [Pages\EmergencyPage::class, 'Аварийный', []],
                [Pages\HostingPage::class, 'Хостинг', []],
            ],
            'Журнал' => [
                [Resources\JobResource::class, 'Задания', []],
                [Resources\VoteRoundResource::class, 'Просьбы людей', []],
                [Resources\VpnTestResource::class, 'Тесты VPN', []],
            ],
        ];
    }

    public static function navigation(NavigationBuilder $menu): NavigationBuilder
    {
        $items = [];
        foreach (self::sections() as $name => $tabs) {
            $routes = array_map(fn (array $t) => $t[0]::getNavigationItemActiveRoutePattern(), $tabs);
            $item = NavigationItem::make($name)->url(self::url($tabs[0]))->activeWhen(fn () => original_request()->routeIs($routes));
            $items[] = $name === 'Оплаты' ? $item->badge(fn () => self::checks() ?: null) : $item;
        }
        return $menu->items($items);
    }

    /** Чеков ждёт проверки. */
    public static function checks(): int
    {
        return Order::query()->where('status', 'receipt_uploaded')->count();
    }

    /** Вкладки раздела; $scopes - класс открытой страницы и её ресурса. */
    public static function render(array $scopes): string
    {
        if (is_subclass_of($scopes[0] ?? '', ViewRecord::class)) {
            return '';
        }
        $show = Livewire::current()->show ?? null;
        foreach (self::sections() as $name => $tabs) {
            if (count($tabs) > 1 && array_intersect($scopes, array_column($tabs, 0))) {
                return view('filament.tabs', ['name' => $name, 'tabs' => array_map(fn (array $t) => ['label' => $t[1], 'url' => self::url($t),
                    'active' => in_array($t[0], $scopes, true) && (! $t[2] || $t[2]['show'] === $show)], $tabs)])->render();
            }
        }
        return '';
    }

    /** «Назад» над карточкой: к списку, из которого она открыта. */
    public static function back(array $scopes): string
    {
        if (! is_subclass_of($scopes[0] ?? '', ViewRecord::class)) {
            return '';
        }
        foreach (self::sections() as $name => $tabs) {
            foreach ($tabs as $t) {
                if (in_array($t[0], $scopes, true)) {
                    // карточка человека относится к «Людям», остальные - к своей вкладке
                    $to = $name === 'Люди' ? $tabs[0] : $t;
                    return '<div><a class="vp-back" href="'.e(self::url($to)).'">Назад: '.e($to[1]).'</a></div>';
                }
            }
        }
        return '';
    }

    private static function url(array $tab): string
    {
        return is_subclass_of($tab[0], Resource::class) ? $tab[0]::getUrl('index', $tab[2]) : $tab[0]::getUrl($tab[2]);
    }
}
