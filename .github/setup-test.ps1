param([string]$Setup, [string]$Shots)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
$A = [Windows.Automation.AutomationElement]
$app = "$env:ProgramFiles\vampn"
$script:bad = 0
New-Item -ItemType Directory -Force $Shots | Out-Null

function Check($what, $ok) { if ($ok) { Write-Host "OK    $what" } else { Write-Host "FAIL  $what"; $script:bad++ } }
function Shot($name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $i = [Drawing.Bitmap]::new($b.Width, $b.Height); $g = [Drawing.Graphics]::FromImage($i)
  $g.CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save("$Shots\$name.png"); $g.Dispose(); $i.Dispose()
}
function Window($title, $sec = 60) {
  $c = [Windows.Automation.PropertyCondition]::new($A::NameProperty, $title)
  for ($t = 0; $t -lt $sec * 4; $t++) { $w = $A::RootElement.FindFirst('Children', $c); if ($w) { return $w }; Start-Sleep -Milliseconds 250 }
  throw "no window: $title"
}
$seenOnly = [Windows.Automation.PropertyCondition]::new($A::IsOffscreenProperty, $false)
function Item($w, $name) { $w.FindFirst('Descendants', [Windows.Automation.AndCondition]::new([Windows.Automation.PropertyCondition]::new($A::NameProperty, $name), $seenOnly)) }
function Wait-Item($w, $name, $sec) { for ($t = 0; $t -lt $sec * 4; $t++) { try { $e = Item $w $name; if ($e) { return $e } } catch { }; Start-Sleep -Milliseconds 250 }; $null }
function Press($w, $name) { $e = Wait-Item $w $name 10; if (-not $e) { Shot "missing"; throw "no button: $name" }; $e.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
function Percents($w, $until, $sec) {
  $seen = [Collections.Generic.List[int]]::new(); $end = (Get-Date).AddSeconds($sec); $half = $false
  $all = [Windows.Automation.AndCondition]::new([Windows.Automation.PropertyCondition]::new($A::ControlTypeProperty, [Windows.Automation.ControlType]::Text), $seenOnly)
  while ((Get-Date) -lt $end) {
    try {
      $names = @($w.FindAll('Descendants', $all) | ForEach-Object { $_.Current.Name })
      if ($names -contains $until) { break }
      foreach ($n in $names) { if ($n -match '^(\d+)%$' -and ($seen.Count -eq 0 -or $seen[-1] -ne [int]$Matches[1])) { $seen.Add([int]$Matches[1]) } }
      if (-not $half -and $seen.Count -and $seen[-1] -gt 15) { $half = $true; Shot "$($script:stage)-work" }
    } catch { }
    Start-Sleep -Milliseconds 120
  }
  , $seen
}
function Service { (Get-Service vampn -ErrorAction Ignore).Status }
function Tasks { (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{9B2E3C4D-7A1F-4E52-9D3B-5C7A8E1F0B21}_is1')."Inno Setup: Selected Tasks" }
function Logs { Get-Content "$env:TEMP\vampn-setup.log" -Tail 25 -ErrorAction Ignore }

try {
  Write-Host '--- first install'
  $script:stage = 'first'
  $p = Start-Process $Setup -PassThru; $w = Window 'Установка vampn'; Start-Sleep 4; Shot 'first-start'
  Check 'install button, not update' ((Item $w 'Установить') -and -not (Item $w 'Обновить'))
  Press $w 'Настроить'; Start-Sleep 1; Shot 'first-tune'
  (Wait-Item $w 'Значок на рабочем столе' 5).GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
  Press $w 'Готово'; Start-Sleep 1; Press $w 'Установить'
  Start-Sleep 2
  $w.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close(); Start-Sleep -Milliseconds 500
  Check 'cannot be closed while installing' (-not $p.HasExited -and (Get-Process vampn-setup-ui -ErrorAction Ignore))
  $s = Percents $w 'Готово' 180
  Write-Host "percents: $($s -join ' ')"
  Check 'progress moves for real' (@($s | Where-Object { $_ -gt 5 -and $_ -lt 90 }).Count -ge 5)
  $open = Wait-Item $w 'Открыть vampn' 5; Start-Sleep 3; Shot 'first-done'
  Check 'done' ([bool]$open)
  Check 'files' (Test-Path "$app\vampn.exe")
  Check "service running: $(Service)" ((Service) -eq 'Running')
  Check "tasks: $(Tasks)" ((Tasks) -eq 'autostart,desktopicon')
  Check 'desktop icon' ((Test-Path "$env:PUBLIC\Desktop\vampn.lnk"))
  Check 'starts with Windows' ([bool](Get-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Run -Name vampn -ErrorAction Ignore))
  $before = @(Get-Process vampn -ErrorAction Ignore).Count
  Press $w 'Открыть vampn'; $null = $p.WaitForExit(20000); Start-Sleep 8; Shot 'first-opened'
  Check 'installer finished' $p.HasExited
  Check "vampn opened ($before -> $(@(Get-Process vampn -ErrorAction Ignore).Count))" (@(Get-Process vampn -ErrorAction Ignore).Count -gt $before)

  Write-Host '--- update over open vampn'
  $script:stage = 'update'
  $p = Start-Process $Setup -PassThru; $w = Window 'Установка vampn'; Start-Sleep 3; Shot 'update-start'
  Check 'update button, no settings' ((Item $w 'Обновить') -and -not (Item $w 'Настроить') -and -not (Item $w 'Установить'))
  Press $w 'Обновить'; $s = Percents $w 'Обновлено' 180; Write-Host "percents: $($s -join ' ')"
  Check 'updated' ([bool](Wait-Item $w 'Обновлено' 5)); Start-Sleep 2; Shot 'update-done'
  Check "tasks kept: $(Tasks)" ((Tasks) -eq 'autostart,desktopicon')
  Check "service running: $(Service)" ((Service) -eq 'Running')
  Press $w 'Закрыть'; $null = $p.WaitForExit(15000)
  Check 'closed without wizard' ($p.HasExited -and -not (Get-Process vampn-setup-ui -ErrorAction Ignore))

  Write-Host '--- silent, as the service does it'
  $q = Start-Process $Setup -PassThru -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /FORCECLOSEAPPLICATIONS'
  $ui = $false; $end = (Get-Date).AddSeconds(150)
  while (-not $q.HasExited -and (Get-Date) -lt $end) { if (Get-Process vampn-setup-ui -ErrorAction Ignore) { $ui = $true }; Start-Sleep -Milliseconds 100 }
  Check "silent exit code $($q.ExitCode), no window" ($q.HasExited -and $q.ExitCode -eq 0 -and -not $ui)
  Check "tasks kept: $(Tasks), service $(Service)" ((Tasks) -eq 'autostart,desktopicon' -and (Service) -eq 'Running')

  Write-Host '--- failure and retry'
  $script:stage = 'fail'
  Remove-Item "$app\core\SOURCE.txt"; New-Item -ItemType Directory "$app\core\SOURCE.txt" | Out-Null; Set-Content "$app\core\SOURCE.txt\x" 'x'
  $p = Start-Process $Setup -PassThru; $w = Window 'Установка vampn'; Start-Sleep 2; Press $w 'Обновить'
  $e = Wait-Item $w 'Не установилось' 180; Start-Sleep 2; Shot 'fail'
  Check 'failure is shown' ([bool]$e)
  if (-not $e) { Logs }
  Remove-Item -Recurse "$app\core\SOURCE.txt"
  Press $w 'Повторить'; $s = Percents $w 'Обновлено' 180
  Check 'retry works' ([bool](Wait-Item $w 'Обновлено' 5))
  Check "service running: $(Service)" ((Service) -eq 'Running')
  Press $w 'Закрыть'; $null = $p.WaitForExit(15000)

  Write-Host '--- closed at once, classic wizard'
  $p = Start-Process $Setup -PassThru; $w = Window 'Установка vampn'; Start-Sleep 1; Press $w 'Закрыть'
  Check 'closed at once' ($p.WaitForExit(15000))
  $p = Start-Process $Setup -PassThru -ArgumentList '/CLASSIC=1'; Start-Sleep 6; Shot 'classic'
  Check 'classic wizard instead of the window' (-not $p.HasExited -and -not (Get-Process vampn-setup-ui -ErrorAction Ignore))
  Get-Process vampn-setup-0* -ErrorAction Ignore | Stop-Process -Force

  Write-Host '--- first install again: both switches off, another folder'
  Start-Process "$app\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
  for ($t = 0; $t -lt 60 -and ((Test-Path "$app\vampn.exe") -or (Get-Service vampn -ErrorAction Ignore)); $t++) { Start-Sleep -Milliseconds 500 }
  Check 'removed with its service' (-not (Test-Path "$app\vampn.exe") -and -not (Get-Service vampn -ErrorAction Ignore))
  $other = 'C:\My Programs\vampn'
  $q = Start-Process $Setup -PassThru -Wait -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /FORCECLOSEAPPLICATIONS /UIWND=0 /TASKS=`"`" /DIR=`"$other`""
  Check "another folder, exit $($q.ExitCode)" (Test-Path "$other\vampn.exe")
  Check "no tasks: '$(Tasks)'" (-not (Tasks))
  $p = Start-Process $Setup -PassThru; $w = Window 'Установка vampn'; Press $w 'Обновить'; $null = Percents $w 'Обновлено' 180
  Check 'update stays in its folder' ([bool](Wait-Item $w 'Обновлено' 5) -and (Test-Path "$other\vampn.exe") -and -not (Test-Path "$app\vampn.exe") -and -not (Tasks))
  Press $w 'Закрыть'; $null = $p.WaitForExit(15000)
} catch {
  Write-Host "FAIL  $_$($_.ScriptStackTrace)"; $script:bad++; Shot 'crash'; Logs
}
Write-Host "failed checks: $script:bad"
exit $script:bad
