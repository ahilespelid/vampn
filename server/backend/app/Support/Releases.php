<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Выпуски приложений vampn на GitHub для автообновления.
 * Android - тег mobile-vX.Y.Z, файл vampn-X.Y.Z.apk; desktop - тег desktop-vX.Y.Z, установщики Windows и macOS.
 * Рядом в выпуске SHA256SUMS: сервер отдаёт файл, только если его сумма совпала.
 */
class Releases
{
    /** платформа => [префикс тега, имя файла по версии, тип] */
    public const PLATFORMS = [
        'android' => ['mobile-v', 'vampn-%s.apk', 'application/vnd.android.package-archive'],
        'windows' => ['desktop-v', 'vampn-setup-%s.exe', 'application/vnd.microsoft.portable-executable'],
        'macos-arm64' => ['desktop-v', 'vampn-%s-osx-arm64.pkg', 'application/octet-stream'],
        'macos-x64' => ['desktop-v', 'vampn-%s-osx-x64.pkg', 'application/octet-stream'],
    ];

    public const TAG_RE = '/^(mobile|desktop)-v(\d{1,6}\.\d{1,6}\.\d{1,6})$/';

    public const FILE_RE = '/^vampn[A-Za-z0-9._-]{1,80}\.(apk|exe|pkg|zip)$/';

    private function repo(): string
    {
        return (string) config('vampn.releases.repo');
    }

    private function dir(): string
    {
        return rtrim((string) config('vampn.releases.dir'), '/');
    }

    private function http()
    {
        return Http::withHeaders(['User-Agent' => 'vampn-server', 'Accept' => 'application/vnd.github+json'])->connectTimeout(10);
    }

    /** Список выпусков (без черновиков и предварительных); GitHub не ответил - последний удачный список. */
    public function all(): array
    {
        $ttl = (int) config('vampn.releases.cache_seconds');
        $list = Cache::get('vampn.releases.list');
        if (is_array($list)) {
            return $list;
        }
        try {
            $raw = $this->http()->timeout(20)->get("https://api.github.com/repos/{$this->repo()}/releases", ['per_page' => 50])->throw()->json();
            $list = [];
            foreach (is_array($raw) ? $raw : [] as $r) {
                if (! empty($r['draft']) || ! empty($r['prerelease']) || ! preg_match(self::TAG_RE, (string) ($r['tag_name'] ?? ''))) {
                    continue;
                }
                $assets = [];
                foreach ($r['assets'] ?? [] as $a) {
                    $assets[(string) $a['name']] = ['size' => (int) ($a['size'] ?? 0), 'url' => (string) ($a['browser_download_url'] ?? ''),
                        'digest' => (string) ($a['digest'] ?? '')];
                }
                $list[] = ['tag' => $r['tag_name'], 'notes' => (string) ($r['body'] ?? ''), 'published_at' => $r['published_at'] ?? null, 'assets' => $assets];
            }
            Cache::put('vampn.releases.list', $list, $ttl);
            Cache::forever('vampn.releases.last', $list);
            return $list;
        } catch (Throwable $e) {
            Log::warning('выпуски GitHub: '.$e->getMessage());
            $last = Cache::get('vampn.releases.last');
            if (is_array($last)) {
                Cache::put('vampn.releases.list', $last, 60);
                return $last;
            }
            throw ApiError::commandFailed('сервер не достучался до выпусков на GitHub, повторите позже');
        }
    }

    public static function version(string $tag): ?string
    {
        return preg_match(self::TAG_RE, $tag, $m) ? $m[2] : null;
    }

    /** Самый новый выпуск для платформы: {version, tag, file, size, sha256, notes, published_at} или null. */
    public function latest(string $platform): ?array
    {
        [$prefix, $pattern] = self::PLATFORMS[$platform] ?? throw ApiError::badRequest('нет такой платформы');
        $best = null;
        foreach ($this->all() as $r) {
            if (! str_starts_with($r['tag'], $prefix)) {
                continue;
            }
            $v = self::version($r['tag']);
            $file = sprintf($pattern, $v);
            if (! isset($r['assets'][$file], $r['assets']['SHA256SUMS'])) {
                continue;
            }
            if ($best === null || version_compare($v, $best['version'], '>')) {
                $best = ['version' => $v, 'tag' => $r['tag'], 'file' => $file, 'size' => $r['assets'][$file]['size'],
                    'notes' => $r['notes'], 'published_at' => $r['published_at']];
            }
        }
        if ($best === null) {
            return null;
        }
        $best['sha256'] = $this->sums($best['tag'])[$best['file']] ?? null;
        return $best['sha256'] ? $best : null;
    }

    private function release(string $tag): ?array
    {
        foreach ($this->all() as $r) {
            if ($r['tag'] === $tag) {
                return $r;
            }
        }
        return null;
    }

    /** SHA256SUMS выпуска: имя файла => сумма (выпуск не меняется, хранится насовсем). */
    public function sums(string $tag): array
    {
        $cached = Cache::get("vampn.releases.sums.{$tag}");
        if (is_array($cached)) {
            return $cached;
        }
        $r = $this->release($tag);
        $url = $r['assets']['SHA256SUMS']['url'] ?? null;
        if (! $url) {
            return [];
        }
        try {
            $text = $this->http()->timeout(20)->get($url)->throw()->body();
        } catch (Throwable $e) {
            Log::warning("SHA256SUMS {$tag}: ".$e->getMessage());
            return [];
        }
        $out = [];
        foreach (preg_split('/\R/', $text) ?: [] as $line) {
            if (preg_match('/^([0-9a-f]{64})\s+\*?(\S+)$/i', trim($line), $m)) {
                $out[$m[2]] = strtolower($m[1]);
            }
        }
        Cache::forever("vampn.releases.sums.{$tag}", $out);
        return $out;
    }

    /**
     * Путь к проверенному файлу выпуска; нет на диске - скачать с GitHub и сверить SHA-256 (и размер, и digest от GitHub).
     * Пока файл качается для другого запроса - ApiError 503 с Retry-After.
     */
    public function file(string $tag, string $file): string
    {
        if (! preg_match(self::TAG_RE, $tag) || ! preg_match(self::FILE_RE, $file)) {
            throw ApiError::notFound('нет такого файла');
        }
        $r = $this->release($tag);
        $asset = $r['assets'][$file] ?? null;
        $sha = $this->sums($tag)[$file] ?? null;
        if (! $asset || ! $sha) {
            throw ApiError::notFound('нет такого файла');
        }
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
            $this->http()->timeout(900)->sink($tmp)->get($asset['url'])->throw();
            $got = hash_file('sha256', $tmp);
            $digest = str_starts_with($asset['digest'], 'sha256:') ? strtolower(substr($asset['digest'], 7)) : null;
            if ($got !== $sha || ($digest && $digest !== $sha) || ($asset['size'] && filesize($tmp) !== $asset['size'])) {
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
            throw ApiError::commandFailed('сервер не смог скачать обновление с GitHub, повторите позже');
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
            $v = self::version(basename($d));
            if ($v !== null) {
                $dirs[$v] = $d;
            }
        }
        uksort($dirs, fn ($a, $b) => version_compare($b, $a));
        foreach (array_slice($dirs, 2) as $d) {
            File::deleteDirectory($d);
        }
    }

    public static function mime(string $file): string
    {
        foreach (self::PLATFORMS as [, $pattern, $mime]) {
            $suffix = substr($pattern, strrpos($pattern, '%s') + 2);
            if (str_ends_with($file, $suffix)) {
                return $mime;
            }
        }
        return 'application/octet-stream';
    }
}
