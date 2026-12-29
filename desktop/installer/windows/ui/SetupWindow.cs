// Окно установщика vampn: шар с крыланом, одна кнопка, проценты, «Готово». Само ничего не ставит: запускает этот же установщик
// (Inno Setup, vampn.iss) тихо и показывает его ход. Кладёт и запускает окно сам установщик, см. InitializeSetup в vampn.iss.
// Собирается компилятором из Windows (.NET Framework, C# 5), поэтому один файл без XAML: build.ps1.
//
//   vampn-setup-ui.exe --setup="C:\...\vampn-setup-X.exe"     настоящая установка
//   vampn-setup-ui.exe --show[=start|tune|work|done|fail]     показ без установки; ещё --update, --fail, --shot=файл.png, --at=мс, --scale=2
//
// Код выхода: 0 - окно закрыли, 10 - установлено, открыть vampn, 20 - окно не показать (установщик покажет обычный мастер).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;

[assembly: AssemblyTitle("Установка vampn")]
[assembly: AssemblyProduct("vampn")]
[assembly: TargetFramework(".NETFramework,Version=v4.7.2", FrameworkDisplayName = ".NET Framework 4.7.2")]

namespace Vampn.Setup
{
    internal static class Program
    {
        internal const int Closed = 0, OpenApp = 10, NoWindow = 20;

        [STAThread]
        private static int Main(string[] args)
        {
            SetupWindow window = null;
            try
            {
                var o = new Options(args);
                if (!o.Show && !File.Exists(o.Setup))
                {
                    return NoWindow;
                }
                Look.Load();
                var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
                window = new SetupWindow(o);
                app.DispatcherUnhandledException += delegate(object s, DispatcherUnhandledExceptionEventArgs e)
                {
                    Trace.WriteLine(e.Exception);
                    e.Handled = true;
                    Environment.Exit(window.Installed ? Closed : window.Working ? 1 : NoWindow);
                };
                app.Run(window);
                return window.Result;
            }
            catch (Exception e)
            {
                Trace.WriteLine(e);
                return window != null && window.Installed ? Closed : NoWindow;
            }
        }
    }

    internal sealed class Options
    {
        public readonly string Setup = "", State = "start", Version = "", Shot;
        public readonly bool Show, Update, Fail;
        public readonly int At = 2500;
        public readonly double Scale = 1;

        public Options(IEnumerable<string> args)
        {
            foreach (var a in args)
            {
                var i = a.IndexOf('=');
                var name = i < 0 ? a : a.Substring(0, i);
                var value = i < 0 ? "" : a.Substring(i + 1);
                switch (name)
                {
                    case "--setup": Setup = value; break;
                    case "--version": Version = value; break;
                    case "--show": Show = true; if (value != "") { State = value; } break;
                    case "--update": Update = true; break;
                    case "--fail": Fail = true; break;
                    case "--shot": Shot = value; break;
                    case "--at": At = int.Parse(value, CultureInfo.InvariantCulture); break;
                    case "--scale": Scale = double.Parse(value, CultureInfo.InvariantCulture); break;
                }
            }
        }
    }

    /// <summary>Цвета и шрифты приложения (mobile/src/theme.ts, ночь).</summary>
    internal static class Look
    {
        public static readonly Brush Bg = Ink("#07020a"), Text = Ink("#f8ead2"), Muted = Ink("#b9a59c"), Gold = Ink("#f3d98c"), Card = Ink("#1b0710"),
            Edge = Ink("#8b3346"), Veil = Ink("#b307020a"), Off = Ink("#3a1a26"), On = Ink("#c41f41");

        public static FontFamily Sans, Serif;

        public static void Load()
        {
            var dir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "vampn-setup-fonts");
            Directory.CreateDirectory(dir);
            var self = Assembly.GetExecutingAssembly();
            foreach (var name in self.GetManifestResourceNames())
            {
                if (!name.EndsWith(".ttf", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                var file = Path.Combine(dir, name);
                using (var from = self.GetManifestResourceStream(name))
                {
                    if (File.Exists(file) && new FileInfo(file).Length == from.Length)
                    {
                        continue;
                    }
                    using (var to = File.Create(file))
                    {
                        from.CopyTo(to);
                    }
                }
            }
            var root = new Uri(dir + Path.DirectorySeparatorChar);
            Sans = new FontFamily(root, "./#IBM Plex Sans, Segoe UI");
            Serif = new FontFamily(root, "./#Cormorant Garamond SemiBold, Georgia");
        }

        public static Brush Ink(string hex)
        {
            var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            b.Freeze();
            return b;
        }

        public static FormattedText Words(Visual on, string text, FontFamily font, double size, FontWeight weight, Brush ink)
        {
            return new FormattedText(text, CultureInfo.GetCultureInfo("ru"), FlowDirection.LeftToRight, new Typeface(font, FontStyles.Normal, weight, FontStretches.Normal),
                size, ink, VisualTreeHelper.GetDpi(on).PixelsPerDip);
        }

        /// <summary>Золотая рамка у того, что выбрано клавишей Tab.</summary>
        public static Style Focus(double radius = 4)
        {
            var ring = new FrameworkElementFactory(typeof(System.Windows.Shapes.Rectangle));
            ring.SetValue(System.Windows.Shapes.Shape.StrokeProperty, Gold);
            ring.SetValue(System.Windows.Shapes.Shape.StrokeThicknessProperty, 2.0);
            ring.SetValue(System.Windows.Shapes.Rectangle.RadiusXProperty, radius);
            ring.SetValue(System.Windows.Shapes.Rectangle.RadiusYProperty, radius);
            ring.SetValue(FrameworkElement.MarginProperty, new Thickness(-3));
            var style = new Style();
            style.Setters.Add(new Setter(Control.TemplateProperty, new ControlTemplate { VisualTree = ring }));
            return style;
        }
    }

    /// <summary>Кнопка «Фаза», та же, что в приложении (mobile/src/PhaseBtn.tsx): слева серп света, при нажатии свет заливает её целиком.</summary>
    internal sealed class PhaseButton : Button
    {
        private const double Crescent = 15;
        private readonly string _title;
        private readonly Brush _body = Shade("#2a2a32", "#19191e");
        private readonly Pen _line = new Pen(Look.Ink("#995a5a67"), 1);

        public PhaseButton(string title)
        {
            _title = title;
            Width = 206;
            Height = 50;
            Template = new ControlTemplate(typeof(Button));
            FocusVisualStyle = Look.Focus(28);
            Cursor = Cursors.Hand;
            AutomationProperties.SetName(this, title);
            _line.Freeze();
        }

        private static Brush Shade(string top, string bottom)
        {
            var b = new LinearGradientBrush((Color)ColorConverter.ConvertFromString(top), (Color)ColorConverter.ConvertFromString(bottom), 90);
            b.Freeze();
            return b;
        }

        protected override void OnIsPressedChanged(DependencyPropertyChangedEventArgs e)
        {
            base.OnIsPressedChanged(e);
            InvalidateVisual();
        }

        protected override void OnRender(DrawingContext dc)
        {
            double w = ActualWidth, h = ActualHeight, r = h / 2;
            if (IsPressed)
            {
                dc.DrawRoundedRectangle(Look.Ink("#d42a4b"), null, new Rect(0, 0, w, h), r, r);
            }
            else
            {
                dc.DrawRoundedRectangle(_body, _line, new Rect(.5, .5, w - 1, h - 1), r - .5, r - .5);
                dc.DrawGeometry(Light(r), null, Cap(r, h));
            }
            var words = Look.Words(this, _title, Look.Sans, 18, FontWeights.SemiBold, Brushes.White);
            dc.DrawText(words, new Point((w - words.Width) / 2, (h - words.Height) / 2));
        }

        /// <summary>Центр света сдвинут вправо от скругления: полоса сама сходит на нет сверху и снизу.</summary>
        private static Brush Light(double r)
        {
            double reach = r + Crescent;
            var b = new RadialGradientBrush { MappingMode = BrushMappingMode.Absolute, Center = new Point(reach, r), GradientOrigin = new Point(reach, r), RadiusX = reach, RadiusY = reach };
            b.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#00e0284a"), r / reach));
            b.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#66e0284a"), (r + Crescent * .45) / reach));
            b.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#f2ff5f7a"), (r + Crescent * .72) / reach));
            b.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#ff5f7a"), 1));
            b.Freeze();
            return b;
        }

        private static Geometry Cap(double r, double h)
        {
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                c.BeginFigure(new Point(r + Crescent, 0), true, true);
                c.LineTo(new Point(r, 0), false, false);
                c.ArcTo(new Point(r, h), new Size(r, r), 0, false, SweepDirection.Counterclockwise, false, false);
                c.LineTo(new Point(r + Crescent, h), false, false);
            }
            g.Freeze();
            return g;
        }
    }

    /// <summary>Слово, которое нажимается; без слова - крестик.</summary>
    internal sealed class WordButton : Button
    {
        private readonly string _title;
        private readonly Brush _ink;

        public WordButton(string title, Brush ink, double width, double height, string name)
        {
            _title = title;
            _ink = ink;
            Width = width;
            Height = height;
            Template = new ControlTemplate(typeof(Button));
            FocusVisualStyle = Look.Focus();
            Cursor = Cursors.Hand;
            AutomationProperties.SetName(this, name);
        }

        protected override void OnMouseEnter(MouseEventArgs e)
        {
            base.OnMouseEnter(e);
            InvalidateVisual();
        }

        protected override void OnMouseLeave(MouseEventArgs e)
        {
            base.OnMouseLeave(e);
            InvalidateVisual();
        }

        protected override void OnRender(DrawingContext dc)
        {
            var ink = IsMouseOver ? Look.Text : _ink;
            dc.DrawRectangle(Brushes.Transparent, null, new Rect(RenderSize));
            if (_title == null)
            {
                double x = ActualWidth / 2, y = ActualHeight / 2;
                var pen = new Pen(ink, 1.4) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round };
                dc.DrawLine(pen, new Point(x - 5, y - 5), new Point(x + 5, y + 5));
                dc.DrawLine(pen, new Point(x + 5, y - 5), new Point(x - 5, y + 5));
                return;
            }
            var words = Look.Words(this, _title, Look.Sans, 15, FontWeights.Normal, ink);
            dc.DrawText(words, new Point((ActualWidth - words.Width) / 2, (ActualHeight - words.Height) / 2));
        }
    }

    /// <summary>Строка с переключателем: нажимается вся.</summary>
    internal sealed class Switch : CheckBox
    {
        private readonly string _title;

        public Switch(string title, bool on)
        {
            _title = title;
            IsChecked = on;
            Height = 50;
            Template = new ControlTemplate(typeof(CheckBox));
            FocusVisualStyle = Look.Focus();
            Cursor = Cursors.Hand;
            AutomationProperties.SetName(this, title);
            Checked += delegate { InvalidateVisual(); };
            Unchecked += delegate { InvalidateVisual(); };
        }

        protected override void OnRender(DrawingContext dc)
        {
            var on = IsChecked == true;
            dc.DrawRectangle(Brushes.Transparent, null, new Rect(RenderSize));
            var words = Look.Words(this, _title, Look.Sans, 15, FontWeights.Normal, Look.Text);
            dc.DrawText(words, new Point(0, (ActualHeight - words.Height) / 2));
            double x = ActualWidth - 44, y = (ActualHeight - 26) / 2;
            dc.DrawRoundedRectangle(on ? Look.On : Look.Off, null, new Rect(x, y, 44, 26), 13, 13);
            dc.DrawEllipse(on ? Brushes.White : Look.Muted, null, new Point(x + (on ? 31 : 13), y + 13), 10, 10);
        }
    }

    /// <summary>Слово vampn наверху, буквы вразрядку.</summary>
    internal sealed class NameMark : FrameworkElement
    {
        protected override void OnRender(DrawingContext dc)
        {
            const string Name = "vampn";
            const double Gap = 34 * .12;
            double width = -Gap;
            var letters = new List<FormattedText>();
            foreach (var c in Name)
            {
                var l = Look.Words(this, c.ToString(), Look.Serif, 34, FontWeights.SemiBold, Look.Gold);
                letters.Add(l);
                width += l.WidthIncludingTrailingWhitespace + Gap;
            }
            var x = (ActualWidth - width) / 2;
            foreach (var l in letters)
            {
                dc.DrawText(l, new Point(x, (ActualHeight - l.Height) / 2));
                x += l.WidthIncludingTrailingWhitespace + Gap;
            }
        }
    }

    internal sealed class SetupWindow : Window
    {
        private const double W = 440, H = 600, Low = 394;
        private const string UninstallKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{9B2E3C4D-7A1F-4E52-9D3B-5C7A8E1F0B21}_is1";
        /// <summary>Сообщение тихого установщика: wParam - сколько сотых процента файлов уже на месте (vampn.iss, CurInstallProgressChanged).</summary>
        private const int Progress = 0x8000 + 77;

        private readonly Options _o;
        private readonly bool _update;
        private readonly Sky _sky = new Sky();
        private readonly Canvas _root = new Canvas { Width = W, Height = H, ClipToBounds = true, Background = Look.Bg };
        private readonly Dictionary<string, Canvas> _panes = new Dictionary<string, Canvas>();
        private readonly Grid _set = new Grid { Width = W, Height = H, Background = Look.Veil, Visibility = Visibility.Collapsed };
        private readonly WordButton _close;
        private readonly TextBlock _percent;
        private readonly Switch _autostart = new Switch("Включать вместе с Windows", true), _icon = new Switch("Значок на рабочем столе", false);
        private readonly TextBlock _folder;
        private PhaseButton _go, _open, _again, _setOk;
        private WordButton _tune;
        private readonly DispatcherTimer _tick;
        private double _shown, _want;
        private int? _exit;
        private bool _fake;
        private string _dir;

        public int Result { get; private set; }
        public bool Working { get; private set; }
        public bool Installed { get; private set; }

        public SetupWindow(Options o)
        {
            _o = o;
            _update = o.Show ? o.Update : AlreadyInstalled();
            _dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "vampn");

            Title = "Установка vampn";
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            Background = Look.Bg;
            FontFamily = Look.Sans;
            FontSize = 15;
            Foreground = Look.Text;
            UseLayoutRounding = true;
            System.Windows.Shell.WindowChrome.SetWindowChrome(this, new System.Windows.Shell.WindowChrome
            {
                CaptionHeight = 0, CornerRadius = new CornerRadius(0), GlassFrameThickness = new Thickness(1), ResizeBorderThickness = new Thickness(0), UseAeroCaptionButtons = false,
            });
            // мелкий экран с крупным масштабом: окно целиком меньше, а не обрезано
            var fit = Math.Min(1, (SystemParameters.WorkArea.Height - 16) / H);
            Width = W * fit;
            Height = H * fit;
            _root.LayoutTransform = new ScaleTransform(fit, fit);
            Content = _root;

            _sky.Width = W;
            _sky.Height = H;
            _root.Children.Add(_sky);
            Put(_root, new NameMark { Width = W, Height = 40, IsHitTestVisible = false }, 0, 18);

            _go = new PhaseButton(_update ? "Обновить" : "Установить") { IsDefault = true };
            _go.Click += delegate { Start(); };
            Put(Pane("start"), _go, (W - 206) / 2, Low);
            _tune = new WordButton("Настроить", Look.Muted, 110, 44, "Настроить");
            _tune.Click += delegate { Tune(true); };
            if (!_update)
            {
                Put(Pane("start"), _tune, (W - 110) / 2, Low + 50 + 14);
            }

            _percent = Line("0%", 44, 50, FontWeights.SemiBold, Look.Text);
            Put(Pane("work"), _percent, 0, Low);
            Put(Pane("work"), Line(_update ? "Обновляем" : "Устанавливаем", 15, 21, FontWeights.Normal, Look.Muted), 0, Low + 56);

            _open = new PhaseButton("Открыть vampn") { IsDefault = true };
            _open.Click += delegate { Result = Program.OpenApp; Close(); };
            Put(Pane("done"), _open, (W - 206) / 2, Low);
            Put(Pane("done"), Line(_update ? "Обновлено" : "Готово", 25, 31, FontWeights.SemiBold, Look.Text), 0, Low + 50 + 16);

            _again = new PhaseButton("Повторить") { IsDefault = true };
            _again.Click += delegate { Start(); };
            Put(Pane("fail"), _again, (W - 206) / 2, Low);
            Put(Pane("fail"), Line("Не установилось", 25, 31, FontWeights.SemiBold, Look.Text), 0, Low + 50 + 12);
            var help = Line("Закройте vampn, если он открыт, и попробуйте ещё раз.", 15, 21, FontWeights.Normal, Look.Muted);
            help.Width = 320;
            Put(Pane("fail"), help, (W - 320) / 2, Low + 50 + 12 + 31 + 6);

            if (o.Version != "")
            {
                Put(_root, Line("Версия " + o.Version, 13, 18, FontWeights.Normal, Look.Muted), 0, H - 34);
            }

            _folder = new TextBlock { FontSize = 14, Foreground = Look.Muted, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 280 };
            _set.Children.Add(TunePanel());
            _root.Children.Add(_set);

            _close = new WordButton(null, Look.Muted, 40, 40, "Закрыть");
            _close.Click += delegate { Close(); };
            Put(_root, _close, W - 46, 6);
            Panel.SetZIndex(_set, 1);

            MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e) { if (e.ButtonState == MouseButtonState.Pressed) { DragMove(); } };
            PreviewKeyDown += OnKey;
            Closing += delegate(object s, System.ComponentModel.CancelEventArgs e) { e.Cancel = Working; };
            SourceInitialized += delegate { Hook(); };
            _tick = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(33) };
            _tick.Tick += delegate { Step(); };
            Loaded += delegate { Begin(); };
        }

        // ---------- что на экране ----------

        private Canvas Pane(string name)
        {
            Canvas p;
            if (!_panes.TryGetValue(name, out p))
            {
                _panes[name] = p = new Canvas { Width = W, Height = H, Visibility = Visibility.Collapsed };
                _root.Children.Add(p);
            }
            return p;
        }

        private static void Put(Canvas on, UIElement what, double x, double y)
        {
            Canvas.SetLeft(what, x);
            Canvas.SetTop(what, y);
            on.Children.Add(what);
        }

        private static TextBlock Line(string text, double size, double height, FontWeight weight, Brush ink)
        {
            return new TextBlock
            {
                Text = text, Width = W, FontSize = size, LineHeight = height, LineStackingStrategy = LineStackingStrategy.BlockLineHeight, FontWeight = weight, Foreground = ink,
                TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, IsHitTestVisible = false,
            };
        }

        private UIElement TunePanel()
        {
            var rows = new StackPanel();
            rows.Children.Add(_autostart);
            rows.Children.Add(_icon);
            var place = new Grid { Height = 50 };
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Left };
            words.Children.Add(new TextBlock { Text = "Папка" });
            _folder.Text = _dir;
            words.Children.Add(_folder);
            place.Children.Add(words);
            var change = new WordButton("Изменить", Look.Gold, 78, 44, "Изменить папку") { HorizontalAlignment = HorizontalAlignment.Right };
            change.Click += delegate { PickFolder(); };
            place.Children.Add(change);
            rows.Children.Add(place);
            _setOk = new PhaseButton("Готово") { Margin = new Thickness(0, 16, 0, 0), HorizontalAlignment = HorizontalAlignment.Center };
            _setOk.Click += delegate { Tune(false); };
            rows.Children.Add(_setOk);
            KeyboardNavigation.SetTabNavigation(_set, KeyboardNavigationMode.Cycle);
            return new Border
            {
                Background = Look.Card, BorderBrush = Look.Edge, BorderThickness = new Thickness(0, 1, 0, 0), Padding = new Thickness(28, 22, 28, 26),
                VerticalAlignment = VerticalAlignment.Bottom, Child = rows,
            };
        }

        private void Turn(string pane)
        {
            foreach (var p in _panes)
            {
                p.Value.Visibility = p.Key == pane ? Visibility.Visible : Visibility.Collapsed;
            }
            _close.Visibility = pane == "work" ? Visibility.Collapsed : Visibility.Visible;
            _sky.Thread = pane == "work" ? (Point?)null : new Point(W / 2, Low);
            Button first = pane == "start" ? _go : pane == "done" ? _open : pane == "fail" ? _again : null;
            if (first != null)
            {
                Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(delegate { first.Focus(); }));
            }
        }

        private void Tune(bool open)
        {
            _set.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
            _panes["start"].IsEnabled = !open;
            _go.IsDefault = !open;
            _setOk.IsDefault = open;
            _close.Visibility = open ? Visibility.Collapsed : Visibility.Visible;
            Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(delegate { (open ? (UIElement)_autostart : _tune).Focus(); }));
        }

        private void PickFolder()
        {
            using (var d = new System.Windows.Forms.FolderBrowserDialog { Description = "Куда установить vampn" })
            {
                if (d.ShowDialog(new Parented(new WindowInteropHelper(this).Handle)) != System.Windows.Forms.DialogResult.OK || d.SelectedPath == "")
                {
                    return;
                }
                var dir = d.SelectedPath.TrimEnd('\\');
                _dir = string.Equals(Path.GetFileName(dir), "vampn", StringComparison.OrdinalIgnoreCase) ? dir : dir + @"\vampn";
                _folder.Text = _dir;
                _folder.ToolTip = _dir;
            }
        }

        private void OnKey(object sender, KeyEventArgs e)
        {
            if (e.Key != Key.Escape)
            {
                return;
            }
            e.Handled = true;
            if (_set.Visibility == Visibility.Visible)
            {
                Tune(false);
            }
            else
            {
                Close();
            }
        }

        private void Begin()
        {
            _sky.Goal = .22;
            Turn("start");
            Activate();
            if (_o.Show)
            {
                switch (_o.State)
                {
                    case "tune": Tune(true); break;
                    case "work": Start(); break;
                    case "done": _sky.Goal = 1; _sky.Flash(); Turn("done"); break;
                    case "fail": _sky.Goal = .12; Turn("fail"); break;
                }
            }
            if (_o.Shot != null)
            {
                var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(_o.At) };
                t.Tick += delegate { t.Stop(); Shoot(_o.Shot); Working = false; Close(); };
                t.Start();
            }
        }

        private void Shoot(string file)
        {
            var b = new RenderTargetBitmap((int)(W * _o.Scale), (int)(H * _o.Scale), 96 * _o.Scale, 96 * _o.Scale, PixelFormats.Pbgra32);
            b.Render(_root);
            var png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(b));
            using (var to = File.Create(file))
            {
                png.Save(to);
            }
        }

        // ---------- установка ----------

        private static bool AlreadyInstalled()
        {
            using (var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
            using (var key = root.OpenSubKey(UninstallKey))
            {
                var dir = key == null ? null : key.GetValue("InstallLocation") as string;
                return !string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "vampn.exe"));
            }
        }

        private void Start()
        {
            if (Working)
            {
                return;
            }
            Working = true;
            _exit = null;
            _shown = _want = 0;
            _percent.Text = "0%";
            _go.IsEnabled = _again.IsEnabled = _tune.IsEnabled = false;
            _sky.Charge();
            var wait = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(600) };
            wait.Tick += delegate
            {
                wait.Stop();
                _go.IsEnabled = _again.IsEnabled = _tune.IsEnabled = true;
                Turn("work");
                _sky.Busy = true;
                _sky.Goal = .06;
                if (_o.Show)
                {
                    _fake = true;
                }
                else
                {
                    Launch();
                }
                _tick.Start();
            };
            wait.Start();
        }

        /// <summary>Тот же установщик, тихо. При обновлении папку и прежний выбор он помнит сам.</summary>
        private void Launch()
        {
            var args = new StringBuilder("/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /FORCECLOSEAPPLICATIONS /UIWND=");
            args.Append(new WindowInteropHelper(this).Handle.ToInt64().ToString(CultureInfo.InvariantCulture));
            args.Append(" /LOG=\"").Append(Path.Combine(Path.GetTempPath(), "vampn-setup.log")).Append('"');
            if (!_update)
            {
                var tasks = (_autostart.IsChecked == true ? "autostart" : "") + (_icon.IsChecked == true ? ",desktopicon" : "");
                args.Append(" /TASKS=\"").Append(tasks.TrimStart(',')).Append('"');
                args.Append(" /DIR=\"").Append(_dir).Append('"');
            }
            try
            {
                var p = new Process { StartInfo = new ProcessStartInfo(_o.Setup, args.ToString()) { UseShellExecute = false }, EnableRaisingEvents = true };
                p.Exited += delegate
                {
                    var code = p.ExitCode;
                    Dispatcher.BeginInvoke(new Action(delegate { _exit = code; }));
                };
                p.Start();
            }
            catch (Exception e)
            {
                Trace.WriteLine(e);
                _exit = -1;
            }
        }

        private void Step()
        {
            if (_fake)
            {
                _want = Math.Min(.95, _want + .006);
                if (_o.Fail && _want > .42)
                {
                    _exit = 1;
                }
                else if (_want >= .95)
                {
                    _exit = 0;
                }
            }
            if (_exit.HasValue && _exit.Value != 0)
            {
                End(false);
                return;
            }
            // пока служба останавливается и ставится, процентов нет: стрелка чуть ползёт, чтобы было видно, что работа идёт
            var want = _exit.HasValue ? 1 : Math.Max(_want, Math.Min(.04, _shown + .0004));
            _shown = Math.Max(_shown, Math.Min(want, _shown + Math.Max(.0008, (want - _shown) * .12)));
            if (want >= 1 && _shown > .995)
            {
                _shown = 1;
            }
            _percent.Text = Math.Floor(_shown * 100 + 1e-6).ToString(CultureInfo.InvariantCulture) + "%";
            _sky.Goal = .06 + _shown * .94;
            if (_shown >= 1)
            {
                End(true);
            }
        }

        private void End(bool ok)
        {
            _tick.Stop();
            _fake = false;
            Working = false;
            Installed |= ok;
            _sky.Busy = false;
            _sky.Goal = ok ? 1 : .12;
            if (ok)
            {
                _sky.Flash();
                _sky.Fly("swoop");
            }
            else
            {
                _sky.Fly("scare");
            }
            Turn(ok ? "done" : "fail");
        }

        // ---------- окно ----------

        private void Hook()
        {
            var handle = new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(handle).AddHook(delegate(IntPtr hwnd, int msg, IntPtr w, IntPtr l, ref bool handled)
            {
                if (msg == Progress)
                {
                    handled = true;
                    _want = Math.Max(_want, Math.Min(1, w.ToInt64() / 10000.0) * .95);
                }
                return IntPtr.Zero;
            });
            var round = 2;
            try
            {
                DwmSetWindowAttribute(handle, 33, ref round, 4); // скруглённые углы Windows 11, в Windows 10 их нет
            }
            catch (Exception e)
            {
                Trace.WriteLine(e);
            }
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int what, ref int value, int size);

        private sealed class Parented : System.Windows.Forms.IWin32Window
        {
            private readonly IntPtr _handle;

            public Parented(IntPtr handle)
            {
                _handle = handle;
            }

            public IntPtr Handle
            {
                get { return _handle; }
            }
        }
    }
}
