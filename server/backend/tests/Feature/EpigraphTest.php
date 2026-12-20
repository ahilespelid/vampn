<?php

namespace Tests\Feature;

use App\Filament\Pages\EpigraphPage;
use App\Models\Epigraph;
use App\Models\User;
use Livewire\Livewire;
use Tests\TestCase;

class EpigraphTest extends TestCase
{
    private string $verse = "Первая строка\r\nвторая строка   \n\n\n\nтретья строка\nпоследняя\n\n";

    public function test_cabinet_page_for_everyone_with_intro_and_epigraph(): void
    {
        Epigraph::store(['title' => 'Название', 'body' => $this->verse, 'author' => 'Рама IIII', 'shown' => true], 'boss@example.com');
        $html = $this->get('/')->assertOk()->assertHeader('Cache-Control')->getContent();
        $this->assertStringContainsString('vampn/cabinet.js', $html);
        $this->assertStringContainsString('vampn/night.js', $html);
        $this->assertStringContainsString('id="vp-intro"', $html);
        $this->assertStringContainsString('data-epi="4"', $html);
        $this->assertStringContainsString('vp-epi-last', $html);
        $this->assertStringContainsString('#vp-intro .vp-epi', $html);   // стили заставки - те же, что у админки
        $this->assertStringContainsString('#vp-intro .vp-epi', $this->get('/admin/login')->getContent());
    }

    public function test_share_link_opens_cabinet_and_app_links_file(): void
    {
        $this->get('/share/ABCDEFGHIJKLMNOPQRSTUVWX')->assertOk()->assertSee('vampn/cabinet.js', false);
        $this->get('/share/bad')->assertNotFound();
        $j = $this->getJson('/.well-known/assetlinks.json')->assertOk()->json();
        $this->assertSame('com.vampn', $j[0]['target']['package_name']);
        $this->assertCount(1, $j[0]['target']['sha256_cert_fingerprints']);
        $this->assertSame(95, strlen($j[0]['target']['sha256_cert_fingerprints'][0]));
    }

    public function test_normalize_keeps_stanzas_and_trims(): void
    {
        $this->assertSame("Первая строка\nвторая строка\n\nтретья строка\nпоследняя", Epigraph::normalize("\n\n".$this->verse));
    }

    public function test_api_returns_null_until_filled_and_hides_when_off(): void
    {
        $this->user('ivan', 'ivan@example.com');
        $ivan = $this->login('ivan@example.com');
        $this->as($ivan)->getJson('/v1/epigraph')->assertOk()->assertExactJson(['epigraph' => null]);
        $this->withHeaders(['Authorization' => ''])->getJson('/v1/epigraph')->assertOk();   // заставка до входа

        Epigraph::store(['title' => 'Название', 'body' => $this->verse, 'author' => 'Рама IIII', 'shown' => true], 'boss@example.com');
        $r = $this->as($ivan)->getJson('/v1/epigraph')->assertOk()->json('epigraph');
        $this->assertSame('Название', $r['title']);
        $this->assertSame('Рама IIII', $r['author']);
        $this->assertSame(['Первая строка', 'вторая строка', '', 'третья строка', 'последняя'], $r['lines']);

        Epigraph::store(['title' => 'Название', 'body' => $this->verse, 'author' => 'Рама IIII', 'shown' => false], 'boss@example.com');
        $this->as($ivan)->getJson('/v1/epigraph')->assertOk()->assertExactJson(['epigraph' => null]);
    }

    public function test_admin_page_saves_and_intro_shows_lines(): void
    {
        $boss = $this->user('boss', 'boss@example.com', ['role' => 'admin']);
        $this->actingAs(User::find($boss));
        $this->get('/admin/epigraph')->assertOk()->assertSee('Эпиграф');
        Livewire::test(EpigraphPage::class)
            ->assertSet('data.author', Epigraph::DEFAULT_AUTHOR)
            ->set('data.title', 'Название')
            ->set('data.body', $this->verse)
            ->set('data.shown', true)
            ->call('save')
            ->assertHasNoErrors();
        $this->assertDatabaseHas('epigraph', ['id' => 1, 'title' => 'Название', 'author' => 'Рама IIII', 'updated_by' => 'boss@example.com']);

        // вход в админку: эпиграф во вступлении, последняя строка помечена, строфы разделены
        auth()->logout();
        $page = $this->get('/admin/login')->assertOk()->getContent();
        $this->assertStringContainsString('data-epi="4"', $page);
        $this->assertStringContainsString('vp-epi-last" style="--i: 3">последняя', $page);
        $this->assertSame(1, substr_count($page, 'class="vp-epi-gap"'));
        $this->assertStringContainsString('Рама IIII', $page);
        $this->assertStringContainsString('data-vp-replay', $page);   // кнопка «ещё раз» на карточке входа
        // на внутренних страницах эпиграф не рисуется
        $this->actingAs(User::find($boss));
        $inner = $this->get('/admin/epigraph')->getContent();
        $this->assertStringNotContainsString('class="vp-epi-line', $inner);
        $this->assertStringNotContainsString('data-vp-replay', $inner);
    }

    public function test_ordinary_user_cannot_open_admin_page(): void
    {
        $ivan = $this->user('ivan', 'ivan@example.com');
        $this->actingAs(User::find($ivan))->get('/admin/epigraph')->assertForbidden();
    }
}
