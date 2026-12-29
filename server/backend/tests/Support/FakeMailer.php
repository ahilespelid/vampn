<?php

namespace Tests\Support;

use App\Services\Mailer;
use Illuminate\Support\Facades\Mail;

class FakeMailer extends Mailer
{
    public array $codes = [];   // [email, code]
    public array $texts = [];   // [email, subject, text]
    public array $pages = [];   // [email, subject, html] - оформленные письма; их текстовая версия лежит и в $texts

    public function sendCode(string $email, string $code, int $ttlMinutes): bool
    {
        $this->codes[] = [$email, $code];
        return true;
    }

    public function sendText(string $email, string $subject, string $text): bool
    {
        $this->texts[] = [$email, $subject, $text];
        return true;
    }

    /** Страница собирается по-настоящему и уходит в почту-массив (MAIL_MAILER=array): ошибка в оформлении роняет тест. */
    public function sendPage(string $email, string $subject, string $view, array $data, string $text): bool
    {
        Mail::send(['html' => $view, 'raw' => $text], $data, fn ($m) => $m->to($email)->subject($subject));
        $this->texts[] = [$email, $subject, $text];
        $this->pages[] = [$email, $subject, Mail::mailer()->getSymfonyTransport()->messages()->last()->getOriginalMessage()->getHtmlBody()];
        return true;
    }
}
