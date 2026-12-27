using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.ViewModels.Admin;

namespace Vampn.App.ViewModels;

public sealed partial class MainWindowViewModel : ObservableObject
{
    public MainWindowViewModel(AppController controller)
    {
        Instance = this;
        Controller = controller;
        Home = new HomeViewModel(controller, this);
        KeysPage = new KeysViewModel(controller);
        Routes = new RoutesViewModel(controller);
        Settings = new SettingsViewModel(controller);
        _current = Home;
        controller.StatusChanged += () =>
        {
            OnPropertyChanged(nameof(Banner));
            OnPropertyChanged(nameof(HasUpdate));
            OnPropertyChanged(nameof(UpdateReady));
            OnPropertyChanged(nameof(UpdateProgress));
            OnPropertyChanged(nameof(UpdateTip));
        };
        controller.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(AppController.IsAdmin) or nameof(AppController.User) or nameof(AppController.LoggedIn))
            {
                OnPropertyChanged(nameof(ShowAdmin));
                OnPropertyChanged(nameof(IsWhole));
                if (!controller.IsAdmin && Current is AdminViewModel)
                {
                    Current = Home;
                }
            }
        };
    }

    /// <summary>Окно одно: шапки страниц переходят по нему (круг аккаунта открывает «Ключи»).</summary>
    public static MainWindowViewModel? Instance { get; private set; }

    private AdminViewModel? _admin;

    /// <summary>Админка - только суперадмину; создаётся при первом открытии.</summary>
    public AdminViewModel AdminPage => _admin ??= new AdminViewModel(Controller);

    public bool ShowAdmin => Controller.IsAdmin;

    /// <summary>Окно работает за всю программу. Есть новые экраны - главная и маршруты в них, здесь только остальное.</summary>
    public bool IsWhole => !App.HasShell || !Controller.LoggedIn;

    /// <summary>Полоса обновления: видна на любой странице.</summary>
    public Vampn.Core.Update.UpdateBanner? Banner => Controller.Banner;

    private System.Text.Json.Nodes.JsonObject? Offer => Vampn.Core.Ui.UiBridge.UpdateOffer(Controller.Status.Update);

    /// <summary>Квадратик внизу меню: вышла новая версия.</summary>
    public bool HasUpdate => Offer is not null;

    /// <summary>Не качается: на квадратике стрелка и его можно нажать.</summary>
    public bool UpdateReady => UpdateProgress is null;

    public string? UpdateProgress => Offer?["progress"] is { } p ? p + "%" : null;

    public string? UpdateTip => Offer is { } o ? (UpdateReady ? "Обновить до версии " : "Скачивается версия ") + o["version"] : null;

    [RelayCommand]
    private async Task UpdateNow()
    {
        try
        {
            await Controller.UpdateNowAsync();
        }
        catch (Exception e) when (e is Vampn.Core.Ipc.IpcException or OperationCanceledException or IOException)
        {
            Controller.LastError = e.Message;
        }
    }

    /// <summary>Кнопка на полосе: «Обновить», «Сейчас», «Повторить»; после обновления - «Понятно».</summary>
    [RelayCommand]
    private Task UpdateAction()
    {
        if (Banner is { Done: true })
        {
            Controller.DismissUpdate();
            return Task.CompletedTask;
        }
        return UpdateNow();
    }

    [RelayCommand]
    private void DismissUpdate() => Controller.DismissUpdate();

    public AppController Controller { get; }

    public HomeViewModel Home { get; }

    public KeysViewModel KeysPage { get; }

    public RoutesViewModel Routes { get; }

    public SettingsViewModel Settings { get; }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsHome), nameof(IsKeys), nameof(IsRoutes), nameof(IsSettings), nameof(IsAdmin))]
    private ObservableObject _current;

    public bool IsHome => Current == Home;

    public bool IsKeys => Current == KeysPage;

    public bool IsRoutes => Current == Routes;

    public bool IsSettings => Current == Settings;

    public bool IsAdmin => Current is AdminViewModel;

    [RelayCommand]
    private void Go(string page)
    {
        OnPropertyChanged(nameof(IsWhole));
        Current = page switch
        {
            "keys" => KeysPage,
            "routes" => Routes,
            "settings" => Settings,
            "admin" when Controller.IsAdmin => AdminPage,
            _ => Home,
        };
        if (Current == Settings)
        {
            _ = Settings.RefreshAsync();
        }
        if (Current is AdminViewModel admin)
        {
            _ = admin.OpenAsync();
        }
    }
}
