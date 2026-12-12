<?php

namespace App\Models;

use App\Support\Time;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Эпиграф (таблица epigraph, одна строка id = 1): вход в веб-админку и карточка на экране «Сервис» в приложении.
 * Строки текста - как вписаны: пустая строка разделяет строфы.
 */
class Epigraph extends Model
{
    public const DEFAULT_AUTHOR = 'Рама IIII';

    protected $table = 'epigraph';

    public $timestamps = false;

    public $incrementing = false;

    protected $guarded = [];

    // показывать или нет - колонка shown (имя visible у моделей Eloquent занято списком полей для JSON)
    protected $casts = ['shown' => 'boolean'];

    /** Запись для правки: из базы или пустая с автором по умолчанию. */
    public static function current(): self
    {
        return static::query()->find(1) ?? new static(['id' => 1, 'title' => '', 'body' => '', 'author' => self::DEFAULT_AUTHOR, 'shown' => true]);
    }

    public static function store(array $data, ?string $by): self
    {
        $row = [
            'title' => trim((string) ($data['title'] ?? '')),
            'body' => static::normalize((string) ($data['body'] ?? '')),
            'author' => trim((string) ($data['author'] ?? '')),
            'shown' => (bool) ($data['shown'] ?? false),
            'updated_by' => $by,
            'updated_at' => Time::db(Time::now()),
        ];
        DB::table('epigraph')->updateOrInsert(['id' => 1], $row);
        return static::current();
    }

    /** Переводы строк к \n, хвостовые пробелы прочь, несколько пустых строк подряд - одна, пустые края - прочь. */
    public static function normalize(string $text): string
    {
        $lines = array_map('rtrim', preg_split('/\R/u', $text) ?: []);
        $out = [];
        foreach ($lines as $line) {
            if ($line === '' && (end($out) === '' || $out === [])) {
                continue;
            }
            $out[] = $line;
        }
        while ($out !== [] && end($out) === '') {
            array_pop($out);
        }
        return implode("\n", $out);
    }

    /**
     * Для показа: null, если выключен или пуст (и если таблицы ещё нет).
     * lines - строки как есть, '' - разрыв строфы.
     *
     * @return array{title: string, author: string, lines: list<string>, updated_at: string|null}|null
     */
    public static function forDisplay(): ?array
    {
        try {
            $e = static::query()->find(1);
        } catch (Throwable) {
            return null;   // таблицы ещё нет (до миграции) - вход без эпиграфа
        }
        if (! $e || ! $e->shown || trim((string) $e->body) === '') {
            return null;
        }
        $out = [
            'title' => (string) $e->title,
            'author' => (string) $e->author,
            'lines' => explode("\n", static::normalize((string) $e->body)),
            'updated_at' => $e->updated_at ? Time::iso(Time::parse($e->updated_at)) : null,
        ];
        return $out;
    }
}
