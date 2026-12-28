# Окно сворачивают и открывают из панели задач: программа не падает, окно разворачивается, клавиатура снова у браузера.
# Windows делает такое окно активным ещё свёрнутым, и 0.2.13 на этом закрывалась. Только на тестовой Windows: проверка забирает фокус.
param([string]$App = "$env:ProgramFiles\vampn\vampn.exe", [int]$Rounds = 8)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class TaskbarWindow {
    delegate bool Visit(IntPtr window, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] struct Gui { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public int l, t, r, b; }
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window, Visit visit, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui info);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr window, bool alt);
    static string Class(IntPtr window) { var s = new StringBuilder(200); GetClassName(window, s, 200); return s.ToString(); }
    public static IntPtr Main(uint process) {
        var found = IntPtr.Zero;
        EnumWindows((w, d) => { uint p; GetWindowThreadProcessId(w, out p); if (p == process && IsWindowVisible(w) && Page(w) != IntPtr.Zero) found = w; return true; }, IntPtr.Zero);
        return found;
    }
    public static IntPtr Page(IntPtr window) {
        var found = IntPtr.Zero;
        EnumChildWindows(window, (w, d) => { if (Class(w) == "Chrome_RenderWidgetHostHWND") found = w; return true; }, IntPtr.Zero);
        return found;
    }
    public static string Focus() { var g = new Gui(); g.size = Marshal.SizeOf(typeof(Gui)); GetGUIThreadInfo(0, ref g); return Class(g.focus); }
}
'@

$program = Start-Process $App -PassThru
try {
    $limit = (Get-Date).AddSeconds(40)
    do { Start-Sleep 1; $window = [TaskbarWindow]::Main($program.Id) } while ($window -eq [IntPtr]::Zero -and (Get-Date) -lt $limit -and -not $program.HasExited)
    if ($window -eq [IntPtr]::Zero) { throw 'окно с новыми экранами не открылось' }
    Start-Sleep 3
    $lost = 0; $front = 0
    foreach ($round in 1..$Rounds) {
        # нажатие в окне: клавиатура у браузера
        $page = [TaskbarWindow]::Page($window); $point = [IntPtr]((400 -shl 16) -bor 250)
        [void][TaskbarWindow]::PostMessage($page, 0x201, [IntPtr]1, $point); [void][TaskbarWindow]::PostMessage($page, 0x202, [IntPtr]::Zero, $point)
        Start-Sleep -Milliseconds 700
        [void][TaskbarWindow]::ShowWindowAsync($window, 6); Start-Sleep 1
        if (-not [TaskbarWindow]::IsIconic($window)) { throw 'окно не свернулось' }
        [void][TaskbarWindow]::PostMessage($window, 6, [IntPtr]0x10001, [IntPtr]::Zero); Start-Sleep -Milliseconds 300   # WM_ACTIVATE свёрнутому окну
        [TaskbarWindow]::SwitchToThisWindow($window, $true); Start-Sleep -Milliseconds 1500
        if ($program.HasExited) { throw "круг ${round}: программа упала, код $($program.ExitCode)" }
        if ([TaskbarWindow]::IsIconic($window)) { throw "круг ${round}: окно не развернулось" }
        $focus = [TaskbarWindow]::Focus()
        if ([TaskbarWindow]::GetForegroundWindow() -eq $window) { $front++; if ($focus -notlike 'Chrome_*') { $lost++ } }
        Write-Host "круг ${round}: окно развернулось, клавиатура у $focus"
    }
    if ($lost) { throw "клавиатура не вернулась в окно: $lost из $front" }
    Write-Host "окно из панели задач: $Rounds из $Rounds, клавиатура проверена $front раз"
} finally {
    if (-not $program.HasExited) { taskkill /PID $program.Id /T /F | Out-Null }
}
