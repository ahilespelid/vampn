<?php

namespace App\Http\Controllers\Api;

use App\Services\AccessCodes;
use Illuminate\Http\Request;

/** Код доступа вместо оплаты. */
class CodesController extends Base
{
    public function redeem(Request $r)
    {
        $b = $this->body($r, ['code' => 'required|string|max:32']);
        $p = $this->p($r);
        $res = app(AccessCodes::class)->redeem($b['code'], $p->email);
        return $res + ['user' => $this->core->userView($p->email, $this->core->store->loginAccountsByEmail($p->email))];
    }
}
