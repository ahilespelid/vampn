<?php

namespace App\Support;

use RuntimeException;

/** Ошибка API: тело ответа {"error": код, "message": текст, ...доп. поля}, как у прежнего API. */
class ApiError extends RuntimeException
{
    public function __construct(public int $status, public string $errorCode, string $message = '', public array $extra = [])
    {
        parent::__construct($message !== '' ? $message : $errorCode);
    }

    public static function badRequest(string $m = '', array $x = []): self { return new self(400, 'bad_request', $m, $x); }
    public static function unauthorized(string $m = '', array $x = []): self { return new self(401, 'unauthorized', $m, $x); }
    public static function invalidCode(string $m = '', array $x = []): self { return new self(401, 'invalid_code', $m, $x); }
    public static function invalidPassword(string $m = '', array $x = []): self { return new self(401, 'invalid_password', $m, $x); }
    public static function weakPassword(string $m = '', array $x = []): self { return new self(422, 'weak_password', $m, $x); }
    public static function paymentRequired(string $m = '', array $x = []): self { return new self(402, 'subscription_required', $m, $x); }
    public static function forbidden(string $m = '', array $x = []): self { return new self(403, 'forbidden', $m, $x); }
    public static function notFound(string $m = '', array $x = []): self { return new self(404, 'not_found', $m, $x); }
    public static function conflict(string $m = '', array $x = []): self { return new self(409, 'conflict', $m, $x); }
    public static function tooLarge(string $m = '', array $x = []): self { return new self(413, 'too_large', $m, $x); }
    public static function locked(string $m = '', array $x = []): self { return new self(429, 'locked', $m, $x); }
    public static function commandFailed(string $m = '', array $x = []): self { return new self(502, 'command_failed', $m, $x); }
    public static function bank(string $m = '', array $x = []): self { return new self(502, 'bank_failed', $m, $x); }
    public static function error(string $m = '', array $x = []): self { return new self(400, 'error', $m, $x); }

    public function body(): array
    {
        return ['error' => $this->errorCode, 'message' => $this->getMessage()] + $this->extra;
    }
}
