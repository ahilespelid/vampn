using Avalonia;
using Avalonia.Controls;
using Avalonia.Interactivity;
using Avalonia.Threading;
using Vampn.App.Controller;
using Vampn.App.ViewModels;

namespace Vampn.App.Views;

/// <summary>Шапка страницы: заголовок, подпись, место справа (например, «что выполняется») и круг аккаунта с буквами.</summary>
public partial class PageHeader : UserControl
{
    public static readonly StyledProperty<string?> TitleProperty = AvaloniaProperty.Register<PageHeader, string?>(nameof(Title));

    public static readonly StyledProperty<string?> SubtitleProperty = AvaloniaProperty.Register<PageHeader, string?>(nameof(Subtitle));

    public static readonly StyledProperty<object?> RightProperty = AvaloniaProperty.Register<PageHeader, object?>(nameof(Right));

    public PageHeader()
    {
        InitializeComponent();
        var c = AppController.Instance;
        c.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(AppController.User) or nameof(AppController.LoggedIn))
            {
                Dispatcher.UIThread.Post(ShowAccount);
            }
        };
        c.KeysChanged += () => Dispatcher.UIThread.Post(ShowAccount);
        ShowAccount();
    }

    public string? Title
    {
        get => GetValue(TitleProperty);
        set => SetValue(TitleProperty, value);
    }

    public string? Subtitle
    {
        get => GetValue(SubtitleProperty);
        set => SetValue(SubtitleProperty, value);
    }

    public object? Right
    {
        get => GetValue(RightProperty);
        set => SetValue(RightProperty, value);
    }

    protected override void OnPropertyChanged(AvaloniaPropertyChangedEventArgs change)
    {
        base.OnPropertyChanged(change);
        if (change.Property == TitleProperty)
        {
            TitleText.Text = Title;
        }
        else if (change.Property == SubtitleProperty)
        {
            SubtitleText.Text = Subtitle;
            SubtitleText.IsVisible = !string.IsNullOrEmpty(Subtitle);
        }
        else if (change.Property == RightProperty)
        {
            RightHost.Content = Right;
        }
    }

    /// <summary>Две буквы, как у круга аккаунта в приложении: имя первого ключа аккаунта, без него почта; не вошли - «··».</summary>
    public static string Initials(AppController c)
    {
        if (!c.LoggedIn)
        {
            return "··";
        }
        var name = c.User?.Accounts.FirstOrDefault()?.Name
            ?? c.Keys.FirstOrDefault(k => k.Source == Vampn.Core.Keys.KeySource.Account)?.Name
            ?? c.User?.Email ?? c.State.Email ?? "";
        return name.Length == 0 ? "··" : name[..Math.Min(2, name.Length)].ToUpperInvariant();
    }

    private void ShowAccount()
    {
        var c = AppController.Instance;
        Avatar.Content = Initials(c);
        ToolTip.SetTip(Avatar, c.LoggedIn ? $"Аккаунт vampn: {c.User?.Email ?? c.State.Email}" : "Войти в аккаунт vampn");
    }

    private void OnAvatar(object? sender, RoutedEventArgs e) => MainWindowViewModel.Instance?.GoCommand.Execute("keys");
}
