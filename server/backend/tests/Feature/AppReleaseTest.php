<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AppReleaseTest extends TestCase
{
    private string $dir;

    /** GitHub «упал»: все запросы к нему - 503 */
    private bool $down = false;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/vampn-releases-'.getmypid();
        File::deleteDirectory($this->dir);
        config(['vampn.releases.dir' => $this->dir, 'vampn.releases.repo' => 'owner/vampn']);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function fakeGithub(string $apk, ?string $sumOverride = null): void
    {
        $sum = $sumOverride ?? hash('sha256', $apk);
        $old = 'old-apk-body';
        $routes = [
            'api.github.com/repos/owner/vampn/releases*' => Http::response([
                ['tag_name' => 'mobile-v1.2.0', 'draft' => false, 'prerelease' => false, 'body' => 'новое', 'published_at' => '2026-12-20T10:00:00Z',
                    'assets' => [
                        ['name' => 'vampn-1.2.0.apk', 'size' => strlen($apk), 'browser_download_url' => 'https://gh.test/a/vampn-1.2.0.apk', 'digest' => 'sha256:'.hash('sha256', $apk)],
                        ['name' => 'SHA256SUMS', 'size' => 90, 'browser_download_url' => 'https://gh.test/a/SHA256SUMS'],
                    ]],
                ['tag_name' => 'mobile-v1.10.0', 'draft' => true, 'prerelease' => false, 'assets' => []],          // черновик - мимо
                ['tag_name' => 'mobile-v1.1.0', 'draft' => false, 'prerelease' => false, 'body' => '', 'published_at' => '2026-12-01T10:00:00Z',
                    'assets' => [
                        ['name' => 'vampn-1.1.0.apk', 'size' => strlen($old), 'browser_download_url' => 'https://gh.test/b/vampn-1.1.0.apk'],
                        ['name' => 'SHA256SUMS', 'size' => 90, 'browser_download_url' => 'https://gh.test/b/SHA256SUMS'],
                    ]],
                ['tag_name' => 'desktop-v0.2.0', 'draft' => false, 'prerelease' => false, 'body' => '', 'assets' => []],
            ]),
            'gh.test/a/SHA256SUMS' => Http::response("{$sum}  vampn-1.2.0.apk\n"),
            'gh.test/a/vampn-1.2.0.apk' => Http::response($apk),
            'gh.test/b/SHA256SUMS' => Http::response(hash('sha256', $old)."  vampn-1.1.0.apk\n"),
            'gh.test/b/vampn-1.1.0.apk' => Http::response($old),
        ];
        Http::fake(function ($request) use ($routes) {
            if ($this->down) {
                return Http::response('', 503);
            }
            foreach ($routes as $pattern => $response) {
                if (\Illuminate\Support\Str::is($pattern, preg_replace('#^https?://#', '', $request->url()))) {
                    return $response;
                }
            }
            return Http::response('', 404);
        });
    }

    public function test_latest_android_and_download_checked_by_sha256(): void
    {
        $apk = random_bytes(5000);
        $this->fakeGithub($apk);
        $l = $this->getJson('/v1/app/latest?platform=android')->assertOk()->json();
        $this->assertSame(['android', '1.2.0', 'mobile-v1.2.0', 'vampn-1.2.0.apk', strlen($apk), hash('sha256', $apk), 'новое'],
            [$l['platform'], $l['version'], $l['tag'], $l['file'], $l['size'], $l['sha256'], $l['notes']]);
        $this->assertStringEndsWith('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk', $l['url']);
        $this->getJson('/v1/app/latest?platform=windows')->assertOk()->assertExactJson(['platform' => 'windows', 'version' => null]);
        $this->getJson('/v1/app/latest?platform=nokia')->assertStatus(400);

        $r = $this->get('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk')->assertOk();
        $this->assertSame($apk, file_get_contents($r->baseResponse->getFile()->getPathname()));
        $this->assertSame(hash('sha256', $apk), $r->headers->get('X-Content-SHA256'));
        $this->assertSame('application/vnd.android.package-archive', $r->headers->get('Content-Type'));
        // второй раз - с диска, GitHub не нужен
        $this->down = true;
        $this->get('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk')->assertOk();
        $this->get('/v1/app/download/mobile-v1.2.0/../../etc/passwd')->assertNotFound();
        $this->get('/v1/app/download/mobile-v1.2.0/vampn-9.apk')->assertNotFound();
    }

    public function test_tampered_file_is_not_served(): void
    {
        $this->fakeGithub('подменённый файл', hash('sha256', 'настоящий файл'));
        $this->getJson('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk')->assertStatus(502);
        $this->assertFileDoesNotExist($this->dir.'/mobile-v1.2.0/vampn-1.2.0.apk');
    }

    public function test_github_down_uses_last_known_list(): void
    {
        $this->fakeGithub('x');
        $this->getJson('/v1/app/latest?platform=android')->assertOk()->assertJson(['version' => '1.2.0']);
        cache()->forget('vampn.releases.list');
        $this->down = true;
        $this->getJson('/v1/app/latest?platform=android')->assertOk()->assertJson(['version' => '1.2.0']);
        cache()->flush();
        $this->getJson('/v1/app/latest?platform=android')->assertStatus(502);
    }
}
