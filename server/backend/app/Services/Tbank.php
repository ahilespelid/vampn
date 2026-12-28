<?php

namespace App\Services;

use App\Support\ApiError;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Интернет-эквайринг Т-Банка: счёт (Init) и его состояние (GetState). Карту, СБП или QR человек выбирает на странице банка,
 * данные карты к нам не попадают. Терминал и пароль - только в .env (TBANK_TERMINAL, TBANK_PASSWORD).
 */
class Tbank
{
    /** Деньги получены. AUTHORIZED - ещё нет: они только удержаны на карте. */
    public const PAID = 'CONFIRMED';
    /** Деньги вернулись целиком. */
    public const RETURNED = ['REFUNDED', 'REVERSED'];
    /** По этому счёту заплатить уже нельзя. */
    public const CLOSED = ['CANCELED', 'DEADLINE_EXPIRED'];

    public function ready(): bool
    {
        return $this->terminal() !== '' && $this->password() !== '';
    }

    /** Счёт в банке. @return array{0: string, 1: string} номер платежа и адрес страницы оплаты */
    public function init(array $order, string $what): array
    {
        $kopecks = (int) $order['amount'] * 100;
        $body = [
            'Amount' => $kopecks,
            'OrderId' => $this->orderId((int) $order['id']),
            'Description' => $what,
            'PayType' => 'O',   // списать сразу
            'NotificationURL' => rtrim((string) config('app.url'), '/').'/v1/tbank/notify',
            // SuccessURL и FailURL не передаём: с ними банк уводит на сайт, не показав, прошла ли оплата
        ];
        if ($tax = (string) config('vampn.tbank.taxation')) {   // к магазину подключена касса: чек человеку отправит банк
            $body['Receipt'] = ['Email' => $order['email'], 'Taxation' => $tax, 'Items' => [[
                'Name' => $what, 'Price' => $kopecks, 'Quantity' => 1, 'Amount' => $kopecks, 'Tax' => (string) config('vampn.tbank.tax'),
                'PaymentMethod' => 'full_payment', 'PaymentObject' => 'service',
            ]]];
        }
        $r = $this->call('Init', $body);
        if (empty($r['PaymentId']) || ! str_starts_with((string) ($r['PaymentURL'] ?? ''), 'http')) {
            throw ApiError::bank('банк не открыл страницу оплаты, попробуйте ещё раз');
        }
        return [(string) $r['PaymentId'], (string) $r['PaymentURL']];
    }

    /** Что банк знает о платеже (Status, Amount, OrderId, PaymentId). */
    public function state(string $paymentId): array
    {
        return $this->call('GetState', ['PaymentId' => $paymentId]);
    }

    /** Уведомление прислал банк: подпись сходится и терминал наш. */
    public function genuine(array $n): bool
    {
        return $this->ready() && is_string($n['Token'] ?? null) && ($n['TerminalKey'] ?? null) === $this->terminal()
            && hash_equals($this->token($n), strtolower($n['Token']));
    }

    public function orderId(int $id): string
    {
        return config('vampn.tbank.prefix').$id;
    }

    /** Подпись: простые поля вместе с паролем по алфавиту, значения подряд, SHA-256. Вложенные (Receipt, DATA) не участвуют. */
    public function token(array $fields): string
    {
        unset($fields['Token']);
        $fields = array_filter($fields, fn ($v) => $v !== null && ! is_array($v));
        $fields['Password'] = $this->password();
        ksort($fields, SORT_STRING);
        return hash('sha256', implode('', array_map(fn ($v) => is_bool($v) ? ($v ? 'true' : 'false') : (string) $v, $fields)));
    }

    private function call(string $method, array $body): array
    {
        $body = ['TerminalKey' => $this->terminal()] + $body;
        $body['Token'] = $this->token($body);
        try {
            $r = Http::timeout(15)->connectTimeout(7)->withOptions(['verify' => $this->trusted()])->asJson()->acceptJson()
                ->post(rtrim((string) config('vampn.tbank.url'), '/').'/'.$method, $body)->json();
        } catch (Throwable $e) {
            Log::error("TBANK {$method}: нет связи (".$e::class.') '.$e->getMessage());
            throw ApiError::bank('банк не отвечает, попробуйте ещё раз');
        }
        if (! is_array($r) || ($r['Success'] ?? false) !== true) {
            Log::error("TBANK {$method}: отказ ".(is_array($r) ? ($r['ErrorCode'] ?? '?').' '.($r['Message'] ?? '').' '.($r['Details'] ?? '') : 'непонятный ответ'));
            throw ApiError::bank('банк не принял запрос, попробуйте позже');
        }
        return $r;
    }

    /** Обычные корневые сертификаты и российский: банк переходит на него, а в системе его нет. Проверка не отключается. */
    private function trusted(): string|bool
    {
        $own = (string) config('vampn.tbank.ca');
        $system = openssl_get_cert_locations()['default_cert_file'];
        $system = is_file($system) ? $system : '/etc/ssl/certs/ca-certificates.crt';
        if ($own === '' || ! is_file($own)) {
            return true;
        }
        if (! is_file($system)) {
            return $own;
        }
        $both = sys_get_temp_dir().'/vampn-bank-ca-'.md5($own.filemtime($own).filemtime($system)).'.pem';
        if (! is_file($both)) {
            file_put_contents($both.getmypid(), file_get_contents($system)."\n".file_get_contents($own));
            rename($both.getmypid(), $both);
        }
        return $both;
    }

    private function terminal(): string
    {
        return (string) config('vampn.tbank.terminal');
    }

    private function password(): string
    {
        return (string) config('vampn.tbank.password');
    }
}
