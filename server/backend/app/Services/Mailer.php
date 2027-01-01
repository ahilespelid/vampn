<?php

namespace App\Services;

use Illuminate\Mail\Mailer as Box;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Throwable;

/**
 * Письма от API: код входа, приветственное письмо и короткие текстовые письма. Ключи по почте не ходят: человек берёт их в приложении.
 * Письма уходят с основного ящика (MAIL_*). Второй (MAIL2_*) аварийный: с него письмо идёт, только когда основной отказал.
 */
class Mailer
{
    /** адрес сайта словами: письма со ссылкой на него Яндекс отвергает как спам */
    public const SITE = 'vampn.ru';
    /** об одной и той же беде пишем админу не чаще */
    private const ALARM_MINUTES = 30;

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
            ."1. {$get} на сайте ".self::SITE."\n"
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
        return $this->deliver($email, $subject, fn (Box $box) => $box->raw($text, fn ($m) => $m->to($email)->subject($subject)));
    }

    /** Оформленное письмо: страница из resources/views и тот же текст для почтовых программ, которые оформление не показывают. */
    public function sendPage(string $email, string $subject, string $view, array $data, string $text): bool
    {
        return $this->deliver($email, $subject,
            fn (Box $box) => $box->send(['html' => $view, 'raw' => $text], $data, fn ($m) => $m->to($email)->subject($subject)));
    }

    /** Ящики из config/mail.php: основной и аварийный, если он задан. */
    public static function boxes(): array
    {
        return array_merge([config('mail.default')], config('mail.mailers.second.username') ? ['second'] : []);
    }

    /** Шлёт с основного, при отказе - с аварийного. Основной отказал - админ узнаёт об этом из Telegram, даже если письмо всё же ушло. */
    private function deliver(string $email, string $subject, callable $send): bool
    {
        $why = [];
        foreach (self::boxes() as $box) {
            if (($error = $this->attempt($box, $email, $subject, $send)) === null) {
                if ($why) {
                    $this->alarm('spare', "✉️ Письмо «{$subject}» ушло с аварийного ящика, основной отказал.", $why);
                }
                return true;
            }
            $why[] = $error;
        }
        $this->alarm('lost', "✉️ Письмо «{$subject}» не ушло ни с одного ящика.", $why);
        return false;
    }

    /** Одна отправка. Возвращает причину отказа: письмо не должно ломать ответ API и раскрывать наличие адреса. */
    private function attempt(string $box, string $email, string $subject, callable $send): ?string
    {
        try {
            $send(Mail::mailer($box));
            return null;
        } catch (Throwable $e) {
            $from = config("mail.mailers.{$box}.from.address") ?? config('mail.from.address');
            $error = $from.': '.mb_substr(str_ireplace($email, '…', preg_replace('/\s+/u', ' ', $e->getMessage()) ?: class_basename($e)), 0, 300);
            Log::error("письмо «{$subject}» не ушло, {$error}");
            return $error;
        }
    }

    private function alarm(string $kind, string $what, array $why): void
    {
        if (Cache::add("vampn.mail.alarm.{$kind}", 1, self::ALARM_MINUTES * 60)) {
            app(Vampn::class)->notify($what."\n".implode("\n", $why));
        }
    }
}
