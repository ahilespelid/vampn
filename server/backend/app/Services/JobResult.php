<?php

namespace App\Services;

/** Итог команды vampn: код выхода, вывод, ошибки. */
final class JobResult
{
    public function __construct(public int $code, public string $out, public string $err, public ?int $jobId = null) {}
}
