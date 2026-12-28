param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][version]$Version
)
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:ProgramData 'vampn'
if ((Test-Path $data) -or (Test-Path "$env:ProgramFiles\vampn") -or (Get-Service vampn -ErrorAction SilentlyContinue)) {
    throw 'Для проверки первой установки нужна Windows без предыдущей установки Vampn.'
}

function Install-AndCheck {
    $process = Start-Process -FilePath $Package -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Установщик вернул код $($process.ExitCode)" }

    $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'vampn', [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous)
    try {
        $pipe.Connect(15000)
        $message = [Text.Encoding]::UTF8.GetBytes('{"op":"status"}' + "`n")
        $pipe.Write($message, 0, $message.Length)
        $reader = [IO.StreamReader]::new($pipe)
        $line = $reader.ReadLineAsync().WaitAsync([TimeSpan]::FromSeconds(5)).GetAwaiter().GetResult()
        $reply = $line | ConvertFrom-Json
        if ($reply.ok -ne $true -or $reply.status.state -ne 'stopped' -or $reply.status.service_version -ne $Version.ToString(3)) {
            throw 'Установленная служба не подтвердила ожидаемую версию и состояние.'
        }
    } finally {
        $pipe.Dispose()
    }
    if (-not (Test-Path $data -PathType Container)) { throw 'Служба не создала каталог данных.' }
}

Install-AndCheck
New-Item -ItemType File -Path "$data\boot.json", "$data\keep-on-update" | Out-Null
Install-AndCheck
if ((Test-Path "$data\boot.json") -or -not (Test-Path "$data\keep-on-update")) {
    throw 'При повторной установке нарушена обработка существующих файлов службы.'
}

& (Join-Path $PSScriptRoot 'vpn-needs-window.ps1')
& (Join-Path $PSScriptRoot 'window-from-taskbar.ps1')
