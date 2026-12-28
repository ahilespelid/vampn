# VPN не живёт без открытой программы: на установленном пакете, с настоящим ядром и туннелем. Только на тестовой Windows.
$ErrorActionPreference = 'Stop'
$config = @{
    log = @{ level = 'warn' }
    dns = @{ servers = @(@{ type = 'udp'; tag = 'net'; server = '1.1.1.1' }) }
    inbounds = @(@{ type = 'tun'; tag = 'tun-in'; interface_name = 'vampn'; address = @('172.19.0.1/30'); auto_route = $true; stack = 'gvisor' })
    outbounds = @(@{ type = 'direct'; tag = 'direct' })
    route = @{ auto_detect_interface = $true; default_domain_resolver = 'net'; rules = @(@{ action = 'sniff' }, @{ protocol = 'dns'; action = 'hijack-dns' }) }
}

function Open-Pipe($Message) {
    $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'vampn', [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous)
    $pipe.Connect(15000)
    $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $Message -Depth 12 -Compress) + "`n")
    $pipe.Write($bytes, 0, $bytes.Length)
    $pipe
}
function Read-Reply($Pipe) {
    [IO.StreamReader]::new($Pipe, [Text.Encoding]::UTF8, $false, 1024, $true).ReadLineAsync().WaitAsync([TimeSpan]::FromSeconds(60)).GetAwaiter().GetResult() | ConvertFrom-Json
}
function Invoke-Pipe($Message) { $p = Open-Pipe $Message; try { Read-Reply $p } finally { $p.Dispose() } }
function Open-Window([bool]$Fresh = $true) {
    $p = Open-Pipe @{ op = 'attend'; fresh = $Fresh }
    if (-not (Read-Reply $p).ok) { throw 'служба не приняла программу' }
    $p
}
function Get-Core { @(Get-Process amnezia-box -ErrorAction SilentlyContinue) }
function Get-Tunnel { @(Get-NetAdapter -Name vampn -ErrorAction SilentlyContinue | Where-Object Status -eq 'Up') }
function Get-State { (Invoke-Pipe @{ op = 'status' }).status.state }
function Start-Vpn {
    $reply = Invoke-Pipe @{ op = 'start'; config = $config; groups = @() }
    if (-not $reply.ok) { throw "VPN не включился: $($reply.error)" }
}
function Wait-Off([string]$What, [int]$Limit = 20) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while ($watch.Elapsed.TotalSeconds -lt $Limit) {
        $state = try { Get-State } catch { '' }  # служба перезапускается
        if ($state -eq 'stopped' -and -not (Get-Core) -and -not (Get-Tunnel)) {
            $seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
            Invoke-WebRequest https://www.microsoft.com -TimeoutSec 20 -MaximumRetryCount 2 -RetryIntervalSec 2 | Out-Null
            Write-Host "${What}: VPN выключен за $seconds с, интернет на месте"
            return
        }
        Start-Sleep -Milliseconds 300
    }
    Get-Content "$env:ProgramData\vampn\core.log" -Tail 40 -ErrorAction SilentlyContinue | Write-Host
    throw "${What}: VPN остался без программы"
}

if ((Get-State) -ne 'stopped' -or (Get-Core)) { throw 'после установки VPN должен быть выключен' }

$window = Open-Window; Start-Vpn
if ((Get-State) -ne 'running' -or -not (Get-Core) -or -not (Get-Tunnel)) { throw 'VPN не заработал' }
$window.Dispose(); Wait-Off 'программу закрыли'

foreach ($pause in 50, 300, 1000) {
    $window = Open-Window
    $pending = Open-Pipe @{ op = 'start'; config = $config; groups = @() }
    Start-Sleep -Milliseconds $pause
    $window.Dispose(); Start-Sleep 3
    Wait-Off "программу закрыли через $pause мс после включения"
    $pending.Dispose()
}

$window = Open-Window; Start-Vpn
Stop-Process -Id (Get-CimInstance Win32_Service -Filter "Name='vampn'").ProcessId -Force
Start-Sleep 2
if (Get-Core) { throw 'служба упала, а VPN продолжает работать' }
$window.Dispose(); Wait-Off 'служба упала' 40

$window = Open-Window; Start-Vpn; $window.Dispose()
$window = Open-Window $false; Start-Sleep 8
if ((Get-State) -ne 'running') { throw 'связь оборвалась на миг, а VPN выключился' }
$window.Dispose(); Wait-Off 'программу закрыли после обрыва связи'
