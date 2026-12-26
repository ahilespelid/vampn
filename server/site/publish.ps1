param([Parameter(Mandatory)][string]$File)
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
  '^vampn-setup-(\d+(?:\.\d+){2,3})\.exe$' { $os = 'windows'; $last = 'vampn-setup.exe'; $version = $Matches[1] }
  '^vampn-(\d+(?:\.\d+){2,3})\.pkg$' { $os = 'macos'; $last = 'vampn.pkg'; $version = $Matches[1] }
  '^vampn-(\d+(?:\.\d+){2,3})\.apk$' { $os = 'android'; $last = 'vampn.apk'; $version = $Matches[1] }
  default { throw "не похоже на сборку vampn: $File" }
}
$name = [IO.Path]::GetFileName($File)
$js = Join-Path $PSScriptRoot '..\..\site\site.js' | Resolve-Path | ForEach-Object Path
$to = 'griga_cligan@195.170.195.92'; $dir = '/var/www/vampn-site/site'
$o = @('-i', "$HOME\.ssh\grigo_vedlite_ed25519", '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
function Invoke-Site([string]$Command) {
  $r = ssh @o -p 777 $to $Command
  if ($LASTEXITCODE -ne 0) { throw "сервер сайта: команда не прошла ($LASTEXITCODE)" }
  $r
}
function Send-Site([string]$From, [string]$Target) {
  scp -q @o -P 777 $From "${to}:$Target"
  if ($LASTEXITCODE -ne 0) { throw "файл не долетел до сайта ($LASTEXITCODE)" }
}

$sum = (Get-FileHash $File).Hash.ToLower()
$old = [IO.File]::ReadAllText($js)
if ((Invoke-Site "sha256sum $dir/site.js | cut -c1-64") -ne (Get-FileHash $js).Hash.ToLower()) { throw 'site.js на сайте не такой, как в папке: сначала разобраться, чьи там правки' }
$new = [regex]::Replace($old, "(?m)^(  ${os}: )'[^']*'", "`${1}'download/$name'")
$new = [regex]::Replace($new, "(?m)^(  ${os}Version: )'[^']*'", "`${1}'$version'")
if ($new -notlike "*  ${os}: 'download/$name'*" -or $new -notlike "*  ${os}Version: '$version'*") { throw 'в site.js не нашлись строки ссылки и версии' }

Send-Site $File "$dir/download/.$name.part"
if ((Invoke-Site "sha256sum $dir/download/.$name.part | cut -c1-64") -ne $sum) { throw 'сумма файла на сайте не сошлась' }
[IO.File]::WriteAllText($js, $new)
try {
  Send-Site $js "$dir/.site.js.part"
  Invoke-Site "cd $dir && chmod 644 download/.$name.part .site.js.part && mv download/.$name.part download/$name && ln -f download/$name download/.$last.new && mv -T download/.$last.new download/$last && mv .site.js.part site.js"
} catch { [IO.File]::WriteAllText($js, $old); throw }

# проверка так, как скачивает обычный человек
$tmp = Join-Path $env:TEMP "vampn-check-$name"
Invoke-WebRequest "https://vampn.ru/download/$name" -OutFile $tmp -UseBasicParsing
$same = (Get-FileHash $tmp).Hash.ToLower() -eq $sum
Remove-Item $tmp
$page = (Invoke-WebRequest "https://vampn.ru/site.js?$version" -UseBasicParsing).Content
if (-not $same -or $page -notlike "*${os}Version: '$version'*") { throw 'сайт отдаёт не то, что выложили' }
"готово: https://vampn.ru/download/$name, версия $version"
