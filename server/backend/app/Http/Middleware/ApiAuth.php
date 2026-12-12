<?php

namespace App\Http\Middleware;

use App\Services\AuthService;
use App\Support\ApiError;
use Closure;
use Illuminate\Http\Request;

/** Bearer-токен сессии приложения -> Principal в атрибуте запроса; admin - только суперадмин. */
class ApiAuth
{
    public function __construct(private AuthService $auth) {}

    public function handle(Request $request, Closure $next, string $level = 'user')
    {
        $h = (string) $request->header('Authorization', '');
        $token = strtolower(substr($h, 0, 7)) === 'bearer ' ? trim(substr($h, 7)) : '';
        $p = $this->auth->authenticate($token);
        if ($level === 'admin' && ! $p->isAdmin()) {
            throw ApiError::forbidden('только для суперадмина');
        }
        $request->attributes->set('principal', $p);
        return $next($request);
    }
}
