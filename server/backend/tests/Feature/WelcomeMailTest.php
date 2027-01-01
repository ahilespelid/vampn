<?php

namespace Tests\Feature;

use App\Services\AdminOps;
use App\Services\Mailer;
use Illuminate\Support\Facades\Mail;
use Tests\TestCase;

/** Приветственное письмо: оформлено как сайт, приходит при регистрации и когда доступ открывает админ; ключа в нём нет. */
class WelcomeMailTest extends TestCase
{
    private function signUp(string $email): array
    {
        $this->postJson('/v1/buy/request', ['email' => $email])->assertOk();
        return $this->postJson('/v1/buy/verify', ['email' => $email, 'code' => end($this->mailer->codes)[1]])->assertOk()->json();
    }

    private function sent(): array
    {
        return array_map(fn ($p) => [$p[0], $p[1]], $this->mailer->pages);
    }

    public function test_sign_up_sends_one_letter(): void
    {
        $this->signUp('new@example.com');
        $this->assertSame([['new@example.com', 'vampn: добро пожаловать']], $this->sent());
        $html = $this->mailer->pages[0][2];
        foreach (['Добро пожаловать', 'Вы зарегистрировались в vampn.', 'Войдите с этой почтой.', '>vampn.ru</b>', 'src="cid:'] as $part) {
            $this->assertStringContainsString($part, $html);
        }
        $text = end($this->mailer->texts)[2];
        $this->assertStringContainsString("1. Скачайте приложение на сайте vampn.ru\n2. Войдите с этой почтой.\n3. Нажмите кнопку VPN.", $text);
        $this->assertStringNotContainsString('vpn://', $html.$text);
        // кто уже зарегистрирован, тот просто входит: второго письма нет
        $this->signUp('new@example.com');
        $this->login('new@example.com');
        $this->assertCount(1, $this->mailer->pages);
    }

    public function test_access_opened_by_admin_comes_in_the_same_look(): void
    {
        app(AdminOps::class)->issueAccess('mama@example.com', null, null, 0, 'boss@example.com');
        $this->assertSame([['mama@example.com', 'vampn: вам открыт доступ']], $this->sent());
        $html = $this->mailer->pages[0][2];
        foreach (['Вам открыт доступ к vampn.', 'Нажмите «Регистрация», укажите эту почту и придумайте пароль.', '>vampn.ru</b>', 'src="cid:'] as $part) {
            $this->assertStringContainsString($part, $html);
        }
        $this->assertStringNotContainsString('vpn://', $html.end($this->mailer->texts)[2]);
    }

    public function test_letter_carries_page_text_and_its_picture(): void
    {
        $this->assertTrue((new Mailer)->sendWelcome('new@example.com', opened: false));
        $mail = Mail::mailer()->getSymfonyTransport()->messages()->last()->getOriginalMessage();
        $this->assertSame(['vampn: добро пожаловать', 'new@example.com'], [$mail->getSubject(), $mail->getTo()[0]->getAddress()]);
        $this->assertStringContainsString('на сайте vampn.ru', $mail->getTextBody());
        // со ссылкой на сайт Яндекс письмо не принимает (554, спам)
        $this->assertDoesNotMatchRegularExpression('~href=|https?://~', $mail->getHtmlBody().$mail->getTextBody());
        $parts = $mail->getAttachments();
        $this->assertCount(1, $parts);   // рисунок вложен в письмо: виден и там, где картинки с сайтов не грузятся
        $this->assertSame(['image/jpeg', 'inline', 'vampn.jpg'], [$parts[0]->getMediaType().'/'.$parts[0]->getMediaSubtype(), $parts[0]->getDisposition(), $parts[0]->getFilename()]);
        $this->assertStringContainsString('src="cid:'.$parts[0]->getContentId().'"', $mail->getHtmlBody());
        $this->assertStringNotContainsString('vpn://', $mail->getHtmlBody().$mail->getTextBody());
    }
}
