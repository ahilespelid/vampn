param(
  [Parameter(Mandatory)][string]$File,
  [string]$IdentityFile = (Join-Path $HOME '.ssh/grigo_vedlite_ed25519'),
  [switch]$FromCandidate
)
# Новая версия на vampn.ru одной командой:
#   server\site\publish.ps1 desktop\out\vampn-setup-0.2.2.20.exe
#   server\site\publish.ps1 vampn-1.1.2.81.apk
# Номер версии берётся из имени файла, которое ставит сборка, и сам появляется на сайте рядом со «Скачать».
# Номер есть и в имени скачанного файла: vampn-setup-0.2.2.20.exe. Прежние версии остаются в download/, а постоянный адрес
# без номера (download/vampn-setup.exe, download/vampn.apk) всегда отдаёт последнюю: на него ведут старые ссылки.
# Файл сначала ложится под временным именем и сверяется по сумме, люди никогда не скачают его наполовину.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # полоса загрузки замедляет скачивание в разы
[Console]::OutputEncoding = [Text.Encoding]::UTF8
switch -Regex ([IO.Path]::GetFileName($File)) {
  '^vampn-setup-([0-9]+(?:\.[0-9]+){2,3})\.exe\z' { $os = 'windows'; $last = 'vampn-setup.exe'; $version = $Matches[1] }
  '^vampn-([0-9]+(?:\.[0-9]+){2,3})\.pkg\z' { $os = 'macos'; $last = 'vampn.pkg'; $version = $Matches[1] }
  '^vampn-([0-9]+(?:\.[0-9]+){2,3})\.apk\z' { $os = 'android'; $last = 'vampn.apk'; $version = $Matches[1] }
  default { throw "не похоже на сборку vampn: $File" }
}
$name = [IO.Path]::GetFileName($File)
if ($os -eq 'android') {
  $python = if ($env:OS -eq 'Windows_NT') { 'python' } else { 'python3' }
  $verified = & $python -I -B (Join-Path $PSScriptRoot 'verify_android.py') (Resolve-Path -LiteralPath $File).Path $version
  if ($LASTEXITCODE -ne 0 -or $verified -notmatch '^[0-9a-f]{64}$') { throw 'Android release verification failed' }
}
$js = Join-Path $PSScriptRoot '..\..\site\site.js' | Resolve-Path | ForEach-Object Path
$to = 'griga_cligan@195.170.195.92'; $dir = '/var/www/vampn-site/site'
$o = @('-i', $IdentityFile, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
function Invoke-Site([string]$Command) {
  $r = ssh @o -p 777 $to $Command
  if ($LASTEXITCODE -ne 0) { throw "сервер сайта: команда не прошла ($LASTEXITCODE)" }
  $r
}
function Send-Site([string]$From, [string]$Target) {
  scp -q @o -P 777 $From "${to}:$Target"
  if ($LASTEXITCODE -ne 0) { throw "файл не долетел до сайта ($LASTEXITCODE)" }
}

$sum = (Get-FileHash -LiteralPath $File).Hash.ToLowerInvariant()
if ($os -eq 'android' -and $sum -ne $verified) { throw 'Android file changed' }
$id = [guid]::NewGuid().ToString('N')
$binaryPart = "download/.$name.$id.part"
$aliasPart = "download/.$last.$id.part"
$jsPart = ".site.js.$id.part"
$stage = [IO.Path]::GetTempFileName()
try {
  [IO.File]::Copy($js, $stage, $true)
  $oldHash = (Get-FileHash $stage).Hash.ToLowerInvariant()
  $oldBytes = [IO.File]::ReadAllBytes($stage)
  $old = [IO.File]::ReadAllText($stage)
  if ($os -eq 'android') {
    # The locked live hash check below binds this comparison to the exact site.js.
    $current = [regex]::Matches($old, "(?m)^  androidVersion: '([0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)?)'")
    if ($current.Count -ne 1 -or [version]$version -lt [version]$current[0].Groups[1].Value) {
      throw 'Android rollback or unknown current version'
    }
  }
  $new = [regex]::Replace($old, "(?m)^(  ${os}: )'[^']*'", "`${1}'download/$name'")
  $new = [regex]::Replace($new, "(?m)^(  ${os}Version: )'[^']*'", "`${1}'$version'")
  if ($new -notlike "*  ${os}: 'download/$name'*" -or $new -notlike "*  ${os}Version: '$version'*") { throw 'в site.js не нашлись строки ссылки и версии' }
  [IO.File]::WriteAllText($stage, $new, [Text.UTF8Encoding]::new($false))
  $newHash = (Get-FileHash $stage).Hash.ToLowerInvariant()
  $liveHash = Invoke-Site "sha256sum $dir/site.js | cut -c1-64"
  if ($liveHash -notin @($oldHash,$newHash)) { throw 'site.js на сайте отличается от локального: сначала согласуйте изменения' }

  if ($FromCandidate) {
    Invoke-Site "cd $dir && cp --reflink=auto -- download/candidates/$sum/$name $binaryPart"
  } else {
    Send-Site $File "$dir/$binaryPart"
  }
  if ((Invoke-Site "sha256sum $dir/$binaryPart | cut -c1-64") -ne $sum) { throw 'сумма установщика на сервере отличается от локальной' }
  Send-Site $stage "$dir/$jsPart"
  if ((Invoke-Site "sha256sum $dir/$jsPart | cut -c1-64") -ne $newHash) { throw 'сумма подготовленного site.js не сошлась' }

  # Дескриптор каталога download общий у publish и release. Передача файлов вне блокировки.
  $commit = @"
set -eu
cd $dir
exec 9<download
flock -x 9
live=`$(sha256sum site.js | cut -c1-64)
if [ "`$live" != "$oldHash" ] && [ "`$live" != "$newHash" ]; then echo 'site.js changed during publish' >&2; exit 1; fi
if [ -e download/$name ] && [ "`$(sha256sum download/$name | cut -c1-64)" != "$sum" ]; then echo 'versioned file already has different contents' >&2; exit 1; fi
chmod 644 $binaryPart $jsPart
mv -T $binaryPart download/$name
ln download/$name $aliasPart
mv -T $aliasPart download/$last
mv -T $jsPart site.js
"@
  # Локальная копия меняется только после подтверждения сервера. Другой издатель не может перезаписать её в этот момент.
  $local = [IO.File]::Open($js, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  try {
    if ((Get-FileHash -InputStream $local).Hash -ne $oldHash) { throw 'локальный site.js изменился во время подготовки' }
    Invoke-Site ($commit -replace "`r", '')
    $bytes = [IO.File]::ReadAllBytes($stage)
    $local.Position = 0
    try {
      $local.Write($bytes, 0, $bytes.Length)
      $local.SetLength($bytes.Length)
      $local.Flush()
    } catch {
      $local.Position = 0
      $local.Write($oldBytes, 0, $oldBytes.Length)
      $local.SetLength($oldBytes.Length)
      throw
    }
  } finally { $local.Dispose() }

  Invoke-WebRequest "https://vampn.ru/download/$name" -OutFile $stage -UseBasicParsing
  if ((Get-FileHash $stage).Hash -ne $sum) { throw 'публичный файл отличается от локального' }
  Invoke-WebRequest "https://vampn.ru/site.js?publish=$id" -OutFile $stage -UseBasicParsing
  $page = [IO.File]::ReadAllText($stage)
  if ($page -notlike "*${os}Version: '$version'*" -or $page -notlike "*${os}: 'download/$name'*") { throw 'сайт отдаёт другие версию или ссылку' }
} finally {
  Remove-Item -LiteralPath $stage
  try { Invoke-Site "cd $dir && rm -f -- $binaryPart $aliasPart $jsPart" } catch { Write-Warning $_ }
}
"готово: https://vampn.ru/download/$name, версия $version"
