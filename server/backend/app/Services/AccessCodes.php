<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\Security;
use App\Support\Subs;
use App\Support\Time;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/** Коды доступа: владелец отдаёт код человеку, тот вводит его вместо оплаты. Код срабатывает один раз. */
class AccessCodes
{
    /** без похожих знаков (0 и O, 1, I и L): код диктуют и переписывают руками */
    private const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    public const FAIL_LIMIT = 10;
    public const FAIL_SECONDS = 3600;

    public function __construct(private Store $store, private Subscriptions $subs) {}

    /**
     * @param  ?int  $months  срок из тарифов; null - бесплатно, без срока
     * @return array{id: int, code: string, note: ?string, months: ?int}
     */
    public function issue(?string $note, ?int $months, string $by): array
    {
        if ($months !== null) {
            Subs::planTotal($months);   // только сроки, которые есть в тарифах
        }
        $note = mb_substr(trim((string) $note), 0, 120) ?: null;
        while (true) {
            $code = 'VAMP-'.$this->letters().'-'.$this->letters();
            try {
                $id = DB::table('access_codes')->insertGetId(['code' => $code, 'note' => $note, 'months' => $months, 'created_by' => $by,
                    'created_at' => Time::db(Time::now())]);
                Log::warning("ACCESS CODE #{$id} issued by {$by}");
                return ['id' => (int) $id, 'code' => $code, 'note' => $note, 'months' => $months];
            } catch (UniqueConstraintViolationException) {
                // такой код уже есть - берём другой
            }
        }
    }

    public function cancel(int $id): void
    {
        $done = DB::table('access_codes')->where('id', $id)->whereNull('used_at')->whereNull('cancelled_at')
            ->update(['cancelled_at' => Time::db(Time::now())]);
        if (! $done) {
            throw ApiError::conflict('код уже использован или отменён');
        }
    }

    /** Ввести код: доступ открывается, ключ включается. @return array{months: ?int, note: string} */
    public function redeem(string $text, string $email): array
    {
        $email = Security::normalizeEmail($email);
        $now = Time::now();
        $scope = 'code:'.hash('sha256', $email);
        if ($until = $this->store->getLock($scope, $now)) {
            throw ApiError::locked('слишком много попыток, повторите позже', ['retry_after' => (int) $now->diffInSeconds($until)]);
        }
        // ответ на прошлый ввод мог не дойти: свой же код второй раз ничего не меняет и не пугает ошибкой
        $own = DB::table('access_codes')->where('code', self::normalize($text))->where('used_by', $email)->first();
        if ($own) {
            return ['months' => $own->months !== null ? (int) $own->months : null, 'note' => ''];
        }
        foreach ($this->store->loginAccountsByEmail($email) as $a) {
            if ($a['role'] === 'admin' || $a['subscription_exempt']) {
                throw ApiError::conflict('код не нужен: у вас и так доступ без оплаты');
            }
        }
        $row = DB::table('access_codes')->where('code', self::normalize($text))->whereNull('cancelled_at')->first();
        if (! $row) {
            $this->store->addFail($scope, $now, self::FAIL_LIMIT, self::FAIL_SECONDS);
            throw ApiError::notFound('такого кода нет: проверьте, как он написан');
        }
        // занять код одним запросом: если его вводят двое сразу, доступ получит только один
        $mine = DB::table('access_codes')->where('id', $row->id)->whereNull('used_at')->whereNull('cancelled_at')
            ->update(['used_by' => $email, 'used_at' => Time::db($now)]);
        if (! $mine) {
            throw ApiError::conflict('этот код уже использован');
        }
        try {
            $note = $this->subs->open($email, $row->months !== null ? (int) $row->months : null, $now);
        } catch (\Throwable $e) {   // доступ не открылся - код остаётся у человека
            DB::table('access_codes')->where('id', $row->id)->update(['used_by' => null, 'used_at' => null]);
            throw $e;
        }
        $this->store->clearFails($scope);
        Log::warning("ACCESS CODE #{$row->id} used by {$email}");
        return ['months' => $row->months !== null ? (int) $row->months : null, 'note' => $note];
    }

    /** «vamp 7k2m 9qxd» и «VAMP-7K2M-9QXD» - один и тот же код. */
    private static function normalize(string $text): string
    {
        $t = preg_replace('/[^A-Z0-9]/', '', strtoupper($text));
        $t = str_starts_with($t, 'VAMP') ? substr($t, 4) : $t;
        return 'VAMP-'.substr($t, 0, 4).'-'.substr($t, 4, 8);
    }

    private function letters(): string
    {
        $s = '';
        for ($i = 0; $i < 4; $i++) {
            $s .= self::LETTERS[random_int(0, strlen(self::LETTERS) - 1)];
        }
        return $s;
    }
}
