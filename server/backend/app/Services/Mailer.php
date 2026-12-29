<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Throwable;

/** Письма от API: код входа, приветственное письмо и короткие текстовые письма. Ключи по почте не ходят: человек берёт их в приложении. */
class Mailer
{
    public const SITE = 'https://vampn.ru';

    public function sendCode(string $email, string $code, int $ttlMinutes): bool
    {
        return $this->sendText($email, 'vampn: код входа',
            "Ваш код входа в приложение vampn: {$code}\n\n"
            ."Код действует {$ttlMinutes} минут. Если вы не запрашивали вход, просто проигнорируйте это письмо.\n");
    }

    /**
     * Приветственное письмо в стиле сайта: где взять приложение и как войти. Ключа в письме нет.
     * $opened - доступ открыл админ; иначе человек только что зарегистрировался сам.
     */
    public function sendWelcome(string $email, bool $opened = true): bool
    {
        $w = self::welcome($opened);
        [$get, $enter, $press] = $w['steps'];
        return $this->sendPage($email, $w['subject'], 'mail.welcome', $w + ['site' => self::SITE],
            "Здравствуйте!\n\n{$w['lead']}\n\n"
            ."1. {$get}: ".self::SITE."\n"
            ."2. {$enter}\n"
            ."3. {$press}\n\n{$w['tail']}\n");
    }

    /** Слова приветственного письма: одни и те же в оформленном письме и в его текстовой версии. */
    public static function welcome(bool $opened): array
    {
        return [
            'subject' => $opened ? 'vampn: вам открыт доступ' : 'vampn: добро пожаловать',
            'title' => 'Добро пожаловать',
            'lead' => $opened ? 'Вам открыт доступ к vampn.' : 'Вы зарегистрировались в vampn.',
            'steps' => [
                'Скачайте приложение',
                $opened ? 'Нажмите «Регистрация», укажите эту почту и придумайте пароль. Если вы уже входили, просто войдите.' : 'Войдите с этой почтой.',
                'Нажмите кнопку VPN.',
            ],
            'tail' => 'Больше ничего настраивать не нужно.',
        ];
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

    /** Оформленное письмо: страница из resources/views и тот же текст для почтовых программ, которые оформление не показывают. */
    public function sendPage(string $email, string $subject, string $view, array $data, string $text): bool
    {
        try {
            Mail::send(['html' => $view, 'raw' => $text], $data, function ($m) use ($email, $subject) {
                $m->to($email)->subject($subject);
            });
            return true;
        } catch (Throwable $e) {
            Log::error('не удалось отправить письмо: '.class_basename($e));
            return false;
        }
    }
}
