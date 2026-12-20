<?php

namespace App\Http\Controllers\Api;

use App\Models\Epigraph;
use Illuminate\Http\Request;

/** Эпиграф для заставки приложений (крылан, стих, vampn): виден и до входа, как на странице входа сайта; выключен или пуст - null. */
class EpigraphController extends Base
{
    public function show(Request $r)
    {
        return ['epigraph' => Epigraph::forDisplay()];
    }
}
