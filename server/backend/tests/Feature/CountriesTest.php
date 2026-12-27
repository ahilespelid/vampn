<?php

namespace Tests\Feature;

use App\Services\Countries;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class CountriesTest extends TestCase
{
    private function mark(array $ips): array
    {
        $cells = [];
        foreach ($ips as $cell => $ip) {
            $cells[] = ['cell' => $cell, 'ip' => $ip];
        }
        return array_column(app(Countries::class)->mark($cells), 'country', 'cell');
    }

    public function test_country_by_address_is_remembered_and_manual_wins(): void
    {
        config(['vampn.countries.url' => 'https://geo.test/%s', 'vampn.countries.cells' => '3:nl, 4:DE']);
        Http::fake(['geo.test/192.0.2.1' => Http::response(['country' => 'FI']), 'geo.test/*' => Http::response('', 500)]);
        $want = [1 => 'FI', 2 => null, 3 => 'NL', 4 => 'DE', 5 => null];
        $ips = [1 => '192.0.2.1', 2 => '192.0.2.2', 3 => '192.0.2.3', 4 => null, 5 => null];
        $this->assertSame($want, $this->mark($ips));
        $this->assertSame($want, $this->mark($ips));
        Http::assertSentCount(2);   // второй раз - из памяти, и удача, и неудача
    }

    public function test_site_down_is_asked_once_per_request(): void
    {
        config(['vampn.countries.url' => 'https://geo.test/%s']);
        Http::fake(['geo.test/*' => Http::failedConnection()]);
        $this->assertSame([1 => null, 2 => null, 3 => null], $this->mark([1 => '192.0.2.1', 2 => '192.0.2.2', 3 => '192.0.2.3']));
        Http::assertSentCount(1);
    }

    public function test_known_country_stays_when_site_is_down(): void
    {
        config(['vampn.countries.url' => 'https://geo.test/%s']);
        Http::fake(['geo.test/*' => Http::sequence()->push(['country' => 'NL'])->whenEmpty(Http::response('', 500))]);
        $this->assertSame([1 => 'NL'], $this->mark([1 => '192.0.2.1']));
        $this->travel(31)->days();
        $this->assertSame([1 => 'NL'], $this->mark([1 => '192.0.2.1']));   // спросили заново, ответа нет - показываем прежнюю
        $this->assertSame([1 => 'NL'], $this->mark([1 => '192.0.2.1']));
        Http::assertSentCount(2);
    }

    public function test_broken_cache_does_not_break_the_key(): void
    {
        config(['vampn.countries.url' => 'https://geo.test/%s', 'vampn.countries.cells' => '2:NL']);
        Cache::shouldReceive('get')->andThrow(new \RuntimeException('нет кэша'));
        $this->assertSame([1 => null, 2 => 'NL'], $this->mark([1 => '192.0.2.1', 2 => '192.0.2.2']));
    }

    public function test_off_means_no_requests(): void
    {
        Http::fake();
        $this->assertSame([1 => null], $this->mark([1 => '192.0.2.1']));
        Http::assertNothingSent();
    }
}
