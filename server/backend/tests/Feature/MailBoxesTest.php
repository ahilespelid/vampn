<?php

namespace Tests\Feature;

use App\Services\Mailer;
use Illuminate\Support\Facades\Mail;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mailer\Transport\AbstractTransport;
use Tests\TestCase;

/** Второй ящик аварийный: с него письмо уходит, только когда основной отказал. */
class MailBoxesTest extends TestCase
{
    private const SPAM = '554 5.7.1 Message rejected under suspicion of SPAM';

    protected function setUp(): void
    {
        parent::setUp();
        Mail::extend('refuses', fn () => new class extends AbstractTransport {
            protected function doSend(SentMessage $message): void
            {
                throw new TransportException('554 5.7.1 Message rejected under suspicion of SPAM: new@example.com');
            }

            public function __toString(): string
            {
                return 'refuses';
            }
        });
        config(['mail.from.name' => 'VamPN', 'mail.mailers.second' => ['transport' => 'array', 'username' => 'second@example.com',
            'from' => ['address' => 'second@example.com', 'name' => 'VamPN']]]);
    }

    private function refuse(string ...$boxes): void
    {
        foreach ($boxes as $box) {
            config(["mail.mailers.{$box}.transport" => 'refuses']);
        }
    }

    /** [отправитель, имя, кому, тема, текст] всех писем ящика. */
    private function sent(string $box): array
    {
        $t = Mail::mailer($box)->getSymfonyTransport();
        return method_exists($t, 'messages') ? $t->messages()->map(fn ($s) => $s->getOriginalMessage())->map(fn ($m) => [
            $m->getFrom()[0]->getAddress(), $m->getFrom()[0]->getName(), $m->getTo()[0]->getAddress(), $m->getSubject(), $m->getTextBody()])->all() : [];
    }

    private function alarms(): array
    {
        return array_column(array_filter($this->vampn->enqueued, fn ($j) => $j[0] === 'notify'), 1);
    }

    /** Все виды писем: код, оформленное и текстовое. */
    private function sendAll(): array
    {
        $m = new Mailer;
        return [$m->sendCode('new@example.com', '4821', 10), $m->sendWelcome('new@example.com', opened: false),
            $m->sendText('new@example.com', 'vampn: оплата подтверждена', 'спасибо')];
    }

    public function test_spare_box_stays_silent_while_the_main_one_works(): void
    {
        $this->assertSame([true, true, true], $this->sendAll());
        $this->assertSame(['vampn: код входа', 'vampn: добро пожаловать', 'vampn: оплата подтверждена'], array_column($this->sent('array'), 3));
        $this->assertSame(['vampn@example.com', 'VamPN'], array_slice($this->sent('array')[0], 0, 2));
        $this->assertSame([], $this->sent('second'));
        $this->assertSame([], $this->alarms());
    }

    public function test_spare_box_takes_the_letter_the_main_one_refused_and_admin_is_told(): void
    {
        $this->refuse('array');
        $this->assertSame([true, true, true], $this->sendAll());
        $this->assertSame(['vampn: код входа', 'vampn: добро пожаловать', 'vampn: оплата подтверждена'], array_column($this->sent('second'), 3));
        $this->assertSame(['second@example.com', 'VamPN', 'new@example.com'], array_slice($this->sent('second')[0], 0, 3));
        $this->assertStringContainsString('4821', $this->sent('second')[0][4]);
        $this->assertCount(1, $this->alarms());   // три письма подряд - одно уведомление
        $this->assertStringContainsString("«vampn: код входа» ушло с аварийного ящика, основной отказал.\nvampn@example.com: ".self::SPAM, $this->alarms()[0]);
        $this->assertStringNotContainsString('4821', $this->alarms()[0]);
        $this->assertStringNotContainsString('new@example.com', $this->alarms()[0]);
    }

    public function test_admin_is_told_when_no_box_takes_the_letter(): void
    {
        $this->refuse('array');
        $this->sendAll();
        $this->refuse('array', 'second');
        Mail::purge('second');
        $this->assertSame([false, false, false], $this->sendAll());
        $this->assertCount(2, $this->alarms());   // прежнее уведомление об аварийном это не заглушает
        $text = $this->alarms()[1];
        foreach (['«vampn: код входа» не ушло ни с одного ящика.', 'vampn@example.com: '.self::SPAM, 'second@example.com: '.self::SPAM] as $part) {
            $this->assertStringContainsString($part, $text);
        }
        $this->assertStringNotContainsString('4821', $text);              // ни кода,
        $this->assertStringNotContainsString('new@example.com', $text);   // ни адреса человека
        $this->travel(31)->minutes();
        $this->sendAll();
        $this->assertCount(3, $this->alarms());
    }

    public function test_one_box_works_as_before(): void
    {
        config(['mail.mailers.second.username' => null]);
        $this->assertSame([true, true, true], $this->sendAll());
        $this->assertCount(3, $this->sent('array'));
        $this->refuse('array');
        Mail::purge('array');
        $this->assertSame([false, false, false], $this->sendAll());
    }
}
