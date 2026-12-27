@php
    use App\Filament\Pages\ConnectPage;
    use App\Filament\Resources\UserResource;
    use App\Filament\Support\People;
    $codes = $tab === 'codes' ? $this->codes() : collect();
@endphp
<x-filament-panels::page>
    <div class="vp-ways">
        <section class="vp-way">
            <h2 class="vp-h2">Человек подключается сам</h2>
            @if ($this->setting('self_signup') === '1')
                <p class="vp-muted">@if ($this->setting('free_key') === '1') Подтверждает почту кодом из письма и сразу получает один ключ, бесплатно. Подписка откроет остальные. @else Подтверждает почту кодом из письма и платит. {{ $this->setting('receipt') === 'check' ? 'Ключ включается, когда вы проверите чек.' : 'Ключ включается сразу, как только загружен чек.' }} @endif</p>
            @else
                <p class="vp-warn">Регистрация закрыта: новые люди появляются, только когда вы отправляете им ключ на почту.</p>
            @endif
            {{ $this->demoAction }}
        </section>
        <section class="vp-way">
            <h2 class="vp-h2">Доступ выдаёте вы</h2>
            <p class="vp-muted">Бесплатно или на срок. Отправьте ключ сразу на почту или отдайте код, который человек введёт сам.</p>
            {{ $this->issueAction }}
        </section>
    </div>

    <div class="vp-tabs" role="group" aria-label="Что показать">
        @foreach (ConnectPage::TABS as $id => $label)
            <button type="button" wire:click="$set('tab', '{{ $id }}')" aria-pressed="{{ $id === $tab ? 'true' : 'false' }}">{{ $label }}</button>
        @endforeach
    </div>

    @if ($tab === 'codes')
        @if ($codes->isEmpty())
            <p class="vp-nothing">Кодов пока нет. Нажмите «Выпустить доступ» и выберите «Код доступа».</p>
        @else
            <ul class="vp-list">
                @foreach ($codes as $c)
                    <li wire:key="code-{{ $c->id }}">
                        <span><span class="vp-code">{{ $c->code }}</span><br><span class="vp-muted vp-small">{{ $c->note ?: 'без пометки' }}, {{ $c->months ? People::months((int) $c->months) : 'бесплатно, без срока' }}, выпущен {{ People::date($c->created_at) }}</span></span>
                        <span class="vp-acts">
                            @if ($c->used_at)
                                <span class="vp-good">активировал {{ $c->used_by }}</span>
                            @else
                                <span class="vp-warn">ещё не ввели</span>
                                @include('filament.admin.copy', ['text' => $c->code, 'label' => 'Скопировать'])
                                {{ ($this->dropCodeAction)(['id' => $c->id]) }}
                            @endif
                        </span>
                    </li>
                @endforeach
            </ul>
        @endif
    @elseif ($tab === 'settings')
        <div>
            <div class="vp-set">
                <div><h2 class="vp-h2">Регистрация</h2><p class="vp-muted">Человек вводит почту, получает код из письма и заходит в приложение.</p></div>
                <label class="vp-opt"><input type="checkbox" @checked($this->setting('self_signup') === '1') wire:change="save('self_signup', $event.target.checked ? '1' : '0')">
                    <span><b>Можно зарегистрироваться самому</b><span class="vp-muted vp-small">Если выключить, новый человек появится, только когда вы отправите ему ключ на почту. Кто уже есть, входит как раньше</span></span></label>
                <label class="vp-opt"><input type="checkbox" @checked($this->setting('free_key') === '1') wire:change="save('free_key', $event.target.checked ? '1' : '0')">
                    <span><b>Первый ключ бесплатно</b><span class="vp-muted vp-small">Зарегистрировался и сразу пользуется: один ключ, без срока. Если выключить, новые люди сначала платят, а уже выданные ключи работают дальше</span></span></label>
            </div>
            <div class="vp-set">
                <div><h2 class="vp-h2">Оплата картой и СБП</h2><p class="vp-muted">Т-Банк сам сообщит серверу, что деньги пришли, и ключ включится без вас.</p></div>
                <p class="vp-warn">Ещё не работает: магазин Т-Банка не подключён</p>
            </div>
            <div class="vp-set">
                <div><h2 class="vp-h2">Оплата переводом</h2><p class="vp-muted">Здесь банк ничего не сообщает: есть только чек, который загрузил человек.</p></div>
                <div>
                    @foreach (['now' => ['Включать сразу по чеку', 'Чек вы сверяете потом'], 'check' => ['Включать после вашей проверки', 'Надёжнее, но человек ждёт вас']] as $v => [$t, $d])
                        <label class="vp-opt"><input type="radio" name="receipt" value="{{ $v }}" @checked($this->setting('receipt') === $v) wire:change="save('receipt', '{{ $v }}')">
                            <span><b>{{ $t }}</b><span class="vp-muted vp-small">{{ $d }}</span></span></label>
                    @endforeach
                </div>
            </div>
            <div class="vp-set">
                <div><h2 class="vp-h2">Ключи</h2><p class="vp-muted">Один ключ на одно устройство: телефон, ноутбук, телевизор.</p></div>
                <div>
                    <label class="vp-field">Сколько ключей человек выпускает сам
                        <select wire:change="save('key_limit', $event.target.value)">
                            @foreach (range(1, 10) as $n)<option value="{{ $n }}" @selected($this->setting('key_limit') === (string) $n)>{{ $n }}</option>@endforeach
                        </select></label>
                    <label class="vp-field">Сервер для новых ключей
                        <select wire:change="save('new_key_cell', $event.target.value)">
                            @foreach ($this->servers() as $n => $t)<option value="{{ $n }}" @selected($this->setting('new_key_cell') === (string) $n)>{{ $t }}</option>@endforeach
                        </select></label>
                </div>
            </div>
        </div>
    @else
        @php($flow = $this->flow())
        @if (! $flow)
            <p class="vp-nothing">За последнюю неделю новых людей не было.</p>
        @else
            <ul class="vp-flow">
                @foreach ($flow as ['u' => $u, 'stage' => $stage, 'how' => $how])
                    <li wire:key="flow-{{ $u->id }}">
                        <div><a href="{{ UserResource::getUrl('view', ['record' => $u->id]) }}">{{ $u->email }}</a><div class="vp-muted vp-small">{{ $how }}</div></div>
                        <ol class="vp-path">
                            @foreach (ConnectPage::STAGES as $i => $t)
                                <li class="{{ $i < $stage ? 'vp-done' : ($i === $stage ? 'vp-now' : '') }}">{{ $t }}</li>
                            @endforeach
                        </ol>
                        <div class="vp-acts">
                            @if ($stage === 1)
                                {{ ($this->issueAction)(['email' => $u->email])->color('gray') }}
                            @elseif ($stage < 4)
                                {{ ($this->keyAction)(['id' => $u->id]) }}
                            @else
                                <span class="vp-good">готово</span>
                            @endif
                        </div>
                    </li>
                @endforeach
            </ul>
        @endif
    @endif
</x-filament-panels::page>
