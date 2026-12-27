@php
    $n = (int) $c['cell'];
    $kind = $c['st']['kind'];
    $groups = $kind === 'gone' ? [] : [
        'Если плохо работает' => array_filter([
            $kind === 'bad' && $c['state'] === 'ошибка' && $n > 1 ? ['resume', 'Продолжить подключение', 'С того места, где остановилось', 'Продолжить'] : null,
            ['test', 'Проверить', 'Ничего не меняет, до 30 секунд', 'Проверить'],
            ['reboot', 'Перезагрузить', 'Сервер пропадёт на минуту-две', 'Перезагрузить'],
            ['rotate', 'Сменить адрес', 'Если адрес заблокировали', 'Сменить'],
            ['swap', 'Заменить сервер', 'Арендует новый, люди останутся', 'Заменить'],
        ]),
        'Люди: '.$c['users'] => [
            ['move', 'Перевести на другой сервер', 'Прежние ключи останутся запасными', 'Перевести'],
            ['resendall', 'Отправить ключи ещё раз', 'Письмо каждому на почту', 'Отправить'],
        ],
    ];
    $fine = array_filter([
        ['rename', 'Имя', 'Сейчас: '.$c['name'], 'Изменить'],
        ['status', 'Подробный отчёт', 'Для разбора ошибок', 'Открыть'],
        ['users', 'Список людей', 'Применяется сам, раз в минуту', 'Применить'],
        ['sync', 'Адрес из хостинга', 'Если поменяли его вручную', 'Взять'],
        $n >= 2 ? ['mailkey', 'Отправка писем', 'Если письма с ключами не уходят', 'Починить'] : null,
        ['swapAbort', 'Прервать замену', 'Если замена уже идёт', 'Прервать'],
    ]);
@endphp
<div class="vp-sheet">
    <div>
        <div class="vp-st vp-st-{{ $kind }}">{{ $c['st']['text'] }}</div>
        <p class="vp-muted vp-small">{{ implode(', ', array_filter([$c['land'], $c['ip'] ? 'адрес '.$c['ip'] : null, $c['st']['more']])) }}</p>
    </div>
    @foreach ($groups as $title => $rows)
        <section><h3 class="vp-h2">{{ $title }}</h3>
            @foreach ($rows as [$name, $label, $text, $button])
                @include('filament.cell-act')
            @endforeach
        </section>
    @endforeach
    @if ($kind === 'gone')
        <p>Сервера у хостинга больше нет. Можно арендовать новый на его место или убрать его из списка.</p>
        @include('filament.cell-act', ['name' => 'swap', 'label' => 'Поставить новый сервер', 'text' => 'Арендует новый, это платно', 'button' => 'Арендовать'])
    @else
        <details class="vp-fold"><summary>Имя и технические действия</summary>
            @foreach ($fine as [$name, $label, $text, $button])
                @include('filament.cell-act')
            @endforeach
        </details>
    @endif
    <div><x-filament::button color="danger" outlined wire:click="replaceMountedAction('delete', { cell: {{ $n }} })">Убрать сервер</x-filament::button></div>
</div>
