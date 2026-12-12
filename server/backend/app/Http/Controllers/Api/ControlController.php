<?php

namespace App\Http\Controllers\Api;

use App\Services\Core;
use App\Services\Principal;
use App\Services\Votes;
use App\Support\ApiError;
use App\Support\Security;
use App\Support\Time;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * Состояние сервера и действия с ним. Суперадмин выполняет сразу (как раньше). Обычный пользователь сервер не трогает:
 * «сменить IP», «перезагрузить» и «аварийный» записываются как голос и уходят суперадмину (см. Votes).
 */
class ControlController extends Base
{
    public function __construct(Core $core, private Votes $votes)
    {
        parent::__construct($core);
    }

    public function status(Request $r)
    {
        return ['text' => $this->core->vampn->with(['by' => $this->p($r)->email])->runOk('status')];
    }

    public function server(Request $r)
    {
        return ['text' => $this->core->vampn->with(['by' => $this->p($r)->email])->runOk('server')];
    }

    /** Просить действие может только тот, у кого есть свой ключ (а не только чужой, переданный другом). */
    private function ownKeyRequired(Principal $p): void
    {
        if (! $this->core->hasOwnKey($p)) {
            throw ApiError::forbidden('управление сервером доступно только со своим ключом');
        }
    }

    /** Ответ на голос для приложения: text - как раньше (старые версии показывают его в журнале), vote - подробности. */
    private function voted(Request $r, string $action, ?string $key = null): array
    {
        $p = $this->p($r);
        $platform = (string) $r->header('X-Vampn-Platform', '') ?: null;
        $v = $this->votes->press($p, $action, $key, $platform, $this->clientIp($r));
        $text = sprintf("Запрос «%s» записан и передан администратору.\nЯчейка %d: просят %d из %d активных (%s%%), нажатий %d.\n",
            $v['title'], $v['cell'], $v['voters'], $v['active'], $v['percent'], $v['presses']);
        return ['text' => $text, 'vote' => $v];
    }

    public function rotate(Request $r)
    {
        $b = $this->body($r, ['force' => 'nullable|boolean', 'server' => 'nullable|integer|between:1,2', 'key' => 'nullable|string|max:32']);
        $p = $this->p($r);
        $this->ownKeyRequired($p);
        if (! empty($b['force']) && ! $p->isAdmin()) {
            throw ApiError::forbidden('--force только для суперадмина');
        }
        if ($b['server'] !== null && ! $p->isAdmin()) {
            throw ApiError::forbidden('выбор кабинета только для суперадмина');
        }
        if (! $p->isAdmin()) {
            return $this->voted($r, 'rotate', $b['key']);
        }
        $arg = implode(' ', array_filter([! empty($b['force']) ? '--force' : '', $b['server'] ? (string) $b['server'] : '']));
        Log::info("rotate force={$b['force']} server={$b['server']} by {$p->email}");
        return ['text' => $this->core->vampn->with(['source' => 'admin', 'by' => $p->email])->runOk('rotate', $arg)];
    }

    public function use(Request $r)
    {
        $b = $this->body($r, ['server' => 'required|integer|between:1,2']);
        $p = $this->p($r);
        if (! $p->isAdmin()) {
            throw ApiError::forbidden('выбор кабинета только для суперадмина');
        }
        return ['text' => $this->core->vampn->with(['source' => 'admin', 'by' => $p->email])->runOk('use', (string) $b['server'])];
    }

    public function reboot(Request $r)
    {
        $b = $this->body($r, ['hard' => 'nullable|boolean', 'key' => 'nullable|string|max:32']);
        $p = $this->p($r);
        $this->ownKeyRequired($p);
        if (! $p->isAdmin()) {
            return $this->voted($r, 'reboot', $b['key']);
        }
        return ['text' => $this->core->vampn->with(['source' => 'admin', 'by' => $p->email])->runOk('reboot', ! empty($b['hard']) ? 'hard' : '')];
    }

    public function emergency(Request $r)
    {
        $b = $this->body($r, ['mode' => 'required|in:on,off,status', 'key' => 'nullable|string|max:32']);
        $p = $this->p($r);
        if (! $p->isAdmin()) {
            if ($b['mode'] === 'on') {
                $this->ownKeyRequired($p);
                return $this->voted($r, 'emergency', $b['key']);
            }
            if ($b['mode'] !== 'status') {
                throw ApiError::forbidden('только для суперадмина');
            }
        }
        $text = $this->core->vampn->with(['source' => $p->isAdmin() ? 'admin' : 'app', 'by' => $p->email])->runOk('emergency', $b['mode']);
        if (! $p->isAdmin()) {   // обычному пользователю - только «включён/выключен», без адреса и подробностей сервера
            $text = trim($text) !== '' ? strtok($text, "\n")."\n" : '';
        }
        return ['text' => $text];
    }

    // ---------- голоса ----------
    public function votePress(Request $r)
    {
        $b = $this->body($r, ['action' => 'required|in:rotate,emergency,reboot', 'key' => 'nullable|string|max:32']);
        $p = $this->p($r);
        $this->ownKeyRequired($p);
        return $this->voted($r, $b['action'], $b['key'])['vote'];
    }

    public function votesMine(Request $r)
    {
        return ['votes' => $this->votes->forPrincipal($this->p($r))];
    }

    public function votesAdmin(Request $r)
    {
        $status = $r->query('status');
        if ($status && ! in_array($status, ['live', 'open', 'alerted', 'approved', 'rejected', 'expired'], true)) {
            throw ApiError::badRequest('нет такого статуса');
        }
        return ['votes' => $this->votes->list($status ?: null, max(1, min((int) $r->query('limit', 100), 500)))];
    }

    public function voteApprove(Request $r, int $id)
    {
        $b = $this->body($r, ['force' => 'nullable|boolean', 'hard' => 'nullable|boolean', 'note' => 'nullable|string|max:255']);
        return $this->votes->decide($id, true, $this->p($r)->email, $b);
    }

    public function voteReject(Request $r, int $id)
    {
        $b = $this->body($r, ['note' => 'nullable|string|max:255']);
        return $this->votes->decide($id, false, $this->p($r)->email, $b);
    }

    // ---------- метрики ----------
    public function stats(Request $r)
    {
        $metric = (string) $r->query('metric', 'users_online');
        $server = (string) $r->query('server', 'vpn');
        $hours = (int) $r->query('hours', 24);
        if (! Security::validName($metric) || ! Security::validName($server)) {
            throw ApiError::badRequest('плохие параметры');
        }
        $since = $this->core->now()->subHours(max(1, min($hours, 24 * 31)));
        $rows = $this->core->store->queryMetrics($server, $metric, $since);
        return ['metric' => $metric, 'points' => array_map(fn ($x) => ['ts' => Time::iso($x['ts']), 'value' => (float) $x['value']], $rows)];
    }
}
