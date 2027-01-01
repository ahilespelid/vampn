<?php

namespace Tests\Feature;

use App\Services\Mailer;
use Illuminate\Support\Defer\DeferredCallbackCollection;
use Illuminate\Support\Facades\Mail;
use Symfony\Component\Mailer\Exception\TransportException;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mailer\Transport\AbstractTransport;
use Tests\TestCase;

/** Два ящика: код входа уходит с обоих, остальные письма - со второго, а основной запасной. */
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

    private function afterResponse(): void
    {
        $this->app->make(DeferredCallbackCollection::class)->invoke();
    }

    private function alarms(): array
    {
        return array_column(array_filter($this->vampn->enqueued, fn ($j) => $j[0] === 'notify'), 1);
    }

    public function test_code_goes_from_both_boxes_and_the_second_does_not_hold_the_answer(): void
    {
        $this->assertTrue((new Mailer)->sendCode('new@example.com', '4821', 10));
        $this->assertCount(1, $this->sent('array'));
        $this->assertSame([], $this->sent('second'));
        $this->afterResponse();
        [$a, $b] = [$this->sent('array')[0], $this->sent('second')[0]];
        $this->assertSame([['vampn@example.com', 'VamPN'], ['second@example.com', 'VamPN']], [array_slice($a, 0, 2), array_slice($b, 0, 2)]);
        $this->assertSame(array_slice($a, 2), array_slice($b, 2));   // кому, тема и текст с кодом одни и те же
        $this->assertStringContainsString('4821', $b[4]);
        $this->assertSame([], $this->alarms());
    }

    public function test_code_goes_from_the_second_box_at_once_when_the_first_refuses(): void
    {
        $this->refuse('array');
        $this->assertTrue((new Mailer)->sendCode('new@example.com', '4821', 10));
        $this->assertCount(1, $this->sent('second'));
        $this->afterResponse();
        $this->assertCount(1, $this->sent('second'));
        $this->assertSame([], $this->alarms());
    }

    public function test_second_box_refusing_the_code_is_not_an_alarm(): void
    {
        $this->refuse('second');
        $this->assertTrue((new Mailer)->sendCode('new@example.com', '4821', 10));
        $this->afterResponse();
        $this->assertCount(1, $this->sent('array'));
        $this->assertSame([], $this->alarms());
    }

    public function test_other_letters_go_once_from_the_second_box(): void
    {
        $this->assertTrue((new Mailer)->sendWelcome('new@example.com', opened: false));
        $this->assertTrue((new Mailer)->sendText('new@example.com', 'vampn: оплата подтверждена', 'спасибо'));
        $this->afterResponse();
        $this->assertSame([], $this->sent('array'));
        $this->assertSame(['vampn: добро пожаловать', 'vampn: оплата подтверждена'], array_column($this->sent('second'), 3));
        $this->assertSame(['second@example.com'], array_values(array_unique(array_column($this->sent('second'), 0))));
    }

    public function test_other_letters_fall_back_to_the_first_box(): void
    {
        $this->refuse('second');
        $this->assertTrue((new Mailer)->sendWelcome('new@example.com', opened: false));
        $this->assertSame(['vampn@example.com'], array_column($this->sent('array'), 0));
        $this->assertSame([], $this->alarms());
    }

    public function test_admin_is_told_once_when_no_box_takes_the_letter(): void
    {
        $this->refuse('array', 'second');
        $this->assertFalse((new Mailer)->sendCode('new@example.com', '4821', 10));
        $this->assertFalse((new Mailer)->sendWelcome('new@example.com', opened: false));
        $this->assertCount(1, $this->alarms());
        $text = $this->alarms()[0];
        foreach (['«vampn: код входа»', 'vampn@example.com: '.self::SPAM, 'second@example.com: '.self::SPAM] as $part) {
            $this->assertStringContainsString($part, $text);
        }
        $this->assertStringNotContainsString('4821', $text);              // ни кода,
        $this->assertStringNotContainsString('new@example.com', $text);   // ни адреса человека
        $this->travel(31)->minutes();
        (new Mailer)->sendText('new@example.com', 'vampn: подписка закончилась', 'x');
        $this->assertCount(2, $this->alarms());
    }

    public function test_one_box_works_as_before(): void
    {
        config(['mail.mailers.second.username' => null]);
        $this->assertTrue((new Mailer)->sendCode('new@example.com', '4821', 10));
        $this->assertTrue((new Mailer)->sendText('new@example.com', 'тема', 'текст'));
        $this->afterResponse();
        $this->assertCount(2, $this->sent('array'));
    }
}
