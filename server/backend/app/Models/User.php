<?php

namespace App\Models;

use Filament\Models\Contracts\FilamentUser;
use Filament\Models\Contracts\HasName;
use Filament\Panel;
use Illuminate\Auth\Authenticatable;
use Illuminate\Contracts\Auth\Authenticatable as AuthenticatableContract;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** Пользователь vampn = ключ (строка users). Пароля нет: в веб-админку входят по коду на почту, только суперадмины. */
class User extends Model implements AuthenticatableContract, FilamentUser, HasName
{
    use Authenticatable;

    protected $table = 'users';
    protected $guarded = ['*'];
    protected $casts = [
        'active' => 'boolean', 'free' => 'boolean', 'trial_until' => 'immutable_datetime', 'in_file' => 'boolean', 'subscription_exempt' => 'boolean', 'cell' => 'integer',
        'revoked_at' => 'datetime', 'paid_until' => 'datetime', 'reminded_at' => 'datetime',
    ];

    public function canAccessPanel(Panel $panel): bool
    {
        return $this->role === 'admin' && $this->active;
    }

    public function getFilamentName(): string
    {
        return $this->email;
    }

    public function getAuthPassword(): string
    {
        return '';
    }

    /** запоминания входа нет: столбца remember_token в users нет */
    public function getRememberTokenName(): string
    {
        return '';
    }

    public function stats(): HasMany
    {
        return $this->hasMany(KeyStat::class, 'key_name', 'name');
    }

    public function profile(): ?string
    {
        return $this->cell ? sprintf('vampn%d-%s', $this->cell, $this->name) : null;
    }
}
