<x-filament-panels::page>
    <div>
        <div class="vp-set">
            <div><h2 class="vp-h2">Регистрация</h2><p class="vp-muted">Человек вводит почту, получает код из письма и заходит в приложение.</p></div>
            <div>
                <label class="vp-opt"><input type="checkbox" @checked($this->setting('self_signup') === '1') wire:change="save('self_signup', $event.target.checked ? '1' : '0')">
                    <span><b>Можно зарегистрироваться самому</b><span class="vp-muted vp-small">Если выключить, новый человек появится, только когда вы откроете ему доступ. Кто уже есть, входит как раньше</span></span></label>
                <label class="vp-opt"><input type="checkbox" @checked($this->setting('free_key') === '1') wire:change="save('free_key', $event.target.checked ? '1' : '0')">
                    <span><b>{{ \App\Support\Subs::TRIAL_DAYS }} дней бесплатно</b><span class="vp-muted vp-small">Новый человек включает их сам в приложении: один ключ, один раз. Если выключить, новые люди сначала платят, а уже начатые дни идут дальше</span></span></label>
                @if ($this->setting('self_signup') !== '1')<p class="vp-warn vp-small">Регистрация закрыта: новые люди появляются, только когда вы открываете им доступ.</p>@endif
            </div>
        </div>
        <div class="vp-set">
            <div><h2 class="vp-h2">Оплата картой и СБП</h2><p class="vp-muted">Т-Банк сам сообщит серверу, что деньги пришли, и ключ включится без вас.</p></div>
            @if ($this->bank())
                <p class="vp-good">Работает</p>
            @else
                <p class="vp-warn">Не работает: терминал Т-Банка не подключён, оплатить подписку сейчас нельзя</p>
            @endif
        </div>
        <div class="vp-set">
            <div><h2 class="vp-h2">Ключи</h2><p class="vp-muted">Один ключ на одно устройство: телефон, планшет или ноутбук.</p></div>
            <div>
                <label class="vp-field">Сколько ключей человек выпускает сам
                    <select wire:change="save('key_limit', $event.target.value)">
                        @foreach (range(1, 10) as $n)<option value="{{ $n }}" @selected($this->setting('key_limit') === (string) $n)>{{ $n }}</option>@endforeach
                    </select></label>
                <label class="vp-field">Сколько ключей у тех, кому доступ дан навсегда
                    <select wire:change="save('open_key_limit', $event.target.value)">
                        @foreach (range(1, 10) as $n)<option value="{{ $n }}" @selected($this->setting('open_key_limit') === (string) $n)>{{ $n }}</option>@endforeach
                    </select></label>
                <label class="vp-field">Сервер для новых ключей
                    <select wire:change="save('new_key_cell', $event.target.value)">
                        @foreach ($this->servers() as $n => $t)<option value="{{ $n }}" @selected($this->setting('new_key_cell') === (string) $n)>{{ $t }}</option>@endforeach
                    </select></label>
            </div>
        </div>
    </div>
</x-filament-panels::page>
