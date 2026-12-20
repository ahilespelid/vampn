<?php

namespace App\Support;

/**
 * Команда vampn ещё идёт, а ждать дальше незачем: веб-админка не держит страницу минутами (рассылка, аренда, перенос).
 * Задание продолжается на homeserv, его вывод появится в журнале заданий.
 */
final class JobPending extends ApiError
{
    public function __construct(public int $jobId)
    {
        parent::__construct(202, 'pending', "команда выполняется, задание #{$jobId} в журнале заданий", ['job' => $jobId]);
    }
}
