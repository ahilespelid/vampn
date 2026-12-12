<?php

namespace Tests\Support;

use App\Services\Mailer;

class FakeMailer extends Mailer
{
    public array $codes = [];   // [email, code]
    public array $texts = [];   // [email, subject, text]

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
}
