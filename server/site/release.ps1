param(
  [Parameter(Mandatory)][string]$File,
  [Parameter(Mandatory)][string]$Notes,
  [switch]$ToEveryone,
  [string]$OnlyFor,
  [string]$IdentityFile = (Join-Path $HOME '.ssh/grigo_vedlite_ed25519')
)
# Обновление у ВСЕХ, у кого стоит vampn. Только с прямого «да» владельца.
#   server\site\release.ps1 desktop\out\vampn-setup-0.2.3.exe 'Что нового'                посмотреть, ничего не меняет
#   server\site\release.ps1 desktop\out\vampn-setup-0.2.3.exe 'Что нового' -ToEveryone    выпустить
#   ... 'Что нового' -OnlyFor 192.168.31.1    пробный выпуск на сутки: увидит только этот адрес (каким его видит сервер vampn)
# Сначала файл выкладывает publish.ps1. Здесь он только отмечается выпущенным в download/release.json: сервер vampn
# перечитывает его раз в 10 минут, открытые приложения спрашивают сервер раз в 15 минут и показывают кнопку «Обновить».
# Номер выпуска - ровно три числа (0.2.3): по трём числам программа на компьютере понимает, что версия новее.
$ErrorActionPreference = 'Stop'
if ($ToEveryone -and $OnlyFor) { throw 'или -ToEveryone, или -OnlyFor' }
$list = if ($OnlyFor) { 'release-test.json' } else { 'release.json' }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$name = [IO.Path]::GetFileName($File)
switch -Regex ($name) {
  '^vampn-setup-([0-9]+\.[0-9]+\.[0-9]+)\.exe\z' { $os = 'windows'; $version = $Matches[1] }
  '^vampn-([0-9]+\.[0-9]+\.[0-9]+)\.pkg\z' { $os = 'macos'; $version = $Matches[1] }
  '^vampn-([0-9]+\.[0-9]+\.[0-9]+)\.apk\z' { $os = 'android'; $version = $Matches[1] }
  default { throw "для выпуска нужен номер из трёх чисел, например vampn-setup-0.2.3.exe, а это: $name" }
}
if ($os -eq 'android') {
  $python = if ($env:OS -eq 'Windows_NT') { 'python' } else { 'python3' }
  $verified = & $python -I -B (Join-Path $PSScriptRoot 'verify_android.py') (Resolve-Path -LiteralPath $File).Path $version
  if ($LASTEXITCODE -ne 0 -or $verified -notmatch '^[0-9a-f]{64}$') { throw 'Android release verification failed' }
}
$to = 'griga_cligan@195.170.195.92'; $dir = '/var/www/vampn-site/site/download'
$o = @('-i', $IdentityFile, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
function Invoke-Site([string]$Command) {
  $r = ssh @o -p 777 $to $Command
  if ($LASTEXITCODE -ne 0) { throw "сервер сайта: команда не прошла ($LASTEXITCODE)" }
  $r
}

$sum = (Get-FileHash $File).Hash.ToLowerInvariant()
if ($os -eq 'android' -and $sum -ne $verified) { throw 'Android file changed' }
if ((Invoke-Site "test ! -f $dir/$name || sha256sum $dir/$name | cut -c1-64") -ne $sum) { throw "на сайте нет этого файла или он другой: сначала server\site\publish.ps1 $File" }

$all = [ordered]@{}
# Один снимок манифеста: хеш относится к тем же байтам, из которых собран новый JSON.
$snapshot = Invoke-Site "if [ -f $dir/$list ]; then base64 -w0 -- $dir/$list; else echo missing; fi"
if ($snapshot -eq 'missing') {
  $expected = 'missing'
} else {
  $bytes = [Convert]::FromBase64String([string]$snapshot)
  $stream = [IO.MemoryStream]::new($bytes)
  try { $expected = (Get-FileHash -InputStream $stream).Hash.ToLowerInvariant() } finally { $stream.Dispose() }
  $now = [Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xfeff)
  foreach ($p in ($now | ConvertFrom-Json).PSObject.Properties) { $all[$p.Name] = $p.Value }
}
$was = if ($all.Contains($os)) { $all[$os].version }
if (-not $OnlyFor -and $was -and [version]$version -le [version]$was) { throw "для $os уже выпущена $was, а $version не новее" }
$all[$os] = [ordered]@{ version = $version; size = (Get-Item $File).Length; sha256 = $sum; notes = $Notes; published_at = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') }
if ($OnlyFor) { $all[$os].ips = @($OnlyFor); $all[$os].until = [DateTimeOffset]::UtcNow.AddDays(1).ToUnixTimeSeconds() }
$json = $all | ConvertTo-Json -Depth 32
"$os`: сейчас выпущена $(if ($was) { $was } else { 'ни одна' }), станет $version"
if (-not $ToEveryone -and -not $OnlyFor) { $json; 'ничего не изменено. Выпустить всем: та же команда с -ToEveryone'; return }

$tmp = [IO.Path]::GetTempFileName()
$part = ".$list.$([guid]::NewGuid().ToString('N')).part"
try {
  [IO.File]::WriteAllText($tmp, $json, [Text.UTF8Encoding]::new($false))
  $newHash = (Get-FileHash $tmp).Hash.ToLowerInvariant()
  scp -q @o -P 777 $tmp "${to}:$dir/$part"
  if ($LASTEXITCODE -ne 0) { throw "$list не долетел до сайта ($LASTEXITCODE)" }
  $commit = @"
set -eu
cd $dir
exec 9<.
flock -x 9
live=missing
if [ -f $list ]; then live=`$(sha256sum $list | cut -c1-64); fi
if [ "`$live" != "$expected" ]; then echo '$list changed during release; retry with the current manifest' >&2; exit 1; fi
if [ "`$(sha256sum $part | cut -c1-64)" != "$newHash" ]; then echo '$list upload checksum mismatch' >&2; exit 1; fi
if [ "`$(sha256sum $name | cut -c1-64)" != "$sum" ]; then echo 'published installer checksum mismatch' >&2; exit 1; fi
chmod 644 $part
mv -T $part $list
"@
  Invoke-Site ($commit -replace "`r", '')
} finally {
  Remove-Item -LiteralPath $tmp
  try { Invoke-Site "rm -f -- $dir/$part" } catch { Write-Warning $_ }
}
if ($OnlyFor) { "пробный выпуск на сутки только для ${OnlyFor}: $os $version"; return }

# Пока сервер vampn не перечитал список, программы честно отвечают «последняя». Выпуск закончен, только когда он отдаёт новую версию.
"список на сайте обновлён, жду сервер vampn (до 10 минут)"
$until = [DateTime]::UtcNow.AddMinutes(13)
$waiting = @(if ($os -eq 'macos') { 'macos-arm64', 'macos-x64' } else { $os })
while ($true) {
  $waiting = @($waiting | Where-Object {
    try {
      $seen = Invoke-RestMethod "https://vamp.new.litewms.ru/v1/app/latest?platform=$_" -TimeoutSec 15
      $seen.version -ne $version -or $seen.sha256 -ne $sum
    } catch { $true }
  })
  if (-not $waiting) { break }
  if ([DateTime]::UtcNow -gt $until) { throw "$os $version записан в $list, но сервер vampn его ещё не отдаёт ($($waiting -join ', ')): программы пишут «последняя»" }
  Start-Sleep -Seconds 15
}
"выпущено всем, программы уже видят: $os $version"
