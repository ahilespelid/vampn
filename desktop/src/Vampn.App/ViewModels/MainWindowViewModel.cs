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
            OnPropertyChanged(nameof(UpdateNotice));
            OnPropertyChanged(nameof(UpdateTitle));
            OnPropertyChanged(nameof(ShowUpdateNow));
        };
        controller.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(AppController.IsAdmin) or nameof(AppController.User) or nameof(AppController.LoggedIn))
            {
                OnPropertyChanged(nameof(ShowAdmin));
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

    /// <summary>«vampn обновится через N с»: видно на любой странице, пока служба готовится ставить обновление.</summary>
    public string? UpdateNotice => UpdateFormat.Notice(Controller.Status.Update);

    public string? UpdateTitle => UpdateFormat.NoticeTitle(Controller.Status.Update);

    public bool ShowUpdateNow => Controller.Status.Update?.State == "ready";

    [RelayCommand]
    private async Task UpdateNow()
    {
        try
        {
            await Controller.UpdateCommandAsync(Vampn.Core.Ipc.IpcOps.UpdateInstall);
        }
        catch (Exception e) when (e is Vampn.Core.Ipc.IpcException or OperationCanceledException or IOException)
        {
            Controller.LastError = e.Message;
        }
    }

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
