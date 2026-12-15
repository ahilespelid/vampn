<?php

namespace App\Http\Controllers\Api;

use App\Services\Principal;
use App\Services\Vampn;
use App\Support\ApiError;
use App\Support\Cells;
use App\Support\EmergencyParse;
use App\Support\Security;
use App\Support\Subs;
use App\Support\Time;
use App\Support\VampnArgs;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/** Суперадмин: рассылка, ячейки, кабинеты хостинга, аварийный сервер, пользователи. Всё - через журнал заданий. */
class AdminController extends Base
{
    public const MAIL_TEST_PAUSE = 60;
    public const ALERT_TEST_TEXT = "Проверка тревоги из приложения vampn: если вы читаете это письмо, письма-тревоги доходят.\n";
    public const EM_ADD_LIMIT = 5;
    public const EM_ADD_WINDOW = 600;

    private function v(Request $r): Vampn
    {
        return $this->core->vampn->with(['source' => 'admin', 'by' => $this->p($r)->email]);
    }

    private static function cellNo(int $n, int $lo = 1): int
    {
        if ($n < $lo || $n > VampnArgs::CELL_MAX) {
            throw ApiError::badRequest('плохой номер ячейки');
        }
        return $n;
    }

    private static function fail(\App\Services\JobResult $res): never
    {
        throw ApiError::commandFailed(mb_substr(trim($res->err !== '' ? $res->err : ($res->out !== '' ? $res->out : 'vampn вернул ошибку')), 0, 500));
    }

    // ---------- рассылка ключей ----------
    public function resendAll(Request $r)
    {
        $res = $this->v($r)->run('resendall', timeout: 600);   // неушедшим vampn повторяет сам, поэтому до 3-4 минут
        $summary = '';
        foreach (array_reverse(preg_split('/\R/', $res->out)) as $l) {
            if (str_starts_with($l, 'ИТОГ')) {
                $summary = trim($l);
                break;
            }
        }
        return ['ok' => $res->code === 0, 'summary' => $summary !== '' ? $summary : mb_substr(trim($res->err !== '' ? $res->err : $res->out), -300)];
    }

    public function mailStatus(Request $r)
    {
        $res = $this->v($r)->run('mailstatus');   // код 1 = у кого-то отправка не удалась; это ответ, а не ошибка API
        return ['ok' => $res->code === 0, 'text' => $res->out];
    }

    // ---------- ячейки и кабинеты хостинга ----------
    public function cells(Request $r)
    {
        return ['cells' => Cells::parseCells($this->v($r)->runOk('cells'))];
    }

    public function accounts(Request $r)
    {
        $res = $this->v($r)->run('account-list', timeout: 90);
        if ($res->code !== 0) {
            self::fail($res);
        }
        return ['accounts' => Cells::parseAccounts($res->out)];
    }

    public function accountAdd(Request $r)
    {
        $b = $this->body($r, ['name' => 'required|string|max:24', 'token' => 'required|string|max:4096']);
        [$name, $token] = [trim($b['name']), trim($b['token'])];
        if (! preg_match(Cells::ACCT_NAME, $name) || in_array($name, Cells::RESERVED, true)) {
            throw ApiError::badRequest('имя кабинета: латиница в нижнем регистре, цифры, _ и -, до 24 знаков; main и spare заняты');
        }
        if (! preg_match(Cells::TOKEN_RE, $token)) {
            throw ApiError::badRequest('это не похоже на ключ API хостинга (Timeweb или OneDash)');
        }
        Log::info("hosting account add name={$name} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('account-add', $name, stdin: $token."\n")];
    }

    public function accountDefault(Request $r, string $name)
    {
        if (! preg_match(Cells::ACCT_NAME, $name)) {
            throw ApiError::badRequest('плохое имя кабинета');
        }
        return ['ok' => true, 'text' => $this->v($r)->runOk('account-default', $name)];
    }

    public function accountDel(Request $r, string $name)
    {
        if (! preg_match(Cells::ACCT_NAME, $name) || in_array($name, Cells::RESERVED, true)) {
            throw ApiError::badRequest('основной и запасной кабинеты удалить нельзя');
        }
        return ['ok' => true, 'text' => $this->v($r)->runOk('account-del', $name)];
    }

    // ---------- аварийный сервер ----------
    public function emergency(Request $r)
    {
        return EmergencyParse::parseStatus($this->v($r)->runOk('emergency-status'));
    }

    public function emergencyAdd(Request $r)
    {
        $b = $this->body($r, ['host' => 'required|string|max:15', 'port' => 'nullable|integer|between:1,65535', 'secret' => 'nullable|string']);
        $arg = trim($b['host']).' '.($b['port'] ?? 22);
        VampnArgs::build('emergency-add', $arg);               // адрес и порт проверяются до секрета
        [$stdin, $kind] = EmergencyParse::prepareSecret($b['secret'] ?? '');
        $now = time();
        $times = array_values(array_filter((array) Cache::get('vampn:em_add', []), fn ($t) => $now - $t < self::EM_ADD_WINDOW));
        if (count($times) >= self::EM_ADD_LIMIT) {
            throw ApiError::locked('слишком много попыток подключения, повторите позже', ['retry_after' => self::EM_ADD_WINDOW - ($now - $times[0]) + 1]);
        }
        $times[] = $now;
        Cache::put('vampn:em_add', $times, self::EM_ADD_WINDOW);
        Log::warning("EMERGENCY ADD host={$b['host']} port=".($b['port'] ?? 22)." auth={$kind} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => trim($this->v($r)->runOk('emergency-add', $arg, stdin: $stdin, timeout: 60))];
    }

    public function emergencyTest(Request $r)
    {
        return ['ok' => true, 'text' => trim($this->v($r)->runOk('emergency-test'))];
    }

    public function emergencyDel(Request $r)
    {
        Log::warning("EMERGENCY DEL by {$this->p($r)->email}");
        return ['ok' => true, 'text' => trim($this->v($r)->runOk('emergency-del'))];
    }

    // ---------- аренда и замена серверов ----------
    public function spawn(Request $r)
    {
        $b = $this->body($r, ['account' => 'nullable|string|max:24']);
        $acct = trim((string) ($b['account'] ?? ''));
        if ($acct !== '' && ! preg_match(Cells::ACCT_NAME, $acct)) {
            throw ApiError::badRequest('плохое имя кабинета');
        }
        Log::warning('SPAWN (аренда сервера) account='.($acct ?: 'по умолчанию')." by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('spawn', $acct)];
    }

    public function spawnStatus(Request $r)
    {
        return Cells::parseSpawn($this->v($r)->runOk('spawnstatus'));
    }

    public function cellDel(Request $r, int $n)
    {
        $b = $this->body($r, ['confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: ячейка и её сервер в Timeweb будут удалены');
        }
        Log::warning("CELL DELETE cell={$n} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('celldel', (string) $n)];
    }

    public function cellSwap(Request $r, int $n)
    {
        $b = $this->body($r, ['confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: будет арендован новый сервер, пользователям ячейки уйдут новые ключи, старый сервер удалят');
        }
        Log::warning("CELL SWAP cell={$n} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('cellswap', (string) $n)];
    }

    public function bots(Request $r)
    {
        return ['text' => trim($this->v($r)->runOk('bots'))];
    }

    public function botsSet(Request $r)
    {
        $b = $this->body($r, ['cell' => 'required|integer']);
        Log::warning("BOTS cell={$b['cell']} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => trim($this->v($r)->runOk('bots', (string) $b['cell']))];
    }

    public function cellsUsers(Request $r)
    {
        $res = $this->v($r)->run('list', timeout: 150);   // vampn list на homeserv опрашивает все ячейки
        $users = Cells::parseUsers($res->out);
        if ($res->code !== 0 && ! $users) {
            self::fail($res);
        }
        return ['users' => $users, 'text' => $res->out];
    }

    // ---------- проверка почты: письмо только самому суперадмину, не чаще раза в минуту ----------
    private function mailGate(string $kind): void
    {
        $key = 'vampn:mail_gate:'.$kind;
        $prev = Cache::get($key);
        if ($prev && time() - $prev < self::MAIL_TEST_PAUSE) {
            throw ApiError::locked('проверку можно запускать раз в минуту', ['retry_after' => self::MAIL_TEST_PAUSE - (time() - $prev)]);
        }
        Cache::put($key, time(), self::MAIL_TEST_PAUSE);
    }

    public function mailTest(Request $r)
    {
        $this->mailGate('test');
        $p = $this->p($r);
        return ['ok' => true, 'to' => $p->email, 'text' => trim($this->v($r)->runOk('mailtest', $p->email, timeout: 90))];
    }

    public function mailAlert(Request $r)
    {
        $this->mailGate('alert');
        $text = trim($this->v($r)->runOk('alert', VampnArgs::ALERT_TEST_ARG, stdin: self::ALERT_TEST_TEXT, timeout: 90));
        return ['ok' => true, 'text' => $text !== '' ? $text : 'Письмо-тревога отправлено на адрес ALERT_EMAIL из настроек vampn.'];
    }

    public function move(Request $r)
    {
        $b = $this->body($r, ['names' => 'required|array|min:1|max:50', 'names.*' => 'string', 'cell' => 'required|integer|between:1,30',
            'confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: пользователям уйдут новые ключи, старые перестанут работать');
        }
        foreach ($b['names'] as $n) {
            if (! Security::validName($n) || str_starts_with($n, '-')) {
                throw ApiError::badRequest('плохое имя пользователя');
            }
        }
        $arg = implode(' ', [...$b['names'], (string) $b['cell']]);
        VampnArgs::build('move', $arg);
        Log::warning('MOVE users='.implode(',', $b['names'])." -> cell {$b['cell']} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('move', $arg, timeout: 300)];
    }

    public function rescue(Request $r)
    {
        $b = $this->body($r, ['cell' => 'required|integer|between:1,30', 'hours' => 'nullable|integer|between:1,720', 'dry' => 'nullable|boolean',
            'confirm' => 'nullable|boolean']);
        $dry = $b['dry'] ?? true;   // по умолчанию только показать, кого перенесли бы
        if (! $dry && empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: отвалившимся пользователям уйдут новые ключи');
        }
        $arg = implode(' ', array_filter([(string) $b['cell'], $b['hours'] ? '--hours '.$b['hours'] : '', $dry ? '--dry' : '']));
        return ['ok' => true, 'dry' => (bool) $dry, 'text' => $this->v($r)->runOk('rescue', $arg, timeout: 300)];
    }

    public function adopt(Request $r)
    {
        $b = $this->body($r, ['ip' => 'required|string|max:15', 'hours' => 'nullable|integer|between:1,720', 'rescue' => 'nullable|boolean',
            'confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw ApiError::badRequest('нужно подтверждение: сервер станет ячейкой, а отвалившиеся пользователи получат новые ключи');
        }
        $arg = trim($b['ip']);
        if (($b['rescue'] ?? true) === false) {
            $arg .= ' --no-rescue';
        } elseif ($b['hours']) {
            $arg .= ' --hours '.$b['hours'];
        }
        VampnArgs::build('adopt', $arg);
        Log::warning("ADOPT ip={$b['ip']} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('adopt', $arg, timeout: 120)];
    }

    public function cellStatus(Request $r, int $n)
    {
        return ['text' => $this->v($r)->runOk('status', cell: self::cellNo($n))];
    }

    public function cellRotate(Request $r, int $n)
    {
        $b = $this->body($r, ['force' => 'nullable|boolean']);
        Log::warning("CELL ROTATE cell={$n} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('rotate', ! empty($b['force']) ? '--force' : '', cell: self::cellNo($n))];
    }

    public function cellReboot(Request $r, int $n)
    {
        $b = $this->body($r, ['hard' => 'nullable|boolean']);
        Log::warning("CELL REBOOT cell={$n} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('reboot', ! empty($b['hard']) ? 'hard' : '', cell: self::cellNo($n))];
    }

    private function cellAction(Request $r, string $sub, int $n, int $lo = 1, bool $allowAll = false, int $timeout = 0): array
    {
        if ($allowAll && $n === 0) {
            return ['ok' => true, 'text' => $this->v($r)->runOk($sub, timeout: $timeout)];
        }
        return ['ok' => true, 'text' => $this->v($r)->runOk($sub, cell: self::cellNo($n, $lo), timeout: $timeout)];
    }

    public function cellUsers(Request $r, int $n) { return $this->cellAction($r, 'users', $n, allowAll: true, timeout: 300); }
    public function cellMirror(Request $r, int $n) { return $this->cellAction($r, 'mirror', $n, allowAll: true, timeout: 300); }
    public function cellSync(Request $r, int $n) { return $this->cellAction($r, 'sync', $n); }
    public function cellResendAll(Request $r, int $n) { return $this->cellAction($r, 'resendall', $n, timeout: 600); }

    public function cellMailkey(Request $r, int $n)
    {
        return ['ok' => true, 'text' => $this->v($r)->runOk('mailkey', (string) self::cellNo($n, VampnArgs::CELL_MIN), timeout: 120)];
    }

    public function cellSwapAbort(Request $r, int $n)
    {
        Log::warning("CELL SWAP ABORT cell={$n} by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('cellswapabort', (string) self::cellNo($n), timeout: 120)];
    }

    public function cellResume(Request $r, int $n)
    {
        return ['ok' => true, 'text' => $this->v($r)->runOk('spawnresume', (string) self::cellNo($n, VampnArgs::CELL_MIN))];
    }

    public function deploy(Request $r)
    {
        Log::warning("DEPLOY by {$this->p($r)->email}");
        return ['ok' => true, 'text' => $this->v($r)->runOk('deploy', timeout: 240)];
    }

    public function snapshot(Request $r)
    {
        return ['text' => $this->v($r)->runOk('snapshot', timeout: 60)];
    }

    // ---------- пользователи ----------
    public function users()
    {
        $now = $this->core->now();
        return ['users' => array_map(fn ($u) => [
            'id' => (int) $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'role' => $u['role'], 'active' => (bool) $u['active'],
            'revoked_at' => Time::iso($u['revoked_at']), 'revoked_reason' => $u['revoked_reason'], 'created_at' => Time::iso($u['created_at']),
            'subscription_exempt' => (bool) $u['subscription_exempt'], 'paid_until' => Time::iso($u['paid_until']),
            'reminded_at' => Time::iso($u['reminded_at']), 'cell' => $u['cell'] !== null ? (int) $u['cell'] : null,
            'subscription' => Subs::subscriptionView($u, $now),
        ], $this->core->store->listUsers())];
    }

    public function events(Request $r)
    {
        $uid = null;
        $name = $r->query('name');
        if ($name) {
            $u = Security::validName($name) ? $this->core->store->getUser($name) : null;
            if (! $u) {
                throw ApiError::notFound('нет такого пользователя');
            }
            $uid = (int) $u['id'];
        }
        return ['events' => array_map(fn ($e) => ['id' => (int) $e['id'], 'name' => $e['name'], 'event' => $e['event'], 'old_value' => $e['old_value'],
            'new_value' => $e['new_value'], 'source' => $e['source'], 'created_at' => Time::iso($e['created_at'])], $this->core->store->listEvents($uid))];
    }

    public function userCreate(Request $r)
    {
        $b = $this->body($r, ['name' => 'required|string', 'email' => 'required|string', 'role' => 'nullable|in:admin,user',
            'cell' => 'nullable|integer|between:0,30']);
        $store = $this->core->store;
        $email = Security::normalizeEmail($b['email']);
        if (! Security::validName($b['name']) || ! Security::validEmail($email)) {
            throw ApiError::badRequest('плохое имя или почта');
        }
        $existing = $store->getUser($b['name']);
        if ($existing && $existing['active']) {
            throw ApiError::conflict('пользователь уже есть');
        }
        $placed = '';
        if ($b['cell'] !== null) {
            // vampn сам дописывает строку «ИМЯ ПОЧТА ЯЧЕЙКА» в users.conf (без номера - в самую свободную) и применяет её
            $arg = implode(' ', array_filter([$b['name'], $email, $b['cell'] ? (string) $b['cell'] : '']));
            VampnArgs::build('add', $arg);
            Log::warning("ADD user={$b['name']} cell=".($b['cell'] ?: 'auto')." by {$this->p($r)->email}");
            $placed = trim($this->v($r)->runOk('add', $arg, timeout: 180));
        }
        if ($placed !== '') {
            $existing = $store->getUser($b['name']);
            if ($existing && $existing['active']) {
                return ['id' => (int) $existing['id'], 'note' => $placed, 'placed' => true];
            }
        }
        if ($existing) {
            $store->restoreUser($b['name'], $email);
            $store->addEvent((int) $existing['id'], 'restored', $existing['email'], $email, 'app');
            $uid = (int) $existing['id'];
        } else {
            $uid = $store->createUser($b['name'], $email, $b['role'] ?? 'user');
            $store->addEvent($uid, 'created', null, $email, 'app');
        }
        return ['id' => $uid, 'note' => $placed !== '' ? $placed : 'ключ придёт на почту в течение минуты после синхронизации со списком vampn',
            'placed' => $placed !== ''];
    }

    public function userPatch(Request $r, string $name)
    {
        $b = $this->body($r, ['email' => 'nullable|string', 'role' => 'nullable|in:admin,user', 'active' => 'nullable|boolean',
            'subscription_exempt' => 'nullable|boolean']);
        $store = $this->core->store;
        $u = Security::validName($name) ? $store->getUser($name) : null;
        if (! $u) {
            throw ApiError::notFound('нет такого пользователя');
        }
        $now = $this->core->now();
        $admins = fn () => count(array_filter($store->listUsers(), fn ($x) => $x['role'] === 'admin' && $x['active']));
        if ($b['email'] !== null) {
            $email = Security::normalizeEmail($b['email']);
            if (! Security::validEmail($email)) {
                throw ApiError::badRequest('плохая почта');
            }
            if ($email !== $u['email']) {
                $store->setEmail($name, $email);
                $store->addEvent((int) $u['id'], 'email_changed', $u['email'], $email, 'app');
            }
        }
        if ($b['role'] !== null && $b['role'] !== $u['role']) {
            if ($u['role'] === 'admin' && $b['role'] !== 'admin' && $admins() <= 1) {
                throw ApiError::conflict('нельзя снять роль с последнего суперадмина');
            }
            $store->setRole($name, $b['role']);
            $store->addEvent((int) $u['id'], 'role_changed', $u['role'], $b['role'], 'app');
        }
        if ($b['subscription_exempt'] !== null && (bool) $u['subscription_exempt'] !== (bool) $b['subscription_exempt']) {
            $store->setExemptEmail($u['email'], (bool) $b['subscription_exempt']);   // отметка про человека: на все его ключи
            $store->addEvent((int) $u['id'], 'exempt_changed', $u['subscription_exempt'] ? 'true' : 'false', $b['subscription_exempt'] ? 'true' : 'false', 'app');
        }
        if ($b['active'] !== null && (bool) $u['active'] !== (bool) $b['active']) {
            if (! $b['active']) {
                if ($u['role'] === 'admin' && $admins() <= 1) {
                    throw ApiError::conflict('нельзя отозвать последнего суперадмина');
                }
                $store->revokeUser($name, 'revoked_in_app', $now);
                $store->revokeUserSessions([(int) $u['id']], $now);
                $store->addEvent((int) $u['id'], 'revoked', $u['email'], null, 'app');
            } else {
                $store->restoreUser($name, $b['email'] ?: $u['email']);
                $store->addEvent((int) $u['id'], 'restored', null, $b['email'] ?: $u['email'], 'app');
            }
        }
        return ['ok' => true];
    }
}
