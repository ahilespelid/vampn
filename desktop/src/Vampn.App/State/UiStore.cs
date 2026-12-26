using System.Text.Json;

namespace Vampn.App.State;

/// <summary>Память экранов (AsyncStorage мобильного приложения): ui.json рядом с state.json. Входа здесь нет, он в state.json зашифрован.</summary>
public sealed class UiStore
{
    private readonly string _file = Path.Combine(StateStore.Dir, "ui.json");
    private readonly Dictionary<string, string> _items;

    public UiStore()
    {
        try
        {
            _items = File.Exists(_file) ? JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(_file)) ?? new() : new();
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
        {
            _items = new();   // это только удобства экранов: начинаем с чистого листа
        }
    }

    public string? this[string key]
    {
        get => _items.GetValueOrDefault(key);
        set
        {
            if (_items.GetValueOrDefault(key) == value)
            {
                return;
            }
            if (value is null)
            {
                _items.Remove(key);
            }
            else
            {
                _items[key] = value;
            }
            Directory.CreateDirectory(StateStore.Dir);
            var tmp = _file + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(_items));
            File.Move(tmp, _file, overwrite: true);
        }
    }
}
