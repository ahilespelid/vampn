<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Выпуски приложений vampn для автообновления: сервер берёт их с сайта vampn.ru.
 * Что выпущено всем, написано в download/release.json (его меняет только server/site/release.ps1). Просто файл на сайте
 * никого не обновляет. Сервер отдаёт установщик, только если его размер и SHA-256 совпали с release.json.
 */
class Releases
{
    /**
     * платформа => [префикс выпуска, имя файла для приложения, имя файла на сайте, ключ в release.json, тип].
     * Имена для приложения не менять: установленные vampn сверяют их. На сайте пакет для Mac один на оба процессора.
     */
    public const PLATFORMS = [
        'android' => ['mobile-v', 'vampn-%s.apk', 'vampn-%s.apk', 'android', 'application/vnd.android.package-archive'],
        'windows' => ['desktop-v', 'vampn-setup-%s.exe', 'vampn-setup-%s.exe', 'windows', 'application/vnd.microsoft.portable-executable'],
        'macos-arm64' => ['desktop-v', 'vampn-%s-osx-arm64.pkg', 'vampn-%s.pkg', 'macos', 'application/octet-stream'],
        'macos-x64' => ['desktop-v', 'vampn-%s-osx-x64.pkg', 'vampn-%s.pkg', 'macos', 'application/octet-stream'],
    ];

    private const VERSION_RE = '/^\d{1,6}\.\d{1,6}\.\d{1,6}$/D';

    private const TAG_RE = '/^(?:mobile|desktop)-v(\d{1,6}\.\d{1,6}\.\d{1,6})$/D';

    private function site(): string
    {
        return rtrim((string) config('vampn.releases.url'), '/');
    }

    private function dir(): string
    {
        return rtrim((string) config('vampn.releases.dir'), '/');
    }

    private function http()
    {
        return Http::withHeaders(['User-Agent' => 'vampn-server'])->connectTimeout(10);
    }

    /** release.json сайта: ключ => {version, size, sha256, notes, published_at}. Файла нет - ничего не выпущено; сайт не ответил - последний удачный. */
    private function all(): array
    {
        $list = Cache::get('vampn.releases.site');
        if (is_array($list)) {
            return $list;
        }
        try {
            $res = $this->http()->timeout(20)->get("{$this->site()}/release.json");
            $raw = $res->status() === 404 ? [] : $res->throw()->json();
            if (! is_array($raw)) {
                throw new \UnexpectedValueException('release.json не разобрался');
            }
            $list = [];
            foreach ($raw as $key => $r) {
                if (! is_array($r) || ! preg_match(self::VERSION_RE, (string) ($r['version'] ?? ''))
                    || ! preg_match('/^[0-9a-f]{64}$/D', (string) ($r['sha256'] ?? '')) || (int) ($r['size'] ?? 0) <= 0) {
                    Log::warning("release.json: запись {$key} пропущена, в ней ошибка");
                    continue;
                }
                $list[$key] = ['version' => $r['version'], 'size' => (int) $r['size'], 'sha256' => $r['sha256'],
                    'notes' => (string) ($r['notes'] ?? ''), 'published_at' => $r['published_at'] ?? null];
            }
            Cache::put('vampn.releases.site', $list, (int) config('vampn.releases.cache_seconds'));
            Cache::forever('vampn.releases.site.last', $list);
            return $list;
        } catch (Throwable $e) {
            Log::warning('выпуски на сайте: '.$e->getMessage());
            $last = Cache::get('vampn.releases.site.last');
            if (is_array($last)) {
                Cache::put('vampn.releases.site', $last, 60);
                return $last;
            }
            throw ApiError::commandFailed('сервер не достучался до сайта с выпусками, повторите позже');
        }
    }

    /** Что выпущено для платформы: {version, tag, file, size, sha256, notes, published_at} или null. */
    public function latest(string $platform): ?array
    {
        [$prefix, $file, , $key] = self::PLATFORMS[$platform] ?? throw ApiError::badRequest('нет такой платформы');
        $r = $this->all()[$key] ?? null;
        if (! $r) {
            return null;
        }
        return ['version' => $r['version'], 'tag' => $prefix.$r['version'], 'file' => sprintf($file, $r['version'])] + $r;
    }

    /**
     * Путь к проверенному файлу выпуска; нет на диске - скачать с сайта и сверить размер и SHA-256.
     * Пока файл качается для другого запроса - ApiError 503 с Retry-After.
     */
    public function file(string $tag, string $file): string
    {
        $r = null;
        foreach (preg_match(self::TAG_RE, $tag) ? self::PLATFORMS : [] as $platform => [, , $source]) {
            $l = $this->latest($platform);
            if ($l && $l['tag'] === $tag && $l['file'] === $file) {
                $r = $l;
                $url = $this->site().'/'.sprintf($source, $l['version']);
                break;
            }
        }
        if (! $r) {
            throw ApiError::notFound('нет такого файла');
        }
        $sha = $r['sha256'];
        $path = "{$this->dir()}/{$tag}/{$file}";
        if (is_file($path) && @file_get_contents("{$path}.sha256") === $sha) {
            return $path;
        }
        $lock = Cache::lock("vampn.releases.get.{$tag}.{$file}", 900);
        if (! $lock->get()) {
            throw new ApiError(503, 'preparing', 'сервер готовит файл обновления, повторите через минуту', ['retry_after' => 30]);
        }
        try {
            File::ensureDirectoryExists(dirname($path), 0755);
            $tmp = "{$path}.part";
            @unlink($tmp);
            $this->http()->timeout(900)->sink($tmp)->get($url)->throw();
            $got = hash_file('sha256', $tmp);
            if ($got !== $sha || filesize($tmp) !== $r['size']) {
                @unlink($tmp);
                Log::error("выпуск {$tag}/{$file}: сумма не сошлась ({$got} вместо {$sha})");
                throw ApiError::commandFailed('файл обновления не прошёл проверку, обновление отложено');
            }
            rename($tmp, $path);
            file_put_contents("{$path}.sha256", $sha);
            $this->prune($tag);
            return $path;
        } catch (ApiError $e) {
            throw $e;
        } catch (Throwable $e) {
            Log::warning("выпуск {$tag}/{$file}: ".$e->getMessage());
            throw ApiError::commandFailed('сервер не смог скачать обновление с сайта, повторите позже');
        } finally {
            $lock->release();
        }
    }

    /** На диске - только два последних выпуска каждого вида (mobile, desktop). */
    private function prune(string $tag): void
    {
        $kind = explode('-v', $tag)[0];
        $dirs = [];
        foreach (glob("{$this->dir()}/{$kind}-v*", GLOB_ONLYDIR) ?: [] as $d) {
            if (preg_match(self::TAG_RE, basename($d), $m)) {
                $dirs[$m[1]] = $d;
            }
        }
        uksort($dirs, fn ($a, $b) => version_compare($b, $a));
        foreach (array_slice($dirs, 2) as $d) {
            File::deleteDirectory($d);
        }
    }

    public static function mime(string $file): string
    {
        foreach (self::PLATFORMS as [, $pattern, , , $mime]) {
            if (str_ends_with($file, substr($pattern, strrpos($pattern, '%s') + 2))) {
                return $mime;
            }
        }
        return 'application/octet-stream';
    }
}
