using Avalonia;
using Avalonia.Controls;
using Avalonia.Input.Platform;
using Avalonia.Layout;
using Avalonia.Platform.Storage;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.ViewModels;

namespace Vampn.App.Views;

/// <summary>Окна-вопросы поверх главного окна.</summary>
public static class Dialogs
{
    public static Window? Owner { get; set; }

    public static async Task LoginAsync(AppController c)
    {
        var vm = new LoginViewModel(c);
        var w = new LoginWindow { DataContext = vm };
        vm.Done += () => w.Close();
        await ShowAsync(w);
    }

    public static async Task AddKeyAsync(AppController c)
    {
        var vm = new AddKeyViewModel(c);
        var w = new AddKeyWindow { DataContext = vm };
        vm.Done += () => w.Close();
        await ShowAsync(w);
    }

    public static async Task<List<AppEntry>> PickAppsAsync()
    {
        var vm = new AppPickerViewModel();
        var w = new AppPickerWindow { DataContext = vm };
        var result = new List<AppEntry>();
        vm.Done += picked =>
        {
            result = picked;
            w.Close();
        };
        _ = vm.LoadAsync();
        await ShowAsync(w);
        return result;
    }

    /// <summary>Спросить текст (одну строку или несколько). null - человек отказался.</summary>
    public static async Task<string?> AskTextAsync(string title, string hint, string initial, bool multiline)
    {
        string? result = null;
        var box = new TextBox
        {
            Text = initial,
            AcceptsReturn = multiline,
            TextWrapping = Avalonia.Media.TextWrapping.Wrap,
            Height = multiline ? 180 : double.NaN,
        };
        var ok = new Button { Content = "Готово", Classes = { "primary" } };
        var cancel = new Button { Content = "Отмена", Classes = { "ghost" } };
        var w = Frame(title, new StackPanel
        {
            Spacing = 12,
            Children =
            {
                new TextBlock { Text = hint, TextWrapping = Avalonia.Media.TextWrapping.Wrap, Classes = { "muted" } },
                box,
                new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Right, Children = { cancel, ok } },
            },
        });
        ok.Click += (_, _) =>
        {
            result = box.Text;
            w.Close();
        };
        cancel.Click += (_, _) => w.Close();
        w.Opened += (_, _) => box.Focus();
        await ShowAsync(w);
        return result;
    }

    public static async Task<bool> ConfirmAsync(string title, string text)
    {
        var result = false;
        var ok = new Button { Content = "Да", Classes = { "primary" } };
        var cancel = new Button { Content = "Нет", Classes = { "ghost" } };
        var w = Frame(title, new StackPanel
        {
            Spacing = 16,
            Children =
            {
                new TextBlock { Text = text, TextWrapping = Avalonia.Media.TextWrapping.Wrap },
                new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Right, Children = { cancel, ok } },
            },
        });
        ok.Click += (_, _) =>
        {
            result = true;
            w.Close();
        };
        cancel.Click += (_, _) => w.Close();
        await ShowAsync(w);
        return result;
    }

    public static async Task<string?> OpenFileAsync(string title, string[] patterns)
    {
        var top = Owner is null ? null : TopLevel.GetTopLevel(Owner);
        if (top is null)
        {
            return null;
        }
        var files = await top.StorageProvider.OpenFilePickerAsync(new FilePickerOpenOptions
        {
            Title = title,
            AllowMultiple = false,
            FileTypeFilter = [new FilePickerFileType(title) { Patterns = patterns }],
        });
        return files.Count > 0 ? files[0].TryGetLocalPath() : null;
    }

    /// <summary>Сохранить текстовый файл (ключ .vampn, .conf) там, где скажет человек; true - сохранён.</summary>
    public static Task<bool> SaveTextFileAsync(string title, string suggestedName, string extension, string content) =>
        SaveFileAsync(title, suggestedName, extension, new System.Text.UTF8Encoding(false).GetBytes(content));

    /// <summary>Сохранить файл (картинку с QR-кодом) там, где скажет человек; true - сохранён.</summary>
    public static async Task<bool> SaveFileAsync(string title, string suggestedName, string extension, byte[] content)
    {
        var top = Owner is null ? null : TopLevel.GetTopLevel(Owner);
        if (top is null)
        {
            return false;
        }
        var file = await top.StorageProvider.SaveFilePickerAsync(new FilePickerSaveOptions
        {
            Title = title,
            SuggestedFileName = suggestedName,
            DefaultExtension = extension,
            FileTypeChoices = [new FilePickerFileType(title) { Patterns = ["*." + extension] }],
        });
        if (file is null)
        {
            return false;
        }
        await using var stream = await file.OpenWriteAsync();
        stream.SetLength(0);
        await stream.WriteAsync(content);
        return true;
    }

    public static async Task<string?> PasteAsync()
    {
        var clipboard = Owner is null ? null : TopLevel.GetTopLevel(Owner)?.Clipboard;
        return clipboard is null ? null : await clipboard.TryGetTextAsync();
    }

    public static async Task CopyAsync(string text)
    {
        var clipboard = Owner is null ? null : TopLevel.GetTopLevel(Owner)?.Clipboard;
        if (clipboard is not null)
        {
            await clipboard.SetTextAsync(text);
        }
    }

    /// <summary>Длинный текст (вывод команды, журнал) в отдельном окне, можно выделить и скопировать.</summary>
    public static async Task ShowTextAsync(string title, string text)
    {
        var copy = new Button { Content = "Копировать", Classes = { "ghost" } };
        var close = new Button { Content = "Закрыть", Classes = { "primary" } };
        var w = new Window
        {
            Title = title,
            Width = 820,
            Height = 560,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Content = new DockPanel
            {
                Margin = new Thickness(18),
                Children =
                {
                    new TextBlock { Text = title, Classes = { "h2" }, Margin = new Thickness(0, 0, 0, 10), [DockPanel.DockProperty] = Dock.Top },
                    new StackPanel
                    {
                        Orientation = Orientation.Horizontal,
                        Spacing = 8,
                        HorizontalAlignment = HorizontalAlignment.Right,
                        Margin = new Thickness(0, 10, 0, 0),
                        [DockPanel.DockProperty] = Dock.Bottom,
                        Children = { copy, close },
                    },
                    new ScrollViewer
                    {
                        HorizontalScrollBarVisibility = Avalonia.Controls.Primitives.ScrollBarVisibility.Auto,
                        Content = new SelectableTextBlock { Text = text, Classes = { "mono" } },
                    },
                },
            },
        };
        copy.Click += async (_, _) => await CopyAsync(text);
        close.Click += (_, _) => w.Close();
        await ShowAsync(w);
    }

    /// <summary>Картинка (чек об оплате).</summary>
    public static async Task ShowImageAsync(string title, byte[] data)
    {
        using var stream = new MemoryStream(data);
        var bitmap = new Avalonia.Media.Imaging.Bitmap(stream);
        var close = new Button { Content = "Закрыть", Classes = { "primary" }, HorizontalAlignment = HorizontalAlignment.Right };
        var w = new Window
        {
            Title = title,
            Width = Math.Min(900, Math.Max(420, bitmap.Size.Width + 40)),
            Height = Math.Min(860, Math.Max(360, bitmap.Size.Height + 110)),
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Content = new DockPanel
            {
                Margin = new Thickness(16),
                Children =
                {
                    new Border { Child = close, Margin = new Thickness(0, 10, 0, 0), [DockPanel.DockProperty] = Dock.Bottom },
                    new ScrollViewer
                    {
                        HorizontalScrollBarVisibility = Avalonia.Controls.Primitives.ScrollBarVisibility.Auto,
                        Content = new Image { Source = bitmap, Stretch = Avalonia.Media.Stretch.Uniform, StretchDirection = Avalonia.Media.StretchDirection.DownOnly },
                    },
                },
            },
        };
        close.Click += (_, _) => w.Close();
        await ShowAsync(w);
    }

    public static Task ShowWindowAsync(Window w) => ShowAsync(w);

    private static Window Frame(string title, Control content) => new()
    {
        Title = title,
        Width = 520,
        SizeToContent = SizeToContent.Height,
        CanResize = false,
        WindowStartupLocation = WindowStartupLocation.CenterOwner,
        Content = new StackPanel
        {
            Margin = new Thickness(22),
            Spacing = 12,
            Children = { new TextBlock { Text = title, Classes = { "h2" } }, content },
        },
    };

    private static async Task ShowAsync(Window w)
    {
        if (Owner is { IsVisible: true })
        {
            await w.ShowDialog(Owner);
        }
        else
        {
            var tcs = new TaskCompletionSource();
            w.Closed += (_, _) => tcs.TrySetResult();
            w.Show();
            await tcs.Task;
        }
    }
}
