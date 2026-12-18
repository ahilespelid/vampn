using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;

namespace Vampn.App.ViewModels;

public sealed partial class MainWindowViewModel : ObservableObject
{
    public MainWindowViewModel(AppController controller)
    {
        Controller = controller;
        Home = new HomeViewModel(controller, this);
        KeysPage = new KeysViewModel(controller);
        Routes = new RoutesViewModel(controller);
        Settings = new SettingsViewModel(controller);
        _current = Home;
    }

    public AppController Controller { get; }

    public HomeViewModel Home { get; }

    public KeysViewModel KeysPage { get; }

    public RoutesViewModel Routes { get; }

    public SettingsViewModel Settings { get; }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsHome), nameof(IsKeys), nameof(IsRoutes), nameof(IsSettings))]
    private ObservableObject _current;

    public bool IsHome => Current == Home;

    public bool IsKeys => Current == KeysPage;

    public bool IsRoutes => Current == Routes;

    public bool IsSettings => Current == Settings;

    [RelayCommand]
    private void Go(string page)
    {
        Current = page switch
        {
            "keys" => KeysPage,
            "routes" => Routes,
            "settings" => Settings,
            _ => Home,
        };
        if (Current == Settings)
        {
            _ = Settings.RefreshAsync();
        }
    }
}
