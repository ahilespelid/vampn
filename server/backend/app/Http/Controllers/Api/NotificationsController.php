<?php

namespace App\Http\Controllers\Api;

use App\Services\AuthService;
use App\Services\Core;
use App\Support\ApiError;
use App\Support\Time;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/** Уведомления приложения и живой поток SSE (server/api/vampn_api/stream.py). */
class NotificationsController extends Base
{
    public function __construct(Core $core, private AuthService $auth)
    {
        parent::__construct($core);
    }

    public function index(Request $r)
    {
        return ['notifications' => array_map(fn ($n) => [
            'id' => (int) $n['id'], 'user_name' => $n['user_name'], 'key_id' => $n['key_id'] !== null ? (int) $n['key_id'] : null,
            'kind' => $n['kind'], 'title' => $n['title'],
            'email_sent_at' => Time::iso($n['email_sent_at']), 'push_sent_at' => Time::iso($n['push_sent_at']),
            'delivered_at' => Time::iso($n['delivered_at']), 'read_at' => Time::iso($n['read_at']), 'created_at' => Time::iso($n['created_at']),
        ], $this->core->store->listNotifications($this->p($r)->ids()))];
    }

    public function delivered(Request $r, int $nid)
    {
        if (! $this->core->store->markNotification($nid, $this->p($r)->ids(), 'delivered_at', $this->core->now())) {
            throw ApiError::notFound('нет такого уведомления');
        }
        return ['ok' => true];
    }

    public function read(Request $r, int $nid)
    {
        $p = $this->p($r);
        $now = $this->core->now();
        if (! $this->core->store->markNotification($nid, $p->ids(), 'read_at', $now)) {
            throw ApiError::notFound('нет такого уведомления');
        }
        $this->core->store->markNotification($nid, $p->ids(), 'delivered_at', $now);
        return ['ok' => true];
    }

    private static function sse(string $event, array $data = []): string
    {
        return "event: {$event}\ndata: ".json_encode((object) $data, JSON_UNESCAPED_UNICODE)."\n\n";
    }

    /**
     * SSE: открытое приложение получает `changed` и сразу перечитывает /v1/notifications. События те же, что у прежнего API:
     * retry, ready, changed, «: ping», unauthorized, bye, error.
     */
    public function stream(Request $r)
    {
        $p = $this->p($r);
        $ids = $p->ids();
        $token = $p->token;
        $cfg = config('vampn.stream');
        $store = $this->core->store;
        $auth = $this->auth;
        $send = function (string $frame) {
            echo $frame;
            if (ob_get_level() > 0) {
                @ob_flush();
            }
            flush();
        };
        return new StreamedResponse(function () use ($ids, $token, $cfg, $store, $auth, $send) {
            $send("retry: 3000\n\n");
            try {
                $last = $store->notificationsSignature($ids);
            } catch (Throwable) {
                $send(self::sse('error'));
                return;
            }
            $send(self::sse('ready'));
            $started = $lastSent = $lastCheck = microtime(true);
            while (true) {
                usleep((int) ($cfg['poll'] * 1_000_000));
                if (connection_aborted()) {
                    return;
                }
                $now = microtime(true);
                if ($now - $started >= $cfg['max']) {
                    $send(self::sse('bye'));
                    return;
                }
                if ($now - $lastCheck >= $cfg['recheck']) {
                    $lastCheck = $now;
                    try {
                        $auth->authenticate($token);
                    } catch (ApiError) {
                        $send(self::sse('unauthorized'));
                        return;
                    } catch (Throwable) {
                        $send(self::sse('error'));
                        return;
                    }
                }
                try {
                    $current = $store->notificationsSignature($ids);
                } catch (Throwable) {
                    $send(self::sse('error'));
                    return;
                }
                if ($current !== $last) {
                    $last = $current;
                    $lastSent = $now;
                    $send(self::sse('changed'));
                } elseif ($now - $lastSent >= $cfg['heartbeat']) {
                    $lastSent = $now;
                    $send(": ping\n\n");
                }
            }
        }, 200, ['Content-Type' => 'text/event-stream', 'Cache-Control' => 'no-cache', 'X-Accel-Buffering' => 'no']);
    }
}
