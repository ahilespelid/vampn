// Живой шар с крыланом из приложения (mobile/src/sky/skyHtml.ts), перенесённый на WPF: точки, нити между ними, редкие сигналы,
// полёт, заряд по нити от кнопки. Числа те же, что там; нет только того, что установщику не нужно (касания, включённый VPN).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Windows;
using System.Windows.Media;

namespace Vampn.Setup
{
    internal sealed class Sky : FrameworkElement
    {
        private const int N = 1500;
        private const double Top = 62, Tall = 322, ChargeTime = .6;
        private static readonly double[] Low = { 104, 28, 46 }, Mid = { 224, 40, 74 }, High = { 255, 226, 196 };
        private static readonly Color Glow = Color.FromRgb(224, 40, 74), Line = Color.FromRgb(255, 150, 140), Sig = Color.FromRgb(255, 196, 172),
            Dust = Color.FromRgb(255, 190, 170), Rope = Color.FromRgb(161, 60, 80), Back = Color.FromRgb(7, 2, 10);

        private readonly bool _calm = !SystemParameters.ClientAreaAnimation;
        private readonly Random _r = new Random();
        private readonly Stopwatch _clock = Stopwatch.StartNew();
        private readonly double[][] _pts = new double[N][], _hubs = new double[150][];
        private readonly int[][] _near;
        private readonly List<Web> _web = new List<Web>();
        private readonly List<Point> _wing = new List<Point>();
        private readonly Geometry _body = Geometry.Parse("F1 M120 44C130 44 134 56 132 72C130 86 125 94 120 96C115 94 110 86 108 72C106 56 110 44 120 44ZM106 32L104 10L116 26H124L136 10L134 32C134 41 128 49 120 55C112 49 106 41 106 32Z");
        private readonly Brush _bat = Solid(Back, 1), _bg = Solid(Back, 1);
        private readonly Brush[] _ink = new Brush[65];
        private readonly Speck[] _dust = new Speck[34];
        private readonly List<Wave> _waves = new List<Wave>();
        private readonly List<Signal> _sigs = new List<Signal>();

        private double _last, _draw, _phase, _flash, _hurt, _blink, _nextSig = 1.5, _spin, _spinV, _rush;
        private double _tx, _ty, _tvx, _tvy;
        private double _bx, _by, _bz = 1, _yaw, _roll, _wingAt, _beat, _nextFly = 9;
        private Flight _fly;
        private double _charge = double.NaN;
        private bool _hit;
        private double _ropeShow, _ropeK = 1, _ropeWait = 1.5;

        /// <summary>Насколько полна луна, 0…1.</summary>
        public double Goal = .22;
        public bool Busy;
        /// <summary>Кнопка, к которой от шара тянется нить.</summary>
        public Point? Thread;

        private sealed class Web { public int A, B; public double W, O; }
        private sealed class Speck { public double X, Y, Z, O; }
        private sealed class Wave { public double[] P; public double A, T0; }
        private sealed class Signal { public List<int> P; public double T0, Life, A; }
        private sealed class Flight { public string Kind; public double T0, Dur, Dir, R, Lift; }

        public Sky()
        {
            IsHitTestVisible = false;
            for (var i = 0; i < N; i++)
            {
                double y = 1 - 2 * (i + .5) / N, r = Math.Sqrt(1 - y * y), a = i * 2.399963;
                _pts[i] = new[] { Math.Cos(a) * r, y, Math.Sin(a) * r };
            }
            for (var i = 0; i < _hubs.Length; i++)
            {
                _hubs[i] = _pts[(i * 10 + i * 7 % 9) % N];
            }
            _near = _hubs.Select((a, i) => Enumerable.Range(0, _hubs.Length).Where(j => j != i)
                .OrderBy(j => Far(a, _hubs[j])).Take(5).ToArray()).ToArray();
            for (var i = 0; i < _near.Length; i++)
            {
                foreach (var j in _near[i].Take(3))
                {
                    if (i < j || !_near[j].Take(3).Contains(i))
                    {
                        _web.Add(new Web { A = i, B = j, W = Rnd(.18, .45), O = Rnd(0, 6.28) });
                    }
                }
            }
            for (var i = 0; i < _ink.Length; i++)
            {
                var l = i / (double)(_ink.Length - 1);
                var c = l < .5 ? Mix(Low, Mid, l * 2) : Mix(Mid, High, Math.Min(1, (l - .5) * 1.7));
                _ink[i] = Solid(c, 1);
            }
            for (var i = 0; i < _dust.Length; i++)
            {
                _dust[i] = new Speck { X = _r.NextDouble(), Y = _r.NextDouble(), Z = Rnd(.25, 1.6), O = Rnd(0, 6.28) };
            }
            _body.Freeze();
            Wing();
            Loaded += delegate { Fly("in"); CompositionTarget.Rendering += Frame; };
            Unloaded += delegate { CompositionTarget.Rendering -= Frame; };
        }

        public void Fly(string kind)
        {
            if (_calm || (_fly != null && _fly.Kind != "orbit"))
            {
                return;
            }
            var dur = kind == "in" ? 3.4 : kind == "swoop" ? 2.6 : kind == "scare" ? 1.1 : Rnd(5, 6.4);
            _fly = new Flight { Kind = kind, T0 = Now, Dur = dur, Dir = _r.Next(2) == 0 ? 1 : -1, R = Rnd(.82, .98), Lift = Rnd(-.45, .45) };
            if (kind == "scare")
            {
                _hurt = 1;
            }
        }

        public void Flash()
        {
            _flash = 1;
            Ripple(new double[] { 0, 0, 1 }, 1.3);
        }

        /// <summary>Нажали кнопку: по нити в шар уходит заряд.</summary>
        public void Charge()
        {
            if (!_calm)
            {
                _charge = Now;
                _hit = false;
            }
        }

        private double Now
        {
            get { return _calm ? 0 : _clock.Elapsed.TotalSeconds; }
        }

        private void Frame(object sender, EventArgs e)
        {
            // 40 кадров в секунду: глазу хватает, а установке процессор нужнее
            var t = _clock.Elapsed.TotalSeconds;
            if (t - _draw >= .024)
            {
                _draw = t;
                InvalidateVisual();
            }
        }

        // ---------- мелочи ----------

        private double Rnd(double a, double b) { return a + _r.NextDouble() * (b - a); }
        private static double Soft(double k) { return k * k * (3 - 2 * k); }
        private static double Clamp(double v, double a, double b) { return Math.Max(a, Math.Min(b, v)); }
        private static double Far(double[] a, double[] b) { return Math.Sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2])); }

        private static Color Mix(double[] a, double[] b, double k)
        {
            return Color.FromRgb((byte)(a[0] + (b[0] - a[0]) * k), (byte)(a[1] + (b[1] - a[1]) * k), (byte)(a[2] + (b[2] - a[2]) * k));
        }

        private static Color Fade(Color c, double a) { return Color.FromArgb((byte)(255 * Clamp(a, 0, 1)), c.R, c.G, c.B); }

        private static Brush Solid(Color c, double a)
        {
            var b = new SolidColorBrush(Fade(c, a));
            b.Freeze();
            return b;
        }

        private static Pen Stroke(Color c, double a, double width)
        {
            var p = new Pen(Solid(c, a), width) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round, LineJoin = PenLineJoin.Round };
            p.Freeze();
            return p;
        }

        private static void Spot(DrawingContext dc, Point at, double r, Color inner, double a, Color outer, double middle)
        {
            var b = new RadialGradientBrush();
            b.GradientStops.Add(new GradientStop(Fade(inner, a), 0));
            if (middle > 0)
            {
                b.GradientStops.Add(new GradientStop(Fade(outer, a * middle), .25));
            }
            b.GradientStops.Add(new GradientStop(Fade(outer, 0), 1));
            b.Freeze();
            dc.DrawEllipse(b, null, at, r, r);
        }

        private void Ripple(double[] p, double a)
        {
            if (_calm)
            {
                return;
            }
            while (_waves.Count > 2)
            {
                _waves.RemoveAt(0);
            }
            _waves.Add(new Wave { P = p, A = a, T0 = Now });
        }

        /// <summary>Контур крыла точками: в полёте оно гнётся от плеча к кончику.</summary>
        private void Wing()
        {
            var flat = Geometry.Parse("M110 52C96 40 84 26 70 20C52 18 26 26 6 40C18 44 26 52 30 64C38 58 46 60 50 70C58 62 66 64 72 76C84 66 96 66 106 74L120 60").GetFlattenedPathGeometry(.25, ToleranceType.Absolute);
            foreach (var f in flat.Figures)
            {
                _wing.Add(f.StartPoint);
                foreach (var s in f.Segments)
                {
                    var many = s as PolyLineSegment;
                    if (many != null)
                    {
                        _wing.AddRange(many.Points);
                    }
                    else if (s is LineSegment)
                    {
                        _wing.Add(((LineSegment)s).Point);
                    }
                }
            }
        }

        // ---------- движение ----------

        private void Pilot(double t, double dt)
        {
            double x = Math.Sin(t * .47) * .05 + Math.Sin(t * .83) * .025, y = Math.Sin(t * 1.05) * .035, z = 1 + Math.Sin(t * .39) * .1, power = Busy ? .5 : 0;
            if (_fly != null)
            {
                double k = Math.Max(0, (t - _fly.T0) / _fly.Dur), d = _fly.Dir, e, a;
                if (k >= 1)
                {
                    _fly = null;
                    _nextFly = t + Rnd(9, 17);
                }
                else if (_fly.Kind == "orbit")
                {
                    a = Soft(k) * Math.PI * 2;
                    e = Math.Sin(Math.PI * k);
                    x = x * (1 - e) + Math.Sin(a) * _fly.R * d;
                    y = y + Math.Sin(a) * _fly.Lift - e * .22;
                    z = Math.Cos(a) * (1 + e * .15);
                    power = .35 + e * .5;
                }
                else if (_fly.Kind == "in")
                {
                    a = 1 - Soft(k);
                    x += Math.Sin(a * 5) * a * 1.15 * d;
                    y -= a * .75;
                    z = 1 - a * 2.6;
                    power = .3 + a * .6;
                }
                else if (_fly.Kind == "swoop")
                {
                    e = Math.Pow(Math.Sin(Math.PI * k), 2);
                    x += Math.Sin(k * 6.28) * .16 * d;
                    y += e * .12;
                    z = 1 + e * 1.75;
                    power = .4 + e * .5;
                }
                else
                {
                    e = Math.Sin(Math.PI * k);
                    x += Math.Sin(k * 26) * .06 * (1 - k);
                    y -= e * .16;
                    z = 1 - e * .3;
                    power = 1 - k * .7;
                }
            }
            else if (t > _nextFly)
            {
                Fly("orbit");
            }
            double vx = Clamp((x - _bx) / Math.Max(dt, .008) * .55, -1.1, 1.1), f = 1 - Math.Exp(-dt * 7);
            _yaw += (vx * .8 + _tx * .55 - _yaw) * f;
            _roll += (vx * .42 + _tx * .1 - _roll) * f;
            _bx = x;
            _by = y;
            _bz = z;
            _beat += (power - _beat) * (1 - Math.Exp(-dt * 2.6));
            _wingAt += dt * (2.6 + _beat * 11);
        }

        protected override void OnRender(DrawingContext dc)
        {
            double w = ActualWidth, h = ActualHeight, t = Now, dt = _calm ? 0 : Clamp(t - _last, 0, .05), frames = dt * 60;
            _last = t;
            if (!_calm)
            {
                double gx = Math.Sin(t * .43) * .55 + Math.Sin(t * .19) * .25, gy = Math.Sin(t * .31 + 1) * .5;
                _tvx += ((gx - _tx) * 26 - _tvx * 7.5) * dt;
                _tx += _tvx * dt;
                _tvy += ((gy - _ty) * 26 - _tvy * 7.5) * dt;
                _ty += _tvy * dt;
                _rush += ((Busy ? 1 : 0) - _rush) * (1 - Math.Exp(-dt * 2.4));
                if (!_hit && t - _charge > ChargeTime * .9)
                {
                    _hit = true;
                    Ripple(new[] { 0, .95, .31 }, 1.5);
                    _flash = Math.Max(_flash, .4);
                    _spinV += 2.4;
                    _beat = Math.Max(_beat, .9);
                }
                _spin += _rush * 1.7 * dt + _spinV * dt;
                _spinV *= Math.Exp(-dt * 1.5);
                Pilot(t, dt);
                _waves.RemoveAll(q => t - q.T0 >= 2);
            }
            // в приложении это доли за кадр при 60 кадрах; здесь кадров меньше
            _phase += (Goal - _phase) * (_calm ? 1 : 1 - Math.Pow(.94, frames));
            _flash *= Math.Pow(.95, frames);
            _hurt *= Math.Pow(.93, frames);

            double R = Math.Max(20, Math.Min(w * .39, Tall * .4)), X = w / 2 - _tx * 5, Y = Top + Tall * .53 - _ty * 4, full = _phase, pulse = Busy && !_calm ? .5 + .5 * Math.Sin(t * 3.4) : 0;
            dc.DrawRectangle(_bg, null, new Rect(0, 0, w, h));
            var halo = new RadialGradientBrush { MappingMode = BrushMappingMode.Absolute, Center = new Point(X, Y), GradientOrigin = new Point(X - _tx * 22, Y - _ty * 18), RadiusX = R * 1.9, RadiusY = R * 1.9 };
            var glow = Clamp(.1 + full * .34 + _flash * .3 + pulse * .1, 0, 1);
            halo.GradientStops.Add(new GradientStop(Fade(Glow, glow), .6 / 1.9));
            halo.GradientStops.Add(new GradientStop(Fade(Glow, 0), 1));
            halo.Freeze();
            dc.DrawRectangle(halo, null, new Rect(0, 0, w, h));

            if (!_calm)
            {
                foreach (var q in _dust)
                {
                    var y = (q.Y + 1 - t * .006 * q.Z % 1) % 1;
                    var a = (.1 + .16 * Math.Pow(Math.Sin(t * .5 + q.O), 2)) * (.4 + full * .6);
                    dc.DrawEllipse(Solid(Dust, a), null, new Point(q.X * w + _tx * q.Z * 22, y * h + _ty * q.Z * 18), .5 + q.Z * .6, .5 + q.Z * .6);
                }
            }

            double ang = Math.PI * (1 - full), lx = Math.Sin(ang), lz = Math.Cos(ang), rot = t * .12 + _spin + _tx * .75;
            double cr = Math.Cos(rot), sr = Math.Sin(rot), cp = Math.Cos(_ty * .5), sp = Math.Sin(_ty * .5);
            Func<double[], double[]> turn = p =>
            {
                double x = p[0] * cr + p[2] * sr, z = p[2] * cr - p[0] * sr;
                return new[] { x, p[1] * cp + z * sp, z * cp - p[1] * sp };
            };
            if (_bz < 0)
            {
                Bat(dc, X, Y, R);
            }
            var band = 1.35 - 2.7 * (t * .62 % 1);
            foreach (var p in _pts)
            {
                var c = turn(p);
                double x = c[0], y = c[1], z = c[2], up = 0;
                if (z < .02)
                {
                    continue;
                }
                foreach (var q in _waves)
                {
                    double k = Math.Max(0, t - q.T0), d = Far(c, q.P) - k * 1.25;
                    up += Math.Exp(-d * d * 42) * q.A * (1 - k / 2);
                }
                if (_rush > .02)
                {
                    up += Math.Exp(-(y - band) * (y - band) * 26) * _rush * 1.15;
                }
                var l = Math.Max(0, x * lx * .96 - y * .2 * lx + z * lz);
                l = Clamp(Math.Pow(l, .75) * (1 - _hurt * .8) + _flash * .4 + up * .5 + pulse * .08, 0, 1);
                double big = 1 + _flash * .08 + up * .05, r = (.75 + l * 1.6) * (.45 + z * .55) * R / 140;
                dc.DrawEllipse(_ink[(int)Math.Round(l * (_ink.Length - 1))], null, new Point(X + x * R * big, Y + y * R * big), r, r);
            }

            var H = new double[_hubs.Length][];
            for (var i = 0; i < H.Length; i++)
            {
                var q = turn(_hubs[i]);
                H[i] = new[] { X + q[0] * R, Y + q[1] * R, q[2] };
            }
            foreach (var q in _web)
            {
                double z = Math.Min(H[q.A][2], H[q.B][2]), br = _calm ? .5 : Math.Max(0, Math.Sin(t * q.W + q.O));
                if (z >= .03 && br >= .02)
                {
                    dc.DrawLine(Stroke(Line, br * (.2 + full * .16) * Math.Min(1, z * 2) * (1 - _hurt * .7), .8), At(H[q.A]), At(H[q.B]));
                }
            }
            if (!_calm)
            {
                Signals(dc, t, H, R);
            }
            if (_bz >= 0)
            {
                Bat(dc, X, Y, R);
            }
            if (Thread.HasValue)
            {
                Tie(dc, Thread.Value, X, Y, R, t, dt);
            }
            else
            {
                _ropeShow = 0;
            }
        }

        private static Point At(double[] p) { return new Point(p[0], p[1]); }

        private void Signals(DrawingContext dc, double t, double[][] H, double R)
        {
            _sigs.RemoveAll(q => t - q.T0 >= q.Life);
            if (t > _nextSig)
            {
                if (_sigs.Count < 3)
                {
                    Spawn(t, H, R);
                }
                _nextSig = t + Rnd(.9, 3.6);
            }
            foreach (var q in _sigs)
            {
                double k = Clamp((t - q.T0) / q.Life, 0, 1), env = Math.Pow(Math.Sin(Math.PI * k), 1.5) * q.A * (1 - _hurt * .8), pos = Soft(k) * (q.P.Count - 1), hx = 0, hy = 0, hz = 0;
                if (!(env > 0))
                {
                    continue;
                }
                for (var i = 0; i < q.P.Count - 1 && i <= pos; i++)
                {
                    double[] a = H[q.P[i]], b = H[q.P[i + 1]];
                    var e = Math.Min(1, pos - i);
                    hx = a[0] + (b[0] - a[0]) * e;
                    hy = a[1] + (b[1] - a[1]) * e;
                    hz = a[2] + (b[2] - a[2]) * e;
                    dc.DrawLine(Stroke(Sig, env * .55 * Clamp(hz * 2.5, 0, 1), 1), At(a), new Point(hx, hy));
                }
                Spot(dc, new Point(hx, hy), R * .075, Sig, env * Clamp(hz * 2.5, 0, 1), Line, .45);
            }
        }

        private void Spawn(double t, double[][] H, double R)
        {
            var free = new List<int>();
            for (var i = 0; i < H.Length; i++)
            {
                if (H[i][2] > .35 && _sigs.All(q => (At(H[i]) - At(H[q.P[0]])).Length > R * .7))
                {
                    free.Add(i);
                }
            }
            if (free.Count == 0)
            {
                return;
            }
            var p = new List<int> { free[_r.Next(free.Count)] };
            var hops = _r.NextDouble() < .55 ? 1 : 2;
            while (p.Count <= hops)
            {
                var next = _near[p[p.Count - 1]].Where(j => !p.Contains(j)).ToArray();
                p.Add(next[_r.Next(next.Length)]);
            }
            _sigs.Add(new Signal { P = p, T0 = t, Life = Rnd(3.2, 4.2) + hops * Rnd(1, 1.8), A = Rnd(.35, .75) });
        }

        private void Bat(DrawingContext dc, double X, double Y, double R)
        {
            double sc = 1 / (1 - (_bz - 1) * .32), s = R / 158 * sc, amp = _calm ? 0 : .13 + _beat * .62, away = Clamp(Math.Abs(_bx) * 1.3 + (1 - _bz) * .5, 0, 1);
            double cy = Math.Cos(_yaw), sy = Math.Sin(_yaw);
            var edge = away > .04 ? Stroke(Color.FromRgb(236, 78, 98), away * .6, 1.3 / sc) : null;
            var m = Matrix.Identity;
            m.Scale(s, s);
            m.Rotate(_roll * 180 / Math.PI);
            m.Translate(X + _bx * R + _tx * 13 * sc, Y + _by * R + _ty * 10 * sc - Math.Sin(_wingAt - .5) * amp * 9 * s);
            dc.PushTransform(new MatrixTransform(m));
            foreach (var side in new[] { -1, 1 })
            {
                var g = new StreamGeometry();
                using (var c = g.Open())
                {
                    for (var i = 0; i < _wing.Count; i++)
                    {
                        double r = 120 - _wing[i].X, u = r / 114, a = Math.Sin(_wingAt - u * 1.15) * amp * (.4 + .6 * u) + side * _tx * .05;
                        double x = r * Math.Cos(a) * side, y = _wing[i].Y - 56 - r * Math.Sin(a) * .8, q = 1 / (1 - x * sy * .0024);
                        var p = new Point(x * cy * q, y * q);
                        if (i == 0)
                        {
                            c.BeginFigure(p, true, true);
                        }
                        else
                        {
                            c.LineTo(p, true, true);
                        }
                    }
                }
                g.Freeze();
                dc.DrawGeometry(_bat, edge, g);
            }
            dc.PushTransform(new ScaleTransform(.72 + .28 * cy, 1));
            dc.PushTransform(new TranslateTransform(-120, -56));
            dc.DrawGeometry(null, edge, _body);
            dc.DrawGeometry(_bat, null, _body);
            dc.Pop();
            dc.Pop();
            if (!_calm && _r.NextDouble() < .006)
            {
                _blink = 1;
            }
            _blink *= .78;
            var face = Clamp((_bz + .1) * 3, 0, 1);
            if (face > 0)
            {
                var ink = _hurt > .15 ? Color.FromRgb(255, 90, 112) : Color.FromRgb(245, 197, 66);
                foreach (var ex in new[] { -6, 6 })
                {
                    var at = new Point(ex * (.8 + .2 * cy) + sy * 3.4, -22 + _ty * 1.6);
                    Spot(dc, at, 10, ink, .5 * face * (1 - _blink * .8), ink, .6);
                    dc.DrawEllipse(Solid(ink, face), null, at, 2.9, 2.9 * (1 - _blink * .95));
                }
            }
            dc.Pop();
        }

        /// <summary>Нить от шара к кнопке: мягкая дуга, по ней изредка проходит свет; по нажатию - заряд.</summary>
        private void Tie(DrawingContext dc, Point n, double X, double Y, double R, double t, double dt)
        {
            double side = Clamp((n.X - X) / R, -1, 1), a = Math.PI / 2 - side * .42, x0 = X + Math.Cos(a) * R * 1.01, y0 = Y + Math.Sin(a) * R * 1.01, m = (n.Y - y0) * .5;
            Point p0 = new Point(x0, y0), p1 = new Point(x0, y0 + m), p2 = new Point(n.X, n.Y - m);
            Func<double, Point> at = k =>
            {
                var v = 1 - k;
                return new Point(v * v * v * p0.X + 3 * v * v * k * p1.X + 3 * v * k * k * p2.X + k * k * k * n.X, v * v * v * p0.Y + 3 * v * v * k * p1.Y + 3 * v * k * k * p2.Y + k * k * k * n.Y);
            };
            _ropeShow += (1 - _ropeShow) * Math.Min(1, dt * 3 + (_calm ? 1 : 0));
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                c.BeginFigure(p0, false, false);
                c.BezierTo(p1, p2, n, true, true);
            }
            g.Freeze();
            dc.DrawGeometry(null, Stroke(Rope, .9 * _ropeShow, 1), g);
            if (_calm)
            {
                return;
            }
            var ck = (t - _charge) / ChargeTime;
            if (ck >= 0 && ck <= 1)
            {
                double pos = 1 - Soft(ck), env = Math.Min(1, Math.Sin(Math.PI * ck) * 2.4);
                for (var j = 0; j < 20; j++)
                {
                    var kk = pos + j * .024;
                    if (kk >= 0 && kk <= 1)
                    {
                        var r = .7 + 2.4 * (1 - j / 20.0);
                        dc.DrawEllipse(Solid(Sig, env * (1 - j / 20.0)), null, at(kk), r, r);
                    }
                }
                Spot(dc, at(pos), 17, Sig, env * .75, Glow, 0);
            }
            if (_ropeK >= 1 && t > _ropeWait)
            {
                _ropeK = 0;
            }
            if (_ropeK < 1)
            {
                _ropeK += dt / 3.4;
                if (_ropeK >= 1)
                {
                    _ropeWait = t + Rnd(3, 8);
                }
                for (var j = 0; j < 9; j++)
                {
                    var k = _ropeK - j * .014;
                    if (k >= 0 && k <= 1)
                    {
                        dc.DrawEllipse(Solid(Sig, Math.Sin(Math.PI * k) * .8 * (1 - j / 9.0)), null, at(Soft(k)), 1.3, 1.3);
                    }
                }
            }
        }
    }
}
