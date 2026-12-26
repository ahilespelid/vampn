<?php

namespace App\Http\Controllers\Api;

use App\Services\AdminOps;
use App\Services\Core;
use App\Support\ApiError;
use Illuminate\Http\Request;

/**
 * Суперадмин: рассылка, ячейки, кабинеты хостинга, аварийный сервер, пользователи. Сами действия - в AdminOps
 * (те же правила у веб-админки), здесь - разбор запроса и подтверждения опасных действий.
 */
class AdminController extends Base
{
    public function __construct(Core $core, private AdminOps $ops)
    {
        parent::__construct($core);
    }

    private function by(Request $r): string
    {
        return $this->p($r)->email;
    }

    /** Опасное действие - только с confirm: true в теле запроса. */
    private function confirmed(Request $r, string $what): void
    {
        $b = $this->body($r, ['confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: '.$what);
        }
    }

    // ---------- рассылка ключей ----------
    public function resendAll(Request $r)
    {
        $res = $this->ops->resendAll($this->by($r));
        return ['ok' => $res['ok'], 'summary' => $res['summary']];
    }

    public function mailStatus(Request $r)
    {
        $res = $this->ops->mailStatus($this->by($r));
        return ['ok' => $res['ok'], 'text' => $res['text']];
    }

    // ---------- ячейки и кабинеты хостинга ----------
    public function cells(Request $r)
    {
        return ['cells' => $this->ops->cells($this->by($r))];
    }

    public function accounts(Request $r)
    {
        return ['accounts' => $this->ops->accounts($this->by($r))];
    }

    public function accountAdd(Request $r)
    {
        $b = $this->body($r, ['name' => 'required|string|max:24', 'token' => 'required|string|max:4096']);
        return self::okText($this->ops->accountAdd($b['name'], $b['token'], $this->by($r)));
    }

    public function accountDefault(Request $r, string $name)
    {
        return self::okText($this->ops->accountDefault($name, $this->by($r)));
    }

    public function accountDel(Request $r, string $name)
    {
        return self::okText($this->ops->accountDel($name, $this->by($r)));
    }

    // ---------- аварийный сервер ----------
    public function emergency(Request $r)
    {
        return $this->ops->emergency($this->by($r));
    }

    public function emergencyAdd(Request $r)
    {
        $b = $this->body($r, ['host' => 'required|string|max:15', 'port' => 'nullable|integer|between:1,65535', 'secret' => 'nullable|string']);
        return self::okText($this->ops->emergencyAdd($b['host'], $b['port'] !== null ? (int) $b['port'] : null, (string) ($b['secret'] ?? ''), $this->by($r)));
    }

    public function emergencyTest(Request $r)
    {
        return self::okText($this->ops->emergencyTest($this->by($r)));
    }

    public function emergencyDel(Request $r)
    {
        return self::okText($this->ops->emergencyDel($this->by($r)));
    }

    // ---------- аренда и замена серверов ----------
    public function spawn(Request $r)
    {
        $b = $this->body($r, ['account' => 'nullable|string|max:24']);
        return self::okText($this->ops->spawn($b['account'], $this->by($r)));
    }

    public function spawnStatus(Request $r)
    {
        return $this->ops->spawnStatus($this->by($r));
    }

    public function cellDel(Request $r, int $n)
    {
        $this->confirmed($r, 'люди ячейки переедут в самую свободную живую ячейку, сама ячейка и её сервер у хостинга будут удалены');
        return self::okText($this->ops->cellDel($n, $this->by($r)));
    }

    public function cellRename(Request $r, int $n)
    {
        $b = $this->body($r, ['name' => 'required|string|max:32']);
        $res = $this->ops->cellRename($n, $b['name'], $this->by($r));
        return ['ok' => true, 'text' => $res['text'], 'name' => $res['name']];
    }

    public function cellTest(Request $r, int $n)
    {
        $res = $this->ops->cellTest($n, $this->by($r));
        unset($res['job']);
        return $res;
    }

    public function cellSwap(Request $r, int $n)
    {
        $this->confirmed($r, 'будет арендован новый сервер, пользователям ячейки уйдут новые ключи, старый сервер удалят');
        return self::okText($this->ops->cellSwap($n, $this->by($r)));
    }

    public function bots(Request $r)
    {
        return ['text' => $this->ops->bots($this->by($r))['text']];
    }

    public function botsSet(Request $r)
    {
        $b = $this->body($r, ['cell' => 'required|integer']);
        return self::okText($this->ops->botsSet((int) $b['cell'], $this->by($r)));
    }

    public function cellsUsers(Request $r)
    {
        $res = $this->ops->cellsUsers($this->by($r));
        return ['users' => $res['users'], 'text' => $res['text']];
    }

    // ---------- проверка почты: письмо только самому суперадмину, не чаще раза в минуту ----------
    public function mailTest(Request $r)
    {
        $res = $this->ops->mailTest($this->by($r));
        return ['ok' => true, 'to' => $res['to'], 'text' => trim($res['text'])];
    }

    public function mailAlert(Request $r)
    {
        return self::okText($this->ops->mailAlert($this->by($r)));
    }

    public function move(Request $r)
    {
        $b = $this->body($r, ['names' => 'required|array|min:1|max:50', 'names.*' => 'string', 'cell' => 'required|integer|between:1,30',
            'confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: пользователям уйдут новые ключи, старые перестанут работать');
        }
        return self::okText($this->ops->move($b['names'], (int) $b['cell'], $this->by($r)));
    }

    public function rescue(Request $r)
    {
        $b = $this->body($r, ['cell' => 'required|integer|between:1,30', 'hours' => 'nullable|integer|between:1,720', 'dry' => 'nullable|boolean',
            'confirm' => 'nullable|boolean']);
        $dry = $b['dry'] ?? true;   // по умолчанию только показать, кого перенесли бы
        if (! $dry && empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: отвалившимся пользователям уйдут новые ключи');
        }
        $res = $this->ops->rescue((int) $b['cell'], $b['hours'] !== null ? (int) $b['hours'] : null, (bool) $dry, $this->by($r));
        return ['ok' => true, 'dry' => (bool) $dry, 'text' => $res['text']];
    }

    public function adopt(Request $r)
    {
        $b = $this->body($r, ['ip' => 'required|string|max:15', 'hours' => 'nullable|integer|between:1,720', 'rescue' => 'nullable|boolean',
            'confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: сервер станет ячейкой, а отвалившиеся пользователи получат новые ключи');
        }
        return self::okText($this->ops->adopt($b['ip'], $b['hours'] !== null ? (int) $b['hours'] : null, ($b['rescue'] ?? true) !== false, $this->by($r)));
    }

    public function cellStatus(Request $r, int $n)
    {
        return ['text' => $this->ops->cellStatus($n, $this->by($r))['text']];
    }

    public function cellRotate(Request $r, int $n)
    {
        $b = $this->body($r, ['force' => 'nullable|boolean']);
        return self::okText($this->ops->cellRotate($n, ! empty($b['force']), $this->by($r)));
    }

    public function cellReboot(Request $r, int $n)
    {
        $b = $this->body($r, ['hard' => 'nullable|boolean']);
        return self::okText($this->ops->cellReboot($n, ! empty($b['hard']), $this->by($r)));
    }

    public function cellUsers(Request $r, int $n) { return self::okText($this->ops->cellCommand('users', $n, $this->by($r))); }
    public function cellMirror(Request $r, int $n) { return self::okText($this->ops->cellCommand('mirror', $n, $this->by($r))); }
    public function cellSync(Request $r, int $n) { return self::okText($this->ops->cellCommand('sync', $n, $this->by($r))); }
    public function cellResendAll(Request $r, int $n) { return self::okText($this->ops->cellCommand('resendall', $n, $this->by($r))); }

    public function cellMailkey(Request $r, int $n)
    {
        return self::okText($this->ops->cellMailkey($n, $this->by($r)));
    }

    public function cellSwapAbort(Request $r, int $n)
    {
        return self::okText($this->ops->cellSwapAbort($n, $this->by($r)));
    }

    public function cellResume(Request $r, int $n)
    {
        return self::okText($this->ops->cellResume($n, $this->by($r)));
    }

    public function deploy(Request $r)
    {
        return self::okText($this->ops->deploy($this->by($r)));
    }

    public function snapshot(Request $r)
    {
        return ['text' => $this->ops->snapshot($this->by($r))['text']];
    }

    private static function okText(array $res): array
    {
        return ['ok' => true, 'text' => $res['text']];
    }

    // ---------- пользователи ----------
    public function users()
    {
        return ['users' => $this->ops->users()];
    }

    public function events(Request $r)
    {
        $name = $r->query('name');
        return ['events' => $this->ops->events($name ? (string) $name : null)];
    }

    public function userCreate(Request $r)
    {
        $b = $this->body($r, ['name' => 'required|string', 'email' => 'required|string', 'role' => 'nullable|in:admin,user',
            'cell' => 'nullable|integer|between:0,30']);
        $res = $this->ops->createUser($b['name'], $b['email'], $b['role'], $b['cell'] !== null ? (int) $b['cell'] : null, $this->by($r));
        return ['id' => $res['id'], 'note' => $res['note'], 'placed' => $res['placed']];
    }

    /** Имя для нового ключа почты по правилу (admin → admin2, admin3); новый человек - null. */
    public function suggestName(Request $r)
    {
        return ['name' => $this->ops->suggestName((string) $r->query('email', ''))];
    }

    public function userPatch(Request $r, string $name)
    {
        $this->body($r, ['email' => 'nullable|string', 'role' => 'nullable|in:admin,user', 'active' => 'nullable|boolean',
            'subscription_exempt' => 'nullable|boolean', 'extend_months' => 'nullable|integer|between:1,'.AdminOps::EXTEND_MAX,
            'paid_until' => 'nullable|string|max:40', 'cancel_subscription' => 'nullable|boolean']);
        // поле передаётся дальше, только если оно есть в запросе: paid_until: null - снять срок, без поля - не трогать
        $sent = $r->json()->all();
        $patch = array_intersect_key(is_array($sent) ? $sent : [], array_flip(['email', 'role', 'active', 'subscription_exempt', 'extend_months',
            'paid_until', 'cancel_subscription']));
        return $this->ops->patchUser($name, $patch, $this->by($r));
    }

    /** Ключ человека: ссылка vpn:// и .conf для QR (суперадмину - любой работающий ключ). */
    public function userKey(Request $r, string $name)
    {
        return $this->ops->keyLink($name, $this->by($r));
    }

    public function userResend(Request $r, string $name)
    {
        $this->ops->resendKey($name, $this->by($r));
        return ['ok' => true];
    }

    public function userReissue(Request $r, string $name)
    {
        $res = $this->ops->reissueKey($name, $this->by($r));
        return ['ok' => true, 'key_id' => $res['key_id'], 'notification_id' => $res['notification_id']];
    }

    /** Удалить ключ насовсем (любой: свой, чужой, отданный другу) - только с confirm: true. */
    public function userDelete(Request $r, string $name)
    {
        $this->confirmed($r, 'ключ перестанет работать везде, в том числе у того, кому передан, и уйдёт из ключей человека; вернуть его нельзя');
        return $this->ops->deleteKey($name, $this->by($r));
    }
}
