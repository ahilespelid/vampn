using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;

namespace Vampn.App.Views;

/// <summary>Поле формы в окне-вопросе (Dialogs.FormAsync).</summary>
public abstract record FormField(string Key, string Label);

public sealed record TextField(string Key, string Label, string Initial = "", string? Watermark = null, bool Password = false, bool Multiline = false)
    : FormField(Key, Label);

/// <summary>Выбор из списка: Options - пары (значение, подпись).</summary>
public sealed record ChoiceField(string Key, string Label, IReadOnlyList<KeyValuePair<string, string>> Options, string? Initial = null)
    : FormField(Key, Label);

public sealed record CheckField(string Key, string Label, bool Initial = false) : FormField(Key, Label);

/// <summary>Пояснение без ввода; Warning - красным.</summary>
public sealed record NoteField(string Text, bool Warning = false) : FormField("", "");

public static class Form
{
    /// <summary>
    /// Окно с полями. null - человек отказался. validate возвращает текст ошибки (окно остаётся открытым) или null.
    /// Флажки возвращаются как «1»/«0».
    /// </summary>
    public static async Task<Dictionary<string, string>?> AskAsync(string title, string? hint, IReadOnlyList<FormField> fields,
        string okText = "Готово", Func<Dictionary<string, string>, string?>? validate = null)
    {
        Dictionary<string, string>? result = null;
        var getters = new List<(string Key, Func<string> Get)>();
        var panel = new StackPanel { Spacing = 14 };
        if (hint is { Length: > 0 })
        {
            panel.Children.Add(new TextBlock { Text = hint, TextWrapping = TextWrapping.Wrap, Classes = { "muted" } });
        }
        Control? first = null;
        foreach (var f in fields)
        {
            switch (f)
            {
                case NoteField n:
                    var note = new TextBlock { Text = n.Text, TextWrapping = TextWrapping.Wrap, Classes = { n.Warning ? "signal" : "muted", "small" } };
                    panel.Children.Add(note);
                    break;
                case TextField t:
                    var box = new TextBox
                    {
                        Text = t.Initial,
                        Watermark = t.Watermark,
                        PasswordChar = t.Password ? '•' : default,
                        AcceptsReturn = t.Multiline,
                        TextWrapping = t.Multiline ? TextWrapping.Wrap : TextWrapping.NoWrap,
                        Height = t.Multiline ? 120 : double.NaN,
                    };
                    panel.Children.Add(Labeled(t.Label, box));
                    getters.Add((t.Key, () => box.Text ?? ""));
                    first ??= box;
                    break;
                case ChoiceField c:
                    var combo = new ComboBox
                    {
                        ItemsSource = c.Options.Select(o => o.Value).ToList(),
                        HorizontalAlignment = HorizontalAlignment.Stretch,
                    };
                    var index = c.Initial is null ? 0 : Math.Max(0, c.Options.ToList().FindIndex(o => o.Key == c.Initial));
                    combo.SelectedIndex = c.Options.Count > 0 ? index : -1;
                    panel.Children.Add(Labeled(c.Label, combo));
                    getters.Add((c.Key, () => combo.SelectedIndex >= 0 && combo.SelectedIndex < c.Options.Count ? c.Options[combo.SelectedIndex].Key : ""));
                    break;
                case CheckField k:
                    var check = new CheckBox { Content = k.Label, IsChecked = k.Initial };
                    panel.Children.Add(check);
                    getters.Add((k.Key, () => check.IsChecked == true ? "1" : "0"));
                    break;
            }
        }
        var error = new TextBlock { TextWrapping = TextWrapping.Wrap, Classes = { "signal", "small" }, IsVisible = false };
        panel.Children.Add(error);
        var ok = new Button { Content = okText, Classes = { "primary" } };
        var cancel = new Button { Content = "Отмена", Classes = { "ghost" } };
        panel.Children.Add(new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(0, 6, 0, 0),
            Children = { cancel, ok },
        });
        var w = new Window
        {
            Title = title,
            Width = 560,
            SizeToContent = SizeToContent.Height,
            CanResize = false,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Content = new ScrollViewer
            {
                MaxHeight = 760,
                Content = new StackPanel
                {
                    Margin = new Thickness(22),
                    Spacing = 12,
                    Children = { new TextBlock { Text = title, Classes = { "h2" } }, panel },
                },
            },
        };
        ok.Click += (_, _) =>
        {
            var values = getters.ToDictionary(g => g.Key, g => g.Get());
            var problem = validate?.Invoke(values);
            if (problem is { Length: > 0 })
            {
                error.Text = problem;
                error.IsVisible = true;
                return;
            }
            result = values;
            w.Close();
        };
        cancel.Click += (_, _) => w.Close();
        w.Opened += (_, _) => first?.Focus();
        await Dialogs.ShowWindowAsync(w);
        return result;
    }

    private static Control Labeled(string label, Control input) => new StackPanel
    {
        Spacing = 6,
        Children = { new TextBlock { Text = label.ToUpperInvariant(), Classes = { "label" } }, input },
    };
}
