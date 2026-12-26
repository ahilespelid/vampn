<?php

namespace App\Services;

use Carbon\CarbonImmutable;

/** Кто вошёл: сессия и все учётки (ключи) человека с этой почтой, с которыми можно войти. */
final class Principal
{
    public function __construct(
        public int $sessionId,
        public int $userId,
        public string $email,
        public array $accounts,
        public string $token = '',
        public ?CarbonImmutable $expiresAt = null,
    ) {}

    public function isAdmin(): bool
    {
        foreach ($this->accounts as $a) {
            if ($a['role'] === 'admin') {
                return true;
            }
        }
        return false;
    }

    public function names(): array
    {
        return array_column($this->accounts, 'name');
    }

    public function ids(): array
    {
        return array_map('intval', array_column($this->accounts, 'id'));
    }

    public function role(): string
    {
        return $this->isAdmin() ? 'admin' : 'user';
    }
}
