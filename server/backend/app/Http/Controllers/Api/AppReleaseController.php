<?php

namespace App\Http\Controllers\Api;

use App\Support\ApiError;
use App\Support\Releases;
use Illuminate\Http\Request;

/**
 * Автообновление приложений: какая версия последняя и сам файл. Без входа: обновиться должно и приложение,
 * у которого кончилась сессия. Файл раздаёт этот сервер (берёт с vampn.ru и проверяет SHA-256).
 */
class AppReleaseController extends Base
{
    public function latest(Request $r, Releases $rel)
    {
        $platform = (string) $r->query('platform', '');
        if (! isset(Releases::PLATFORMS[$platform])) {
            throw ApiError::badRequest('platform: '.implode(', ', array_keys(Releases::PLATFORMS)));
        }
        $l = $rel->latest($platform, (string) $r->ip());
        if (! $l) {
            return ['platform' => $platform, 'version' => null];
        }
        return ['platform' => $platform] + $l + ['url' => url("/v1/app/download/{$l['tag']}/{$l['file']}")];
    }

    public function download(string $tag, string $file, Releases $rel)
    {
        $path = $rel->file($tag, $file);
        return response()->download($path, $file, [
            'Content-Type' => Releases::mime($file),
            'X-Content-SHA256' => (string) @file_get_contents("{$path}.sha256"),
            'Cache-Control' => 'public, max-age=86400, immutable',
        ]);
    }
}
