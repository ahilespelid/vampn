using Avalonia.Controls;

namespace Vampn.App.Views;

public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        Dialogs.Owner = this;
        Activated += (_, _) => Dialogs.Owner = this;
    }

    /// <summary>Крестик прячет окно в трей: VPN продолжает работать. Выход - из меню значка.</summary>
    protected override void OnClosing(WindowClosingEventArgs e)
    {
        if (!App.Exiting)
        {
            e.Cancel = true;
            Hide();
        }
        base.OnClosing(e);
    }
}
