<?php

namespace App\Filament\Pages;

use App\Models\Epigraph;
use BackedEnum;
use Filament\Actions\Action;
use Filament\Forms\Components\Textarea;
use Filament\Forms\Components\TextInput;
use Filament\Forms\Components\Toggle;
use Filament\Notifications\Notification;
use Filament\Pages\Page;
use Filament\Schemas\Components\Actions;
use Filament\Schemas\Components\EmbeddedSchema;
use Filament\Schemas\Components\Form;
use Filament\Schemas\Schema;
use Filament\Support\Icons\Heroicon;

/** Эпиграф: стихи для входа в веб-админку (после пролёта крылана, до надписи vampn) и для карточки в приложении. */
class EpigraphPage extends Page
{
    protected static ?string $slug = 'epigraph';

    protected static ?string $title = 'Эпиграф';

    protected static ?string $navigationLabel = 'Эпиграф';

    protected static string|\UnitEnum|null $navigationGroup = 'Сервер';

    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedBookOpen;

    protected static ?int $navigationSort = 90;

    /** @var array<string, mixed>|null */
    public ?array $data = [];

    public function getSubheading(): ?string
    {
        return 'Проступает на входе в админку после пролёта крылана и открывается в приложении на экране «Сервис».';
    }

    public function mount(): void
    {
        $e = Epigraph::current();
        $this->form->fill(['title' => $e->title, 'body' => $e->body, 'author' => $e->author, 'shown' => (bool) $e->shown]);
    }

    public function form(Schema $schema): Schema
    {
        return $schema
            ->statePath('data')
            ->components([
                TextInput::make('title')->label('Название')->maxLength(200),
                Textarea::make('body')->label('Текст')->rows(22)->maxLength(20000)
                    ->helperText('Каждая строка - строка стиха; пустая строка - между строфами. Последняя строка вспыхивает алым.'),
                TextInput::make('author')->label('Подпись')->maxLength(100)->placeholder(Epigraph::DEFAULT_AUTHOR),
                Toggle::make('shown')->label('Показывать на входе в админку и в приложении'),
            ]);
    }

    public function content(Schema $schema): Schema
    {
        return $schema->components([
            Form::make([EmbeddedSchema::make('form')])
                ->id('form')
                ->livewireSubmitHandler('save')
                ->footer([
                    Actions::make([Action::make('save')->label('Сохранить')->submit('save')->keyBindings(['mod+s'])])->key('form-actions'),
                ]),
        ]);
    }

    public function save(): void
    {
        Epigraph::store($this->form->getState(), auth()->user()?->email);
        Notification::make()->title('Эпиграф сохранён')->success()->send();
    }
}
