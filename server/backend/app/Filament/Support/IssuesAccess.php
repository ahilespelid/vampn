<?php

namespace App\Filament\Support;

use App\Filament\Resources\UserResource;
use App\Models\User;
use App\Services\AccessCodes;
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
use Illuminate\Support\Facades\DB;
use Illuminate\Support\HtmlString;

/** «Выпустить доступ»: по почте или кодом, бесплатно или на срок. Одно окно для Обзора, Людей и кодов. */
trait IssuesAccess
{
    /** Аргумент email - доступ для этого человека: почту не спрашиваем, код не предлагаем. */
    public function issueAction(): Action
    {
        return Action::make('issue')->color('primary')->slideOver()->modalWidth('lg')
            ->label(fn (array $arguments) => empty($arguments['email']) ? 'Выпустить доступ' : (People::connected($arguments['email']) ? 'Выдать ещё ключ' : 'Дать доступ'))
            ->modalHeading(fn (array $arguments) => empty($arguments['email']) ? 'Выпустить доступ' : (People::connected($arguments['email']) ? 'Ещё один ключ' : 'Дать доступ'))
            ->modalSubmitActionLabel('Выпустить')->modalCancelActionLabel('Отмена')
            ->fillForm(fn (array $arguments) => ['how' => $arguments['how'] ?? 'mail', 'email' => $arguments['email'] ?? '', 'plan' => 'free', 'months' => 1,
                'cell' => Settings::int('new_key_cell')])
            ->schema(function (array $arguments): array {
                $mail = fn (Get $get) => $get('how') !== 'code';
                $new = fn (Get $get) => $get('how') === 'code' || ! People::connected($get('email'));
                return [
                    Radio::make('how')->label('Как отдать')->live()->visible(empty($arguments['email']))
                        ->options(['mail' => 'По почте', 'code' => 'Код доступа'])
                        ->descriptions(['mail' => 'Человек сразу подключён. Ему придёт письмо, где скачать приложение и как войти', 'code' => 'Почту знать не нужно: отправьте код в любом мессенджере. Нужна новая версия приложения']),
                    TextInput::make('email')->label('Почта')->email()->required()->maxLength(255)->placeholder('chelovek@mail.ru')->autocomplete('off')
                        ->live(onBlur: true)->readOnly(! empty($arguments['email']))->visible($mail),
                    TextInput::make('note')->label('Для кого')->maxLength(60)->placeholder('Например, Лёша с работы')->helperText('Видите только вы')->autocomplete('off')
                        ->hidden($mail),
                    Text::make(function (Get $get) {
                        $u = People::connected($get('email'));
                        [$main, $more] = $u ? People::subscription($u) : ['', ''];
                        return new HtmlString('<p class="vp-note">Этот человек уже подключён. Получит ещё один ключ, подписка останется прежней: '.e(mb_strtolower($main).', '.$more).'.</p>');
                    })->hidden($new),
                    Radio::make('plan')->label('На каких условиях')->live()->visible($new)
                        ->options(['free' => 'Навсегда', 'term' => 'На срок'])
                        ->descriptions(['free' => 'Без оплаты и без срока, до '.Settings::int('open_key_limit').' устройств', 'term' => 'Подарок или оплата мимо приложения']),
                    ToggleButtons::make('months')->label('На сколько')->inline()->required()
                        ->options(array_combine(array_keys(Subs::PLANS), array_map(fn ($m) => People::months($m), array_keys(Subs::PLANS))))
                        ->helperText(fn (Get $get) => $get('how') === 'code' ? 'Срок пойдёт с дня, когда введут код' : 'Срок пойдёт с сегодняшнего дня')
                        ->visible(fn (Get $get) => $new($get) && $get('plan') === 'term'),
                    Section::make('Имя ключа и сервер')->collapsed()->compact()->visible($mail)->schema([
                        TextInput::make('name')->label('Имя ключа')->maxLength(32)->regex('/^[A-Za-z0-9._-]{1,32}$/')->placeholder('подставится по почте')
                            ->helperText('латиница, цифры, точка, _ и -'),
                        Select::make('cell')->label('Сервер')->options(fn () => Admin::servers())->selectablePlaceholder(false),
                    ]),
                ];
            })
            ->action(function (array $data, array $arguments, Action $action): void {
                $months = ($data['plan'] ?? 'free') === 'term' ? (int) $data['months'] : null;
                $code = empty($arguments['email']) && ($data['how'] ?? '') === 'code';
                try {
                    if ($code) {
                        $c = app(AccessCodes::class)->issue($data['note'] ?? null, $months, Admin::by());
                        $this->replaceMountedAction('codeReady', ['id' => $c['id']]);
                        return;
                    }
                    $email = $arguments['email'] ?? $data['email'];
                    $r = Admin::ops()->issueAccess($email, $months, $data['name'] ?? null, (int) ($data['cell'] ?? 0), Admin::by());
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

    public function codeReadyAction(): Action
    {
        return Action::make('codeReady')->modalHeading('Код готов')->modalWidth('lg')->modalSubmitAction(false)->modalCancelActionLabel('Готово')
            ->modalContent(fn (array $arguments) => view('filament.admin.code', ['c' => DB::table('access_codes')->find($arguments['id'] ?? 0) ?? abort(404)]));
    }
}
