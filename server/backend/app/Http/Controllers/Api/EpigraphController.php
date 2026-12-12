<?php

namespace App\Http\Controllers\Api;

use App\Models\Epigraph;
use Illuminate\Http\Request;

/** Эпиграф для карточки на экране «Сервис»: всем вошедшим; выключен или пуст - null. */
class EpigraphController extends Base
{
    public function show(Request $r)
    {
        $this->p($r);
        return ['epigraph' => Epigraph::forDisplay()];
    }
}
