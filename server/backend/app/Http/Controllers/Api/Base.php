<?php

namespace App\Http\Controllers\Api;

use App\Services\Core;
use App\Services\Principal;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller;
use Illuminate\Support\Facades\Validator;

abstract class Base extends Controller
{
    public function __construct(protected Core $core) {}

    protected function p(Request $r): Principal
    {
        return $r->attributes->get('principal');
    }

    /** Тело JSON с проверкой; пустое тело - пустой объект (поля по умолчанию). */
    protected function body(Request $r, array $rules): array
    {
        $data = $r->json()->all();
        return Validator::make(is_array($data) ? $data : [], $rules)->validate() + array_fill_keys(array_keys($rules), null);
    }

    /** IP клиента: за Caddy берём последнее значение X-Forwarded-For (его добавил прокси). */
    protected function clientIp(Request $r): string
    {
        $xff = (string) $r->header('X-Forwarded-For', '');
        if ($xff !== '') {
            $parts = explode(',', $xff);
            $ip = trim(end($parts));
            return mb_substr($ip !== '' ? $ip : 'unknown', 0, 45);
        }
        return mb_substr($r->server('REMOTE_ADDR') ?: 'unknown', 0, 45);
    }
}
