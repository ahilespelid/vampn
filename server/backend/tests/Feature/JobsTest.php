<?php

namespace Tests\Feature;

use App\Services\Vampn;
use App\Support\ApiError;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Настоящий журнал заданий: API пишет задание и ждёт, пока «исполнитель» не запишет итог. */
class JobsTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/vampn-jobs-test-'.getmypid();
        @mkdir($this->dir, 0700, true);
        array_map('unlink', glob($this->dir.'/*') ?: []);
        config(['vampn.jobs.dir' => $this->dir, 'vampn.jobs.pickup_seconds' => 1]);
    }

    public function test_enqueue_writes_job_wake_and_secret_file_not_db(): void
    {
        $v = (new Vampn)->with(['source' => 'admin', 'by' => 'boss@example.com']);
        $id = $v->enqueue('account-add', 'third', 90, "TOKEN\n");
        $job = DB::table('jobs')->find($id);
        $this->assertSame(['account-add', 'third', 'queued', 1, 90, 'admin', 'boss@example.com'],
            [$job->sub, $job->arg, $job->status, (int) $job->has_stdin, (int) $job->timeout_s, $job->source, $job->requested_by]);
        $this->assertSame("TOKEN\n", file_get_contents($this->dir."/$id.in"));
        $this->assertSame('600', substr(sprintf('%o', fileperms($this->dir."/$id.in")), -3));
        $this->assertFileExists($this->dir.'/wake');
        $this->assertStringNotContainsString('TOKEN', json_encode(DB::table('jobs')->get()));
    }

    public function test_enqueue_refuses_what_executor_would_refuse(): void
    {
        $this->expectException(ApiError::class);
        (new Vampn)->enqueue('link', '$(id)');
    }

    public function test_wait_returns_executor_result_and_cleans_ansi(): void
    {
        $v = new Vampn;
        $id = $v->enqueue('status');
        DB::table('jobs')->where('id', $id)->update(['status' => 'done', 'exit_code' => 0, 'output' => "\x1b[32mok\x1b[0m status", 'error' => '']);
        $r = $v->wait($id, 5);
        $this->assertSame([0, 'ok status'], [$r->code, $r->out]);
    }

    public function test_dead_executor_is_reported_and_job_expired(): void
    {
        $v = new Vampn;
        try {
            $v->runOk('status');
            $this->fail('нет ошибки');
        } catch (ApiError $e) {
            $this->assertSame(502, $e->status);
            $this->assertStringContainsString('исполнитель заданий', $e->getMessage());
        }
        $this->assertSame('expired', DB::table('jobs')->value('status'));
    }

    public function test_admin_sees_journal(): void
    {
        $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $h = $this->login('boss@example.com');
        $id = (new Vampn)->with(['source' => 'vote', 'vote_id' => 7])->enqueue('rotate', '', 0, '', 2);
        $j = $this->as($h)->getJson('/v1/admin/jobs')->assertOk()->json('jobs.0');
        $this->assertSame([$id, 'rotate', 2, 'vote', 7, 'queued'], [$j['id'], $j['sub'], $j['cell'], $j['source'], $j['vote_id'], $j['status']]);
        $this->assertArrayNotHasKey('output', $j);
        $this->assertArrayHasKey('output', $this->as($h)->getJson("/v1/admin/jobs/$id")->assertOk()->json());
    }
}
