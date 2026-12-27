<?php

namespace Tests\Support;

use App\Services\JobResult;
use App\Services\Vampn;
use App\Support\ApiError;
use App\Support\VampnArgs;

/** Вместо исполнителя на хосте: те же проверки аргументов, ответы - заготовки (как FakeRunner в server/api/tests). */
class FakeVampn extends Vampn
{
    public array $calls = [];      // [sub, arg]
    public array $cellCalls = [];  // [sub, arg, cell]
    public array $stdins = [];     // [sub, stdin]
    public array $enqueued = [];   // [sub, arg, cell, meta]
    public array $codes = [];
    public array $fail = [];
    public array $outputs = [
        'link' => "vpn://TESTLINK\n",
        'keyconf' => "[Interface]\nPrivateKey = TEST\n",
        'keyconfs' => "# vampn-cell 4 192.0.2.4 primary vampn_4\n[Interface]\nPrivateKey = TEST\n# vampn-cell 2 - backup\n[Interface]\nPrivateKey = TEST2\n",
        'cells' => "ЯЧЕЙКА\tИМЯ\tIP\tПОЛЬЗОВАТЕЛЕЙ\tЛИМИТ\tРУКОПОЖАТИЕ\tСОСТОЯНИЕ\tБОТЫ\n1\tvampn\t82.97.246.204\t18\t1000\t89s\tактивна\t1\n2\tvampn_2\t203.0.113.9\t0\t1000\t-\tошибка\t0\n",
        'account-list' => "main\tok\t5081.8\tRUB\t1\t\nspare\tdenied\t\t\t0\tUnauthorized\nod\tok\t500\tRUB\t0\t\tonedash\n",
        'list' => "ИМЯ                  ЯЧЕЙКА  IP              ПОЧТА                          ПОСЛЕДНЕЕ ПОДКЛЮЧЕНИЕ\ngriga                1       10.77.0.2       griga@example.com              2026-12-08 07:20:11\nmio                  2       -               mio@example.com                ещё не создан на сервере\n\nВсего пользователей: 2, ячеек: 2.\n",
        'spawnstatus' => "состояние: running: создание сервера vampn_3\n2026-11-27 11:00:01 ячейка 3\n",
        'pool' => "держать живых серверов: 3 (меньше - сторож арендует сам)\nудаление: сторож серверы не удаляет\n",
        'celltest' => '{"cell":2,"name":"vampn_2","ip":"203.0.113.9","ok":true,"ts":1765000000,"checks":[{"id":"address","ok":true,"text":"сервер 203.0.113.9 отвечает с homeserv напрямую"},{"id":"tunnel","ok":true,"text":"рукопожатие 30 с назад, сервер отвечает через туннель"},{"id":"vpn","ok":true,"text":"рукопожатие за 1 с, выход в интернет через 203.0.113.9, страница открылась за 412 мс"},{"id":"users","ok":null,"text":"ключей в ячейке 3, на связи за 3 мин 1, за сутки 2"},{"id":"script","ok":null,"text":"на сервере актуальный"}],"exit_ip":"203.0.113.9","handshake_s":1,"page_ms":412,"users":{"total":3,"online":1,"day":2}}',
        'emergency-status' => '{"connected":true,"host":"198.51.100.7","ssh_port":22,"active":false,"job":{"state":"ok"}}',
    ];
    public function with(array $meta): static
    {
        $c = parent::with($meta);
        $c->calls = &$this->calls;
        $c->cellCalls = &$this->cellCalls;
        $c->stdins = &$this->stdins;
        $c->enqueued = &$this->enqueued;
        $c->codes = &$this->codes;
        $c->fail = &$this->fail;
        $c->outputs = &$this->outputs;
        return $c;
    }

    public function enqueue(string $sub, string $arg = '', int $timeout = 0, string $stdin = '', ?int $cell = null): int
    {
        if ($sub !== 'notify') {
            VampnArgs::build($sub, $arg);
            if ($cell !== null && ! in_array($sub, VampnArgs::CELL_SUBS, true)) {
                throw ApiError::badRequest('для одной ячейки эта команда не разрешена');
            }
        }
        $this->enqueued[] = [$sub, $arg, $cell, $this->meta];
        return count($this->enqueued);
    }

    public function run(string $sub, string $arg = '', int $timeout = 0, string $stdin = '', ?int $cell = null): JobResult
    {
        VampnArgs::build($sub, $arg);
        if ($cell !== null) {
            if (! in_array($sub, VampnArgs::CELL_SUBS, true)) {
                throw ApiError::badRequest('для одной ячейки эта команда не разрешена');
            }
            $this->cellCalls[] = [$sub, $arg, $cell];
        }
        $this->calls[] = [$sub, $arg];
        if ($stdin !== '') {
            $this->stdins[] = [$sub, $stdin];
        }
        if (in_array($sub, $this->fail, true)) {
            return new JobResult(1, '', 'тестовый сбой '.$sub);
        }
        return new JobResult($this->codes[$sub] ?? 0, $this->outputs[$sub] ?? 'ok '.$sub, '');
    }

    public function subs(): array
    {
        return array_column($this->calls, 0);
    }
}
