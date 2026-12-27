using Avalonia;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Vampn.App.ViewModels;

namespace Vampn.App.Views;

/// <summary>Полоса обновления сверху обоих окон; что в ней написано - решает UpdateBanner.</summary>
public sealed class UpdateBar : Border
{
    private readonly TextBlock _title = new() { FontWeight = FontWeight.SemiBold, FontSize = 15, TextWrapping = TextWrapping.Wrap };
    private readonly TextBlock _text = new() { FontSize = 13, Opacity = 0.8, TextWrapping = TextWrapping.Wrap };
    private readonly ProgressBar _progress = new() { Maximum = 100, Height = 4, MinHeight = 4, Margin = new Thickness(0, 6, 0, 0) };
    private readonly Button _action = new() { Classes = { "onbanner" }, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 0, 0) };
    private readonly Button _close = new()
    {
        Content = "✕", Background = Brushes.Transparent, BorderThickness = new Thickness(0), Padding = new Thickness(8), MinWidth = 32,
        VerticalAlignment = VerticalAlignment.Center, HorizontalContentAlignment = HorizontalAlignment.Center, Margin = new Thickness(4, 0, -8, 0),
    };
    private MainWindowViewModel? _vm;

    public UpdateBar()
    {
        Classes.Add("banner");
        AutomationProperties.SetName(_close, "Не сейчас");
        Grid.SetColumn(_action, 1);
        Grid.SetColumn(_close, 2);
        Child = new Grid
        {
            ColumnDefinitions = new ColumnDefinitions("*,Auto,Auto"),
            Children = { new StackPanel { Spacing = 2, VerticalAlignment = VerticalAlignment.Center, Children = { _title, _text, _progress } }, _action, _close },
        };
        IsVisible = false;
    }

    protected override Type StyleKeyOverride => typeof(Border);

    protected override void OnDataContextChanged(EventArgs e)
    {
        base.OnDataContextChanged(e);
        if (_vm is not null)
        {
            _vm.PropertyChanged -= OnChanged;
        }
        _vm = DataContext as MainWindowViewModel;
        if (_vm is not null)
        {
            _vm.PropertyChanged += OnChanged;
            _action.Command = _vm.UpdateActionCommand;
            _close.Command = _vm.DismissUpdateCommand;
        }
        Refresh();
    }

    private void OnChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(MainWindowViewModel.Banner))
        {
            Refresh();
        }
    }

    private void Refresh()
    {
        var b = _vm?.Banner;
        IsVisible = b is not null;
        if (b is null)
        {
            return;
        }
        _title.Text = b.Title;
        _text.Text = b.Text;
        _progress.IsVisible = b.Progress is not null;
        _progress.Value = b.Progress ?? 0;
        _action.Content = b.Action;
        _action.IsVisible = b.Action is not null;
        _close.IsVisible = b.Closable;
    }
}
