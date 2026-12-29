<?php

namespace App\Filament\Support;

use App\Filament\Resources\UserResource;
use App\Models\User;
use App\Support\ApiError;
use App\Support\JobPending;
use App\Support\Settings;
use App\Support\Subs;
use Filament\Actions\Action;
use Filament\Forms\Components\Radio;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\ToggleButtons;
use Filament\Notifications\Notification;
use Filament\Schemas\Components\Section;
use Filament\Schemas\Components\Text;
use Filament\Schemas\Components\Utilities\Get;
use Filament\Schemas\Components\Utilities\Set;
use Illuminate\Support\HtmlString;

/** «Выпустить доступ» по почте: навсегда или на срок, с числом ключей. Одно окно для Обзора и Людей. */
trait IssuesAccess
{
    /** Аргумент email - доступ для этого человека: почту не спрашиваем. */
    public function issueAction(): Action
    {
        return Action::make('issue')->color('primary')->slideOver()->modalWidth('lg')
            ->label(fn (array $arguments) => empty($arguments['email']) ? 'Выпустить доступ' : (People::connected($arguments['email']) ? 'Выдать ещё ключ' : 'Дать доступ'))
            ->modalHeading(fn (array $arguments) => empty($arguments['email']) ? 'Выпустить доступ' : (People::connected($arguments['email']) ? 'Ещё один ключ' : 'Дать доступ'))
            ->modalSubmitActionLabel('Выпустить')->modalCancelActionLabel('Отмена')
            ->fillForm(fn (array $arguments) => ['email' => $arguments['email'] ?? '', 'plan' => 'free', 'months' => 1,
                'limit' => Settings::int('open_key_limit'), 'cell' => Settings::int('new_key_cell')])
            ->schema(function (array $arguments): array {
                $new = fn (Get $get) => ! People::connected($get('email'));
                return [
                    TextInput::make('email')->label('Почта')->email()->required()->maxLength(255)->placeholder('chelovek@mail.ru')->autocomplete('off')
                        ->live(onBlur: true)->readOnly(! empty($arguments['email'])),
                    Text::make(function (Get $get) {
                        $u = People::connected($get('email'));
                        [$main, $more] = $u ? People::subscription($u) : ['', ''];
                        return new HtmlString('<p class="vp-note">Этот человек уже подключён. Получит ещё один ключ, подписка останется прежней: '.e(mb_strtolower($main).', '.$more).'.</p>');
                    })->hidden($new),
                    Radio::make('plan')->label('На каких условиях')->live()->visible($new)
                        ->afterStateUpdated(fn (Set $set, ?string $state) => $set('limit', Settings::int($state === 'term' ? 'key_limit' : 'open_key_limit')))
                        ->options(['free' => 'Навсегда', 'term' => 'На срок'])
                        ->descriptions(['free' => 'Без оплаты и без срока', 'term' => 'Подарок или оплата мимо приложения']),
                    ToggleButtons::make('months')->label('На сколько')->inline()->required()
                        ->options(array_combine(array_keys(Subs::PLANS), array_map(fn ($m) => People::months($m), array_keys(Subs::PLANS))))
                        ->helperText('Срок пойдёт с сегодняшнего дня')
                        ->visible(fn (Get $get) => $new($get) && $get('plan') === 'term'),
                    UserResource::limitField()->visible($new),
                    Section::make('Имя ключа и сервер')->collapsed()->compact()->schema([
                        TextInput::make('name')->label('Имя ключа')->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/')->placeholder('подставится по почте')
                            ->helperText('латиница, цифры, точка, _ и -'),
                        Select::make('cell')->label('Сервер')->options(fn () => Admin::servers())->selectablePlaceholder(false),
                    ]),
                ];
            })
            ->action(function (array $data, array $arguments, Action $action): void {
                $months = ($data['plan'] ?? 'free') === 'term' ? (int) $data['months'] : null;
                try {
                    $email = $arguments['email'] ?? $data['email'];
                    $r = Admin::ops()->issueAccess($email, $months, $data['name'] ?? null, (int) ($data['cell'] ?? 0), Admin::by(), isset($data['limit']) ? (int) $data['limit'] : null);
                    $this->replaceMountedAction('issued', ['id' => $r['id']]);
                } catch (JobPending $e) {
                    Notification::make()->title('Ключ выпускается')->warning()->persistent()
                        ->body('Сервер отвечает дольше обычного и закончит сам, повторять не нужно. Итог будет в журнале, задание '.$e->jobId.'.')->send();
                } catch (ApiError $e) {
                    Notification::make()->title('Доступ не выпущен')->body($e->getMessage())->danger()->persistent()->send();
                    $action->halt();
                }
            });
    }

    /** Итог: ключ, QR и что дальше. */
    public function issuedAction(): Action
    {
        return Action::make('issued')->modalHeading('Ключ выпущен')->modalWidth('3xl')->modalSubmitAction(false)->modalCancelActionLabel('Готово')
            ->modalContent(function (array $arguments) {
                $u = User::findOrFail($arguments['id'] ?? 0);
                return view('filament.admin.issued', ['u' => $u, 'sub' => People::subscription($u), 'key' => UserResource::keyView($u)]);
            });
    }
}
