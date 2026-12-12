<?php

namespace Tests\Support;

use App\Services\Push;

class FakePush extends Push
{
    public array $sent = [];

    public function __construct(public int $delivered = 1) {}

    public function send(array $devices, string $title, string $body = '', array $data = []): int
    {
        $this->sent[] = [count($devices), $title, $body];
        return $this->delivered ? count($devices) : 0;
    }
}
