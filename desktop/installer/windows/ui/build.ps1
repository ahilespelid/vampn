# Builds the installer window with the C# compiler that ships with Windows. Output: desktop\out\setup-ui\vampn-setup-ui.exe
# (ASCII only: Windows PowerShell 5.1 reads this file without BOM.)
param([string]$Out = (Join-Path $PSScriptRoot '..\..\..\out\setup-ui'))
$ErrorActionPreference = 'Stop'
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$assets = Join-Path $PSScriptRoot '..\..\..\src\Vampn.App\Assets'
New-Item -ItemType Directory -Force $Out | Out-Null
$exe = Join-Path (Resolve-Path $Out).Path 'vampn-setup-ui.exe'
$opts = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/warnaserror+', "/out:$exe",
    "/win32icon:$assets\vampn.ico", "/win32manifest:$PSScriptRoot\app.manifest",
    "/lib:$fw,$fw\WPF",
    '/r:PresentationCore.dll', '/r:PresentationFramework.dll', '/r:WindowsBase.dll', '/r:System.Xaml.dll', '/r:System.Windows.Forms.dll'
)
foreach ($f in 'IBMPlexSans-Regular.ttf', 'IBMPlexSans-SemiBold.ttf', 'CormorantGaramond-SemiBold.ttf') { $opts += "/resource:$assets\Fonts\$f,$f" }
& (Join-Path $fw 'csc.exe') $opts "$PSScriptRoot\SetupWindow.cs" "$PSScriptRoot\Sky.cs"
if ($LASTEXITCODE -ne 0) { throw "csc: $LASTEXITCODE" }
Write-Output "$exe $((Get-Item $exe).Length)"
