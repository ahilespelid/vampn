<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AppReleaseTest extends TestCase
{
    private string $dir;

    /** что лежит на сайте: имя => содержимое */
    private array $site = [];

    /** сайт «упал»: все запросы к нему - 503 */
    private bool $down = false;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/vampn-releases-'.getmypid();
        File::deleteDirectory($this->dir);
        config(['vampn.releases.dir' => $this->dir, 'vampn.releases.url' => 'https://site.test/download']);
        cache()->flush();
        Http::preventStrayRequests();
        Http::fake(function ($request) {
            if ($this->down) {
                return Http::response('', 503);
            }
            $name = str_replace('https://site.test/download/', '', $request->url());
            return isset($this->site[$name]) ? Http::response($this->site[$name]) : Http::response('', 404);
        });
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function release(array $entries): void
    {
        $this->site['release.json'] = json_encode($entries);
        cache()->forget('vampn.releases.site.release.json');
    }

    private function entry(string $version, string $body, array $over = []): array
    {
        return $over + ['version' => $version, 'size' => strlen($body), 'sha256' => hash('sha256', $body), 'notes' => 'новое', 'published_at' => '2026-12-27T10:00:00Z'];
    }

    public function test_file_on_site_without_release_updates_nobody(): void
    {
        $this->site['vampn-setup-0.2.3.exe'] = 'сборка для проверки';
        foreach (['windows', 'android', 'macos-arm64', 'macos-x64'] as $p) {
            $this->getJson("/v1/app/latest?platform={$p}")->assertOk()->assertExactJson(['platform' => $p, 'version' => null]);
        }
        $this->get('/v1/app/download/desktop-v0.2.3/vampn-setup-0.2.3.exe')->assertNotFound();
        $this->getJson('/v1/app/latest?platform=nokia')->assertStatus(400);
    }

    public function test_latest_android_and_download_checked_by_sha256(): void
    {
        $apk = random_bytes(5000);
        $this->site['vampn-1.2.0.apk'] = $apk;
        $this->release(['android' => $this->entry('1.2.0', $apk)]);
        $l = $this->getJson('/v1/app/latest?platform=android')->assertOk()->json();
        $this->assertSame(['android', '1.2.0', 'mobile-v1.2.0', 'vampn-1.2.0.apk', strlen($apk), hash('sha256', $apk), 'новое'],
            [$l['platform'], $l['version'], $l['tag'], $l['file'], $l['size'], $l['sha256'], $l['notes']]);
        $this->assertStringEndsWith('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk', $l['url']);
        $this->getJson('/v1/app/latest?platform=windows')->assertOk()->assertExactJson(['platform' => 'windows', 'version' => null]);

        $r = $this->get('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk')->assertOk();
        $this->assertSame($apk, file_get_contents($r->baseResponse->getFile()->getPathname()));
        $this->assertSame(hash('sha256', $apk), $r->headers->get('X-Content-SHA256'));
        $this->assertSame('application/vnd.android.package-archive', $r->headers->get('Content-Type'));
        // второй раз - с диска, сайт не нужен
        $this->down = true;
        $this->get('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk')->assertOk();
        $this->get('/v1/app/download/mobile-v1.2.0/../../etc/passwd')->assertNotFound();
        $this->get('/v1/app/download/mobile-v1.2.0/vampn-9.apk')->assertNotFound();
        $this->get('/v1/app/download/desktop-v1.2.0/vampn-1.2.0.apk')->assertNotFound();
    }

    /** Имена и адреса такие, каких ждут уже установленные vampn; для Mac на сайте один пакет на оба процессора. */
    public function test_installed_desktop_gets_file_names_it_expects(): void
    {
        $this->site += ['vampn-setup-0.2.3.exe' => 'exe', 'vampn-0.2.3.pkg' => 'pkg'];
        $this->release(['windows' => $this->entry('0.2.3', 'exe'), 'macos' => $this->entry('0.2.3', 'pkg')]);
        foreach (['windows' => ['vampn-setup-0.2.3.exe', 'exe'], 'macos-arm64' => ['vampn-0.2.3-osx-arm64.pkg', 'pkg'], 'macos-x64' => ['vampn-0.2.3-osx-x64.pkg', 'pkg']] as $p => [$file, $body]) {
            $l = $this->getJson("/v1/app/latest?platform={$p}")->assertOk()->json();
            $this->assertSame([$file, 'desktop-v0.2.3', hash('sha256', $body)], [$l['file'], $l['tag'], $l['sha256']]);
            $r = $this->get(parse_url($l['url'], PHP_URL_PATH))->assertOk();
            $this->assertSame($body, file_get_contents($r->baseResponse->getFile()->getPathname()));
        }
    }

    private function ask(string $ip): ?string
    {
        return $this->getJson('/v1/app/latest?platform=windows', ['X-Forwarded-For' => $ip])->assertOk()->json('version');
    }

    /** Пробный выпуск видит только указанный адрес (сервер стоит за Caddy, адрес домашней сети - тоже частный) и только до срока. */
    public function test_trial_release_only_for_given_address(): void
    {
        $this->site += ['vampn-setup-0.2.3.exe' => 'новый', 'vampn-setup-0.2.2.exe' => 'прежний'];
        $this->release(['windows' => $this->entry('0.2.2', 'прежний')]);
        $trial = $this->entry('0.2.3', 'новый', ['ips' => ['192.168.31.1'], 'until' => time() + 3600]);
        $this->site['release-test.json'] = json_encode(['windows' => $trial]);
        $this->assertSame('0.2.3', $this->ask('192.168.31.1'));
        $this->assertSame('0.2.2', $this->ask('203.0.113.7'));
        $this->assertSame('0.2.2', $this->ask('192.168.31.10'));
        $this->getJson('/v1/app/latest?platform=windows', ['X-Forwarded-For' => '192.168.31.1'])->assertJsonMissing(['ips' => ['192.168.31.1']]);
        $r = $this->get('/v1/app/download/desktop-v0.2.3/vampn-setup-0.2.3.exe')->assertOk();
        $this->assertSame('новый', file_get_contents($r->baseResponse->getFile()->getPathname()));

        // всем вышла версия новее пробной
        $this->release(['windows' => $this->entry('0.2.4', 'x')]);
        $this->assertSame('0.2.4', $this->ask('192.168.31.1'));

        $this->release([]);
        $this->travel(2)->hours();
        $this->site['release-test.json'] = json_encode(['windows' => ['until' => time() - 1] + $trial]);
        cache()->flush();
        $this->assertNull($this->ask('192.168.31.1'));
        $this->get('/v1/app/download/desktop-v0.2.3/vampn-setup-0.2.3.exe')->assertNotFound();
    }

    public function test_tampered_file_is_not_served(): void
    {
        $this->site['vampn-1.2.0.apk'] = 'подменённый файл';
        $this->release(['android' => $this->entry('1.2.0', 'настоящий файл')]);
        $this->getJson('/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk')->assertStatus(502);
        $this->assertFileDoesNotExist($this->dir.'/mobile-v1.2.0/vampn-1.2.0.apk');
    }

    public function test_broken_entries_are_skipped(): void
    {
        $this->release([
            'android' => $this->entry('1.2.0', 'x', ['sha256' => 'abc']),
            'windows' => $this->entry('../../0.2.3', 'x'),
            'macos' => $this->entry('0.2.3', 'x', ['size' => 0]),
        ]);
        foreach (['windows', 'android', 'macos-arm64'] as $p) {
            $this->getJson("/v1/app/latest?platform={$p}")->assertOk()->assertJson(['version' => null]);
        }
    }

    public function test_site_down_uses_last_known_release(): void
    {
        $this->release(['android' => $this->entry('1.2.0', 'x')]);
        $this->getJson('/v1/app/latest?platform=android')->assertOk()->assertJson(['version' => '1.2.0']);
        cache()->forget('vampn.releases.site.release.json');
        $this->down = true;
        $this->getJson('/v1/app/latest?platform=android')->assertOk()->assertJson(['version' => '1.2.0']);
        cache()->flush();
        $this->getJson('/v1/app/latest?platform=android')->assertStatus(502);
    }
}
