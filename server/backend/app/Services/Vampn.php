<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\JobPending;
use App\Support\Time;
use App\Support\VampnArgs;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Команды vampn через журнал заданий (таблица jobs). API работает в контейнере и сам vampn не запускает:
 * задание пишется в базу, исполнитель на хосте (vampn jobs) берёт его, ещё раз проверяет по тому же белому списку,
 * выполняет и записывает вывод. Секрет для stdin (токен кабинета, пароль root) в базу не попадает:
 * он лежит в файле ID.in в общем каталоге заданий, исполнитель читает его и сразу удаляет.
 */
class Vampn
{
    public const ANSI_RE = '/\x1b\[[0-9;]*[A-Za-z]/';
    public const MAX_OUTPUT = 20000;
    public const NOTIFY_MAX = 3500;

    /** что увидит человек в журнале заданий: кто и откуда попросил */
    protected array $meta = [];

    public function with(array $meta): static
    {
        $clone = clone $this;
        $clone->meta = $meta + $this->meta;
        return $clone;
    }

    /** Поставить задание и не ждать (одобренный голос, уведомление в Telegram). */
    public function enqueue(string $sub, string $arg = '', int $timeout = 0, string $stdin = '', ?int $cell = null): int
    {
        if ($sub === 'notify') {
            $arg = self::cleanNotify($arg);
        } else {
            VampnArgs::build($sub, $arg);
            if ($cell !== null && ! in_array($sub, VampnArgs::CELL_SUBS, true)) {
                throw ApiError::badRequest('для одной ячейки эта команда не разрешена');
            }
            if ($cell !== null) {
                VampnArgs::smallInt((string) $cell, VampnArgs::SWAP_MIN, VampnArgs::CELL_MAX, 'плохой номер ячейки');
            }
        }
        $timeout = $timeout ?: (int) config('vampn.jobs.timeout');
        $id = DB::table('jobs')->insertGetId([
            'sub' => $sub, 'arg' => $arg, 'cell' => $cell, 'has_stdin' => $stdin !== '' ? 1 : 0, 'timeout_s' => $timeout,
            'status' => $stdin !== '' ? 'preparing' : 'queued',
            'source' => $this->meta['source'] ?? 'app', 'requested_by' => $this->meta['by'] ?? null,
            'vote_id' => $this->meta['vote_id'] ?? null, 'created_at' => Time::db(Time::now()),
        ]);
        if ($stdin !== '') {
            $this->writeSecret($id, $stdin);
            DB::table('jobs')->where('id', $id)->update(['status' => 'queued']);
        }
        $this->wake();
        return $id;
    }

    public function run(string $sub, string $arg = '', int $timeout = 0, string $stdin = '', ?int $cell = null): JobResult
    {
        $timeout = $timeout ?: (int) config('vampn.jobs.timeout');
        $id = $this->enqueue($sub, $arg, $timeout, $stdin, $cell);
        return $this->wait($id, $timeout);
    }

    public function runOk(string $sub, string $arg = '', string $stdin = '', ?int $cell = null, int $timeout = 0): string
    {
        return $this->runJob($sub, $arg, $stdin, $cell, $timeout)->out;
    }

    /** То же, что runOk, но с номером задания (веб-админка ссылается на вывод в журнале). Ошибка тоже несёт номер: extra.job. */
    public function runJob(string $sub, string $arg = '', string $stdin = '', ?int $cell = null, int $timeout = 0): JobResult
    {
        $r = $this->run($sub, $arg, $timeout, $stdin, $cell);
        if ($r->code !== 0) {
            throw ApiError::commandFailed(mb_substr(trim($r->err !== '' ? $r->err : ($r->out !== '' ? $r->out : 'vampn вернул ошибку')), 0, 500),
                $r->jobId ? ['job' => $r->jobId] : []);
        }
        return $r;
    }

    /** Уведомление админу в Telegram (исполнитель отправит его через tg notify alerts, заголовок «[IP · vampn]» добавит tg). */
    public function notify(string $text): ?int
    {
        try {
            return $this->with(['source' => $this->meta['source'] ?? 'system'])->enqueue('notify', $text);
        } catch (\Throwable $e) {
            Log::warning('уведомление в Telegram не поставлено: '.$e->getMessage());
            return null;
        }
    }

    public static function cleanNotify(string $text): string
    {
        $text = preg_replace('/[\x00-\x09\x0b-\x1f\x7f]/u', ' ', $text) ?? '';
        $text = trim(mb_substr($text, 0, self::NOTIFY_MAX));
        if ($text === '') {
            throw ApiError::badRequest('пустое уведомление');
        }
        return $text;
    }

    public function wait(int $id, int $timeout): JobResult
    {
        $pollUs = max(50, (int) config('vampn.jobs.poll_ms')) * 1000;
        $pickup = (int) config('vampn.jobs.pickup_seconds');
        $start = microtime(true);
        while (true) {
            $job = DB::table('jobs')->where('id', $id)->first(['status', 'exit_code', 'output', 'error']);
            if ($job && in_array($job->status, ['done', 'failed'], true)) {
                return new JobResult((int) ($job->exit_code ?? 1), self::clean((string) $job->output), self::clean((string) $job->error), $id);
            }
            $elapsed = microtime(true) - $start;
            if ($job && $job->status === 'queued' && $elapsed > $pickup) {
                $this->expire($id, 'исполнитель заданий на homeserv не взял задание за '.$pickup.' с');
                throw ApiError::commandFailed('исполнитель заданий vampn не отвечает (vampn jobs на homeserv)', ['job' => $id]);
            }
            if ($elapsed > $timeout + 15) {
                throw ApiError::commandFailed("команда не завершилась за {$timeout} с", ['job' => $id]);
            }
            // веб-админка: исполнитель взял задание, но оно долгое - дальше оно идёт само, вывод будет в журнале
            $soft = (int) ($this->meta['wait_max'] ?? 0);
            if ($soft > 0 && $elapsed > $soft && $job && $job->status === 'running') {
                throw new JobPending($id);
            }
            usleep($pollUs);
        }
    }

    private function expire(int $id, string $why): void
    {
        DB::table('jobs')->where('id', $id)->where('status', 'queued')
            ->update(['status' => 'expired', 'error' => $why, 'finished_at' => Time::db(Time::now())]);
        @unlink($this->dir()."/{$id}.in");
    }

    public static function clean(string $s): string
    {
        return mb_substr(preg_replace(self::ANSI_RE, '', $s) ?? '', 0, self::MAX_OUTPUT);
    }

    protected function dir(): string
    {
        return rtrim((string) config('vampn.jobs.dir'), '/');
    }

    protected function writeSecret(int $id, string $stdin): void
    {
        $path = $this->dir()."/{$id}.in";
        $old = umask(0077);
        try {
            $fh = @fopen($path, 'xb');
            if ($fh === false) {
                throw ApiError::commandFailed('не удалось передать секрет исполнителю заданий');
            }
            fwrite($fh, $stdin);
            fclose($fh);
        } finally {
            umask($old);
        }
    }

    /** Разбудить исполнителя: он следит за временем изменения файла wake. */
    protected function wake(): void
    {
        @touch($this->dir().'/wake');
    }
}
