<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Push в приложение. driver=null - не отправлять (как прежняя заглушка); driver=expo - через Expo Push API
 * для токенов вида ExponentPushToken[...]. Возвращает, скольким устройствам отправлено.
 */
class Push
{
    public function send(array $devices, string $title, string $body = '', array $data = []): int
    {
        $cfg = config('vampn.push');
        if (($cfg['driver'] ?? 'null') !== 'expo') {
            Log::info(sprintf('push (не настроен): устройств %d, %s', count($devices), $title));
            return 0;
        }
        $messages = [];
        foreach ($devices as $d) {
            $token = $d['push_token'] ?? '';
            if (str_starts_with($token, 'ExponentPushToken[') || str_starts_with($token, 'ExpoPushToken[')) {
                $messages[] = ['to' => $token, 'title' => $title, 'body' => $body, 'sound' => 'default'] + ($data ? ['data' => $data] : []);
            }
        }
        if (! $messages) {
            return 0;
        }
        try {
            $req = Http::timeout(15)->acceptJson();
            if (! empty($cfg['expo_token'])) {
                $req = $req->withToken($cfg['expo_token']);
            }
            $res = $req->post($cfg['expo_url'], $messages);
            $ok = 0;
            foreach ((array) $res->json('data', []) as $t) {
                $ok += (($t['status'] ?? '') === 'ok') ? 1 : 0;
            }
            return $ok;
        } catch (Throwable $e) {
            Log::warning('push не отправлен: '.class_basename($e));
            return 0;
        }
    }
}
