<?php

namespace App\Filament\Support;

use App\Filament\Resources\JobResource;
use App\Models\User;
use App\Services\AdminOps;
use App\Support\ApiError;
use App\Support\JobPending;
use App\Support\Settings;
use Closure;
use Filament\Actions\Action;
use Filament\Notifications\Notification;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\HtmlString;

/**
 * Веб-админка: действия суперадмина через AdminOps (те же правила, что у API приложений) и их итог на экране.
 * Долгая команда не держит страницу: через WAIT секунд она идёт дальше сама, вывод - в журнале заданий.
 */
final class Admin
{
    public const WAIT = 20;

    public static function ops(): AdminOps
    {
        return app(AdminOps::class)->patient(self::WAIT);
    }

    /** почта вошедшего суперадмина - видна в журнале заданий и в истории */
    public static function by(): string
    {
        return (string) auth()->user()?->email;
    }

    public static function jobUrl(?int $id): ?string
    {
        return $id ? JobResource::getUrl('view', ['record' => $id]) : null;
    }

    private static function jobAction(?int $id, string $label = 'вывод в журнале'): array
    {
        $url = self::jobUrl($id);
        return $url ? [Action::make('job')->label($label)->url($url)->openUrlInNewTab()->button()->color('gray')->size('sm')] : [];
    }

    /** Текст для уведомления: первые строки ответа (полностью - в журнале заданий). */
    public static function brief(?string $text, int $lines = 6, int $chars = 600): string
    {
        $text = trim((string) $text);
        if ($text === '') {
            return '';
        }
        $rows = preg_split('/\R/', $text);
        $out = implode("\n", array_slice($rows, 0, $lines));
        $out = mb_strlen($out) > $chars ? mb_substr($out, 0, $chars).'…' : $out;
        return count($rows) > $lines && ! str_ends_with($out, '…') ? $out."\n…" : $out;
    }

    /**
     * Выполнить действие и показать итог: успех - зелёное уведомление с ответом и ссылкой на задание, долгая команда -
     * «выполняется» со ссылкой, ошибка - красное (не исчезает само). $fn получает AdminOps и почту суперадмина.
     * Возвращает результат $fn или null, если не получилось.
     */
    public static function run(string $title, Closure $fn, ?Closure $describe = null): mixed
    {
        try {
            $res = $fn(self::ops(), self::by());
        } catch (JobPending $e) {
            Notification::make()->title($title.': выполняется')->warning()->persistent()
                ->body("Команда идёт дольше ".self::WAIT." с и продолжится сама (задание #{$e->jobId}). Итог появится в журнале заданий.")
                ->actions(self::jobAction($e->jobId))->send();
            return null;
        } catch (ApiError $e) {
            Notification::make()->title($title.': не получилось')->danger()->persistent()->body($e->getMessage())
                ->actions(self::jobAction($e->extra['job'] ?? null))->send();
            return null;
        }
        $res = is_array($res) ? $res : [];
        $body = $describe ? $describe($res) : self::describe($res);
        $ok = ($res['ok'] ?? true) !== false;
        Notification::make()->title($title)->body($body !== '' ? nl2br(e($body)) : null)->{$ok ? 'success' : 'warning'}()
            ->duration($ok ? 8000 : 'persistent')->actions(self::jobAction($res['job'] ?? null))->send();
        return $res;
    }

    /**
     * Одно действие для многих (массовые действия): каждый по отдельности, итог одним уведомлением.
     * $fn(AdminOps, почта суперадмина, элемент) - бросает ApiError, если не вышло.
     */
    public static function each(string $title, iterable $items, Closure $label, Closure $fn): void
    {
        [$ops, $by] = [self::ops(), self::by()];
        $done = [];
        $pending = [];
        $failed = [];
        foreach ($items as $item) {
            try {
                $fn($ops, $by, $item);
                $done[] = $label($item);
            } catch (JobPending) {
                $pending[] = $label($item);
            } catch (ApiError $e) {
                $failed[] = $label($item).': '.$e->getMessage();
            }
        }
        $lines = array_filter([
            $done ? 'готово ('.count($done).'): '.implode(', ', $done) : '',
            $pending ? 'выполняется, итог в журнале заданий: '.implode(', ', $pending) : '',
            $failed ? "не получилось:\n".implode("\n", $failed) : '',
        ]);
        $n = Notification::make()->title($title)->body(nl2br(e(implode("\n", $lines) ?: 'никого не выбрано')));
        ($failed ? $n->danger()->persistent() : ($pending ? $n->warning() : $n->success()))->send();
    }

    private static function describe(array $res): string
    {
        if (! empty($res['notes'])) {
            return implode('; ', $res['notes']);
        }
        if (! empty($res['note'])) {
            return (string) $res['note'];
        }
        if (! empty($res['summary'])) {
            return (string) $res['summary'];
        }
        return self::brief($res['text'] ?? '');
    }

    /** Вывод команды в окне: моноширинным текстом, с прокруткой. */
    public static function pre(?string $text, ?string $empty = null): HtmlString
    {
        $text = trim((string) $text);
        return new HtmlString('<div class="vp-pre">'.e($text !== '' ? $text : ($empty ?? '— пусто —')).'</div>');
    }

    /**
     * Вывод команды для окна «посмотреть» (состояние, люди ячейки, снимок): команда выполняется при открытии окна.
     * Ошибка или долгая команда - понятный текст и номер задания.
     */
    public static function output(Closure $fn, string $empty = 'vampn ничего не ответил'): HtmlString
    {
        try {
            $res = $fn(self::ops(), self::by());
        } catch (JobPending $e) {
            $url = e(self::jobUrl($e->jobId));
            return new HtmlString('<p class="vp-muted">Команда идёт дольше '.self::WAIT.' с. Итог появится в журнале: '
                ."<a class=\"vp-link\" href=\"{$url}\" target=\"_blank\">задание #{$e->jobId}</a>.</p>");
        } catch (ApiError $e) {
            $job = $e->extra['job'] ?? null;
            $link = $job ? ' <a class="vp-link" href="'.e(self::jobUrl($job)).'" target="_blank">задание #'.$job.'</a>' : '';
            return new HtmlString('<p style="color:#ff8a9b">vampn: '.e($e->getMessage()).'</p>'.$link);
        }
        $text = is_array($res) ? (string) ($res['text'] ?? '') : (string) $res;
        $job = is_array($res) ? ($res['job'] ?? null) : null;
        $link = $job ? '<p style="margin-top:.6rem"><a class="vp-link" style="margin:0" href="'.e(self::jobUrl($job)).'" target="_blank">задание #'.$job.' в журнале</a></p>' : '';
        return new HtmlString(self::pre($text, $empty)->toHtml().$link);
    }

    /** Серверы для выбора без обращения к vampn: окно открывается сразу. */
    public static function servers(): array
    {
        $known = array_column(Cache::get('vampn:cells', []), 'cell');
        $used = User::query()->where('active', 1)->whereNotNull('cell')->distinct()->pluck('cell')->all();
        $all = array_unique(array_filter(array_map('intval', [...$known, ...$used, Settings::int('new_key_cell')])));
        sort($all);
        return [0 => 'Самый свободный'] + array_combine($all, array_map(fn (int $n) => "Сервер {$n}", $all));
    }

    /** Ячейки для выбора: «ячейка 2 · 203.0.113.9 · людей 18 из 1000 · активна»; vampn не ответил - пусто. */
    public static function cellOptions(bool $auto = true, ?int $except = null): array
    {
        $opts = $auto ? [0 => 'автоматически: самая свободная живая ячейка'] : [];
        try {
            $cells = self::ops()->cellsCached(self::by());
        } catch (ApiError) {
            $cells = [];
        }
        foreach ($cells as $c) {
            if ($except !== null && $c['cell'] === $except) {
                continue;
            }
            $opts[$c['cell']] = sprintf('ячейка %d · %s · людей %d из %d · %s', $c['cell'], $c['ip'] ?? 'без адреса', $c['users'], $c['limit'], $c['state']);
        }
        return $opts;
    }
}
