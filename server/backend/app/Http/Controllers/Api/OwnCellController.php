<?php

namespace App\Http\Controllers\Api;

use App\Services\Core;
use App\Services\OwnCells;
use App\Support\VampnArgs;
use Illuminate\Http\Request;

/**
 * Своя ячейка человека: заявка (сервер, порт, логин, пароль или ключ ssh, принятое условие), ход разбора, свои ключи (до 30), убрать.
 * Суперадмин: все ячейки людей, ключ в любую из них, закрепление любого ключа за ячейкой.
 */
class OwnCellController extends Base
{
    public function __construct(Core $core, private OwnCells $own)
    {
        parent::__construct($core);
    }

    public function index(Request $r)
    {
        return $this->own->mine($this->p($r)->email);
    }

    public function store(Request $r)
    {
        $b = $this->body($r, ['ip' => 'required|string|max:45', 'port' => 'nullable|integer|between:1,65535', 'login' => 'nullable|string|max:32',
            'password' => 'nullable|string|max:512', 'key' => 'nullable|string|max:16000', 'terms' => 'required|accepted', 'terms_version' => 'required|string|max:16']);
        $secret = (string) ($b['key'] ?: $b['password'] ?: '');
        return $this->own->request($this->p($r)->email, trim($b['ip']), (int) ($b['port'] ?: 22), (string) ($b['login'] ?: 'root'), $secret, (string) $b['terms_version']);
    }

    public function key(Request $r, string $n)
    {
        $p = $this->p($r);
        return $this->own->newKey($p->email, $p->isAdmin(), (int) VampnArgs::cellNumber($n, VampnArgs::CELL_MIN));
    }

    public function destroy(Request $r, string $n)
    {
        $b = $this->body($r, ['confirm' => 'nullable|boolean']);
        if (empty($b['confirm'])) {
            throw \App\Support\ApiError::badRequest('нужно подтверждение: ячейка уберётся из системы, её ключи перестанут работать');
        }
        $p = $this->p($r);
        return $this->own->remove($p->email, $p->isAdmin(), (int) VampnArgs::cellNumber($n, VampnArgs::CELL_MIN));
    }

    // ---------- суперадмин ----------
    public function adminIndex(Request $r)
    {
        $by = $this->p($r)->email;
        return ['cells' => $this->own->all($by), 'pins' => $this->own->pins($by), 'keys_max' => OwnCells::KEYS_MAX];
    }

    public function pin(Request $r, string $name)
    {
        $b = $this->body($r, ['cell' => 'nullable|integer|between:1,30']);
        return $this->own->pin($this->p($r)->email, $name, $b['cell'] !== null ? (int) $b['cell'] : null);
    }
}
