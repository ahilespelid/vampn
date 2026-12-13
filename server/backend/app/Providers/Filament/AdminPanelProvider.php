<?php

namespace App\Providers\Filament;

use App\Filament\Auth\CodeLogin;
use App\Filament\Pages\Dashboard;
use Filament\Enums\ThemeMode;
use Filament\Http\Middleware\Authenticate;
use Filament\Http\Middleware\DisableBladeIconComponents;
use Filament\Http\Middleware\DispatchServingFilamentEvent;
use Filament\Panel;
use Filament\PanelProvider;
use Filament\Support\Colors\Color;
use Filament\Support\Facades\FilamentTimezone;
use Filament\View\PanelsRenderHook;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\View\Middleware\ShareErrorsFromSession;

/**
 * Веб-админка vampn: vamp.new.litewms.ru/admin. Вход по коду на почту, только суперадмин.
 * Оформление своё: ночь, кровь и золото, летучая лисица-вампир (рисунок свой, public/vampn/*.svg).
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
            ->brandLogo(fn () => asset('vampn/logo.svg'))
            ->brandLogoHeight('2.6rem')
            ->favicon(fn () => asset('vampn/mark.svg'))
            ->defaultThemeMode(ThemeMode::Dark)
            ->darkMode(true, true)
            ->font('Inter')
            ->colors([
                'primary' => Color::hex('#c41e3a'),
                'danger' => Color::hex('#e11d48'),
                'warning' => Color::hex('#d4a017'),
                'success' => Color::hex('#3fae7a'),
                'info' => Color::hex('#8b6cc4'),
                'gray' => Color::Stone,
            ])
            ->sidebarCollapsibleOnDesktop()
            ->maxContentWidth('full')
            ->navigationGroups(['Сервер', 'Люди и оплата'])
            ->renderHook(PanelsRenderHook::HEAD_END, fn () => view('filament.vampn-theme'))
            ->renderHook(PanelsRenderHook::BODY_END, fn () => view('filament.vampn-night'))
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
