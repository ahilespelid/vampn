<?php

use App\Http\Middleware\ApiAuth;
use App\Support\ApiError;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        apiPrefix: '',                       // адреса API без /api: /health и /v1/... как у прежнего API
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->alias(['vampn.auth' => ApiAuth::class]);
        $middleware->appendToGroup('api', \App\Http\Middleware\JsonUnicode::class);
        // Caddy в Docker: сети проектов бывают и 172.16/12, и 192.168/16 (vampn_net на homeserv - 192.168.48.0/20)
        $middleware->trustProxies(at: ['127.0.0.1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $isApi = fn (Request $r) => $r->is('v1/*') || $r->is('health');
        $exceptions->dontReport([ApiError::class]);   // ответы 4xx/502 API - не сбои приложения
        $exceptions->render(function (ApiError $e) {
            $headers = isset($e->extra['retry_after']) ? ['Retry-After' => (string) $e->extra['retry_after']] : [];
            return response()->json($e->body(), $e->status, $headers, JSON_UNESCAPED_UNICODE);
        });
        $exceptions->render(function (ValidationException $e, Request $r) use ($isApi) {
            if (! $isApi($r)) {
                return null;
            }
            $detail = [];
            foreach ($e->errors() as $field => $msgs) {
                foreach ($msgs as $m) {
                    $detail[] = ['loc' => ['body', ...explode('.', $field)], 'msg' => $m];
                }
            }
            return response()->json(['error' => 'validation', 'message' => 'Неверные данные', 'detail' => $detail], 422, [], JSON_UNESCAPED_UNICODE);
        });
        $exceptions->render(function (HttpExceptionInterface $e, Request $r) use ($isApi) {
            if (! $isApi($r)) {
                return null;
            }
            $code = $e->getStatusCode();
            return response()->json(['detail' => $code === 404 ? 'Not Found' : ($code === 405 ? 'Method Not Allowed' : 'Error')], $code);
        });
        $exceptions->shouldRenderJsonWhen(fn (Request $r) => $isApi($r) || $r->expectsJson());
    })->create();
