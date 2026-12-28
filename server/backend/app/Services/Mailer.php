<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Throwable;

/** Письма от API: код входа и короткие текстовые письма. Ключи по почте не ходят: человек берёт их в приложении. */
class Mailer
{
    public function sendCode(string $email, string $code, int $ttlMinutes): bool
    {
        return $this->sendText($email, 'vampn: код входа',
            "Ваш код входа в приложение vampn: {$code}\n\n"
            ."Код действует {$ttlMinutes} минут. Если вы не запрашивали вход, просто проигнорируйте это письмо.\n");
    }

    /** Админ открыл доступ: где взять приложение и как войти. Ключа в письме нет. */
    public function sendWelcome(string $email): bool
    {
        return $this->sendText($email, 'vampn: вам открыт доступ',
            "Здравствуйте!\n\nВам открыт доступ к vampn.\n\n"
            ."1. Скачайте приложение: https://vampn.ru\n"
            ."2. Нажмите «Регистрация», укажите эту почту и придумайте пароль. Если вы уже входили, просто войдите.\n"
            ."3. Нажмите кнопку VPN.\n\nБольше ничего настраивать не нужно.\n");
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
