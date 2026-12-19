using System.Globalization;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Data;
using Avalonia.Data.Converters;
using Avalonia.Media;

namespace Vampn.App.Views;

/// <summary>
/// Линейный значок из мобильного приложения (src/icons.tsx): геометрия в сетке 24×24 масштабируется целиком вместе с линией,
/// как SVG viewBox. Толщина 1.6 - как у значков приложения, у кнопки VPN 2.2.
/// </summary>
public sealed class LineIcon : Control
{
    public static readonly StyledProperty<Geometry?> DataProperty = AvaloniaProperty.Register<LineIcon, Geometry?>(nameof(Data));

    public static readonly StyledProperty<IBrush?> StrokeProperty = AvaloniaProperty.Register<LineIcon, IBrush?>(nameof(Stroke));

    public static readonly StyledProperty<double> ThicknessProperty = AvaloniaProperty.Register<LineIcon, double>(nameof(Thickness), 1.6);

    static LineIcon()
    {
        AffectsRender<LineIcon>(DataProperty, StrokeProperty, ThicknessProperty);
    }

    public Geometry? Data
    {
        get => GetValue(DataProperty);
        set => SetValue(DataProperty, value);
    }

    public IBrush? Stroke
    {
        get => GetValue(StrokeProperty);
        set => SetValue(StrokeProperty, value);
    }

    public double Thickness
    {
        get => GetValue(ThicknessProperty);
        set => SetValue(ThicknessProperty, value);
    }

    public override void Render(DrawingContext context)
    {
        if (Data is not { } data || Stroke is not { } stroke)
        {
            return;
        }
        var size = Math.Min(Bounds.Width, Bounds.Height);
        var scale = size / 24;
        var matrix = Matrix.CreateScale(scale, scale) * Matrix.CreateTranslation((Bounds.Width - size) / 2, (Bounds.Height - size) / 2);
        using (context.PushTransform(matrix))
        {
            context.DrawGeometry(null, new Pen(stroke, Thickness, lineCap: PenLineCap.Round, lineJoin: PenLineJoin.Round), data);
        }
    }
}

/// <summary>Пункт меню слева: значок в «таблетке», подпись; выбранный - красный, с чертой у края (как вкладки приложения).</summary>
public sealed class NavButton : Button
{
    public static readonly StyledProperty<Geometry?> IconProperty = AvaloniaProperty.Register<NavButton, Geometry?>(nameof(Icon));

    public Geometry? Icon
    {
        get => GetValue(IconProperty);
        set => SetValue(IconProperty, value);
    }
}

/// <summary>Круги-«радар» главной карточки (HomeScreen мобильного приложения): кольца и перекрестие тонкой линией цвета рамки.</summary>
public sealed class Radar : Control
{
    // кольца приложения (45..145 в рисунке 430×240, вписанном в 288) в долях самого большого
    private static readonly double[] Rings = [45 / 145.0, 70 / 145.0, 95 / 145.0, 120 / 145.0, 1];

    public static readonly StyledProperty<IBrush?> StrokeProperty = AvaloniaProperty.Register<Radar, IBrush?>(nameof(Stroke));

    static Radar()
    {
        AffectsRender<Radar>(StrokeProperty);
    }

    public IBrush? Stroke
    {
        get => GetValue(StrokeProperty);
        set => SetValue(StrokeProperty, value);
    }

    public override void Render(DrawingContext context)
    {
        if (Stroke is not { } stroke)
        {
            return;
        }
        var pen = new Pen(stroke, 1);
        var c = new Point(Bounds.Width / 2, Bounds.Height / 2);
        var r = Math.Min(Bounds.Width, Bounds.Height) / 2;
        foreach (var k in Rings)
        {
            context.DrawEllipse(null, pen, c, r * k, r * k);
        }
        // перекрестие: по вертикали чуть дальше четвёртого кольца, по горизонтали - на всю ширину рисунка (215 из 145)
        context.DrawLine(pen, new Point(c.X, c.Y - r * 120 / 145.0 - 1), new Point(c.X, c.Y + r * 120 / 145.0 + 1));
        context.DrawLine(pen, new Point(c.X - r * 215 / 145.0, c.Y), new Point(c.X + r * 215 / 145.0, c.Y));
    }
}

/// <summary>Выбор из нескольких «таблеток» (RadioButton) по числу: IsChecked = значение == параметр; выбранная пишет параметр обратно.</summary>
public sealed class IntEqualsConverter : IValueConverter
{
    public static readonly IntEqualsConverter Instance = new();

    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is int v && int.TryParse(parameter?.ToString(), out var p) && v == p;

    public object? ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is true && int.TryParse(parameter?.ToString(), out var p) ? p : BindingOperations.DoNothing;
}
