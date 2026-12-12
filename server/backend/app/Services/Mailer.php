<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Throwable;

/** Письма от API: код входа и короткие текстовые письма. Ключи по-прежнему рассылает сам vampn. */
class Mailer
{
    public function sendCode(string $email, string $code, int $ttlMinutes): bool
    {
        return $this->sendText($email, 'vampn: код входа',
            "Ваш код входа в приложение vampn: {$code}\n\n"
            ."Код действует {$ttlMinutes} минут. Если вы не запрашивали вход, просто проигнорируйте это письмо.\n");
    }

    public function sendText(string $email, string $subject, string $text): bool
    {
        try {
            Mail::raw($text, function ($m) use ($email, $subject) {
                $m->to($email)->subject($subject);
            });
            return true;
        } catch (Throwable $e) {   // письмо не должно ломать ответ API и раскрывать наличие адреса
            Log::error('не удалось отправить письмо: '.class_basename($e));
            return false;
        }
    }
}
