<?php

namespace App\Services;

use App\Support\ApiError;
use App\Support\KeyPool;
use App\Support\Security;
use App\Support\Time;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Один ключ - одно устройство. Приложение называет себя заголовком X-Vampn-Device (хеш номера устройства), ключ занимает то,
 * которое первым взяло его настройки. На другое ключ не переносится: его удаляют и создают новый.
 * Прежние версии приложения себя не называют: свободный ключ они берут, занятый - нет.
 */
class KeyDevices
{
    public const HEADER = 'X-Vampn-Device';
    public const BUSY = 'key_busy';

    /** Устройство, с которого пришёл запрос; null - приложение прежней версии или сайт. */
    public static function from(?Request $r = null): ?string
    {
        $id = strtolower(trim((string) ($r ?? request())->header(self::HEADER, '')));
        return preg_match('/^[0-9a-f]{64}$/', $id) ? $id : null;
    }

    private static function named(?Request $r = null): ?string
    {
        return KeyPool::cleanLabel(rawurldecode((string) ($r ?? request())->header(self::HEADER.'-Name', '')));
    }

    private function row(int $keyId): ?object
    {
        return DB::table('key_bindings')->where('key_user_id', $keyId)->first();
    }

    /**
     * Где ключ, глазами этого устройства: here - на нём, other - на другом, free - ещё нигде (или неизвестно где).
     *
     * @return array{place: string, place_name: ?string}
     */
    public function view(int $keyId, ?string $device = null): array
    {
        $b = $this->row($keyId);
        $place = ! $b?->device ? 'free' : ($b->device === ($device ?? self::from()) ? 'here' : 'other');
        return ['place' => $place, 'place_name' => $b?->device ? $b->device_name : null];
    }

    /** Устройство берёт настройки ключа: свободный ключ теперь его, занятый другим - ошибка key_busy. */
    public function take(array $key): void
    {
        $id = (int) $key['id'];
        $device = self::from();
        if ($device === null) {
            DB::table('key_bindings')->insertOrIgnore(['key_user_id' => $id]);   // настройки ушли неизвестно куда
            if ($this->row($id)?->device) {
                throw new ApiError(409, self::BUSY, 'ключ занят другим устройством. Обновите vampn и создайте для этого устройства свой ключ');
            }
            return;
        }
        // одним запросом: из двух устройств, взявших ключ одновременно, он достаётся одному
        DB::statement('INSERT INTO key_bindings (key_user_id,device,device_name,bound_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE '
            .'device_name=IF(device IS NULL,VALUES(device_name),device_name),bound_at=IF(device IS NULL,VALUES(bound_at),bound_at),device=COALESCE(device,VALUES(device))',
            [$id, $device, self::named(), Time::db(Time::now())]);
        $b = $this->row($id);
        if ($b->device !== $device) {
            throw new ApiError(409, self::BUSY, 'ключ уже на другом устройстве', ['name' => $key['name'], 'device' => $b->device_name]);
        }
        if (! empty($key['free'])) {
            $this->spendTrial($device, (string) $key['email']);
        }
    }

    /** Настройки ключа уже где-то есть: перед передачей другому его надо перевыпустить. */
    public function used(int $keyId): bool
    {
        return $this->row($keyId) !== null;
    }

    /** Ключ больше нигде не стоит: удалён, перевыпущен или вернулся к хозяину. */
    public function release(int $keyId): void
    {
        DB::table('key_bindings')->where('key_user_id', $keyId)->delete();
    }

    /** Бесплатные дни на этом устройстве уже были у другой почты. */
    public function trialSpent(string $email, ?string $device = null): bool
    {
        $device ??= self::from();
        return $device !== null && DB::table('trial_devices')->where('device', $device)
            ->where('email', '!=', Security::normalizeEmail($email))->exists();
    }

    public function spendTrial(?string $device, string $email): void
    {
        if ($device !== null && DB::table('trial_devices')->insertOrIgnore(['device' => $device, 'email' => Security::normalizeEmail($email), 'created_at' => Time::db(Time::now())])) {
            Log::info('TRIAL DEVICE '.substr($device, 0, 8));
        }
    }
}
