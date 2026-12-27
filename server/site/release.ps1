param([Parameter(Mandatory)][string]$File, [Parameter(Mandatory)][string]$Notes, [switch]$ToEveryone, [string]$OnlyFor)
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
  '^vampn-setup-(\d+\.\d+\.\d+)\.exe$' { $os = 'windows'; $version = $Matches[1] }
  '^vampn-(\d+\.\d+\.\d+)\.pkg$' { $os = 'macos'; $version = $Matches[1] }
  '^vampn-(\d+\.\d+\.\d+)\.apk$' { $os = 'android'; $version = $Matches[1] }
  default { throw "для выпуска нужен номер из трёх чисел, например vampn-setup-0.2.3.exe, а это: $name" }
}
$to = 'griga_cligan@195.170.195.92'; $dir = '/var/www/vampn-site/site/download'
$o = @('-i', "$HOME\.ssh\grigo_vedlite_ed25519", '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
function Invoke-Site([string]$Command) {
  $r = ssh @o -p 777 $to $Command
  if ($LASTEXITCODE -ne 0) { throw "сервер сайта: команда не прошла ($LASTEXITCODE)" }
  $r
}

$sum = (Get-FileHash $File).Hash.ToLower()
if ((Invoke-Site "test ! -f $dir/$name || sha256sum $dir/$name | cut -c1-64") -ne $sum) { throw "на сайте нет этого файла или он другой: сначала server\site\publish.ps1 $File" }

$all = [ordered]@{}
$now = (Invoke-Site "test ! -f $dir/$list || cat $dir/$list") -join "`n"
if ($now) { foreach ($p in ($now | ConvertFrom-Json).PSObject.Properties) { $all[$p.Name] = $p.Value } }
$was = if ($all.Contains($os)) { $all[$os].version }
if (-not $OnlyFor -and $was -and [version]$version -le [version]$was) { throw "для $os уже выпущена $was, а $version не новее" }
$all[$os] = [ordered]@{ version = $version; size = (Get-Item $File).Length; sha256 = $sum; notes = $Notes; published_at = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') }
if ($OnlyFor) { $all[$os].ips = @($OnlyFor); $all[$os].until = [DateTimeOffset]::UtcNow.AddDays(1).ToUnixTimeSeconds() }
$json = $all | ConvertTo-Json -Depth 4
"$os`: сейчас выпущена $(if ($was) { $was } else { 'ни одна' }), станет $version"
if (-not $ToEveryone -and -not $OnlyFor) { $json; 'ничего не изменено. Выпустить всем: та же команда с -ToEveryone'; return }

$tmp = [IO.Path]::GetTempFileName()
try {
  [IO.File]::WriteAllText($tmp, $json) # UTF-8 без BOM
  scp -q @o -P 777 $tmp "${to}:$dir/.release.json.part"
  if ($LASTEXITCODE -ne 0) { throw "release.json не долетел до сайта ($LASTEXITCODE)" }
  if ((Invoke-Site "sha256sum $dir/.release.json.part | cut -c1-64") -ne (Get-FileHash $tmp).Hash.ToLower()) { throw 'release.json на сайте не сошёлся' }
  Invoke-Site "cd $dir && chmod 644 .release.json.part && mv .release.json.part $list"
} finally { Remove-Item $tmp }
if ($OnlyFor) { "пробный выпуск на сутки только для ${OnlyFor}: $os $version" } else { "выпущено всем: $os $version" }
