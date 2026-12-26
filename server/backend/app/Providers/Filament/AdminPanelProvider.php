<?php

namespace App\Providers\Filament;

use App\Filament\Auth\CodeLogin;
use App\Filament\Pages\Dashboard;
use App\Filament\Pages\EpigraphPage;
use App\Filament\Support\Tabs;
use Filament\Actions\Action;
use Filament\Enums\ThemeMode;
use Filament\FontProviders\LocalFontProvider;
use Filament\Http\Middleware\Authenticate;
use Filament\Http\Middleware\DisableBladeIconComponents;
use Filament\Http\Middleware\DispatchServingFilamentEvent;
use Filament\Navigation\NavigationBuilder;
use Filament\Panel;
use Filament\PanelProvider;
use Filament\Support\Colors\Color;
use Filament\Support\Facades\FilamentTimezone;
use Filament\Support\Icons\Heroicon;
use Filament\View\PanelsRenderHook;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Support\HtmlString;
use Illuminate\View\Middleware\ShareErrorsFromSession;

/**
 * Веб-админка vampn: vamp.new.litewms.ru/admin. Вход по коду на почту, только суперадмин.
 * Меню и вкладки - App\Filament\Support\Tabs, оформление - vampn-theme.blade.php; ночной город и заставка только на входе.
 */
class AdminPanelProvider extends PanelProvider
{
    public function panel(Panel $panel): Panel
    {
        FilamentTimezone::set(config('vampn.admin_tz', 'Europe/Moscow'));

        return $panel
            ->default()
            ->id('admin')
            ->path('admin')
            ->login(CodeLogin::class)
            ->brandName('vampn')
            ->brandLogo(fn () => new HtmlString('<span style="display:flex;align-items:center;gap:.7rem;height:100%"><img src="'.e(asset('vampn/icon.png')).'" alt="" style="height:100%"><b style="font-size:1.5rem;letter-spacing:.04em">vampn</b></span>'))
            ->brandLogoHeight('2.6rem')
            ->favicon(fn () => asset('vampn/favicon.png'))
            ->defaultThemeMode(ThemeMode::Dark)
            ->darkMode(true, true)
            ->font('IBM Plex Sans', url: fn () => asset('vampn/fonts/fonts.css'), provider: LocalFontProvider::class)
            ->colors([
                'primary' => Color::hex('#d11f41'),
                'danger' => Color::hex('#e11d48'),
                'warning' => Color::hex('#d4a017'),
                'success' => Color::hex('#3fae7a'),
                'info' => Color::hex('#8b6cc4'),
                'gray' => [50 => '#fdf8f0', 100 => '#f8ead2', 200 => '#eadbc8', 300 => '#d6c4b8', 400 => '#bda9a0', 500 => '#9a8480',
                    600 => '#7d4455', 700 => '#54293a', 800 => '#3a1a26', 900 => '#1b0710', 950 => '#0d0409'],
            ])
            ->topbar(false)
            ->breadcrumbs(false)
            ->globalSearch(false)
            ->sidebarWidth('15rem')
            ->maxContentWidth('full')
            ->navigation(fn (NavigationBuilder $menu) => Tabs::navigation($menu))
            ->userMenuItems([Action::make('epigraph')->label('Эпиграф')->icon(Heroicon::OutlinedBookOpen)->url(fn () => EpigraphPage::getUrl())])
            ->renderHook(PanelsRenderHook::HEAD_END, fn () => view('filament.vampn-theme'))
            ->renderHook(PanelsRenderHook::PAGE_START, fn (array $scopes) => Tabs::back($scopes))
            ->renderHook(PanelsRenderHook::PAGE_HEADER_WIDGETS_BEFORE, fn (array $scopes) => Tabs::render($scopes))
            ->renderHook(PanelsRenderHook::BODY_END, fn () => view('filament.vampn-night'), scopes: \App\Filament\Auth\CodeLogin::class)
            ->renderHook(PanelsRenderHook::SIMPLE_PAGE_START, fn () => view('filament.vampn-replay'), scopes: \App\Filament\Auth\CodeLogin::class)
            ->discoverResources(in: app_path('Filament/Resources'), for: 'App\Filament\Resources')
            ->discoverPages(in: app_path('Filament/Pages'), for: 'App\Filament\Pages')
            ->pages([Dashboard::class])
            ->discoverWidgets(in: app_path('Filament/Widgets'), for: 'App\Filament\Widgets')
            ->widgets([])
            ->middleware([
                EncryptCookies::class,
                AddQueuedCookiesToResponse::class,
                StartSession::class,
                ShareErrorsFromSession::class,
                PreventRequestForgery::class,
                SubstituteBindings::class,
                DisableBladeIconComponents::class,
                DispatchServingFilamentEvent::class,
            ])
            ->authMiddleware([Authenticate::class]);
    }
}
