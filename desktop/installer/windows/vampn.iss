; Установщик vampn для Windows (Inno Setup 6). Собирается в GitHub Actions (.github/workflows/windows.yml):
;   ISCC /DAppVersion=0.2.3 desktop\installer\windows\vampn.iss
; Кладёт приложение в Program Files\vampn (ядро amnezia-box и wintun.dll - в подпапке core),
; ставит и запускает службу vampn (vampn.exe --service), при удалении убирает службу.
; Обычный запуск показывает своё окно (ui\, собирает ui\build.ps1): оно запускает этот же установщик тихо и рисует его ход.
; Не показалось - идёт обычный мастер; его же открывает ключ /CLASSIC=1.
; Обновление: служба сама качает установщик нового выпуска (desktop-vX.Y.Z) и запускает его тихо, см. Service/Updater.cs.

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif

[Setup]
AppId={{9B2E3C4D-7A1F-4E52-9D3B-5C7A8E1F0B21}
AppName=vampn
AppVersion={#AppVersion}
AppVerName=vampn {#AppVersion}
AppPublisher=vampn
DefaultDirName={autopf}\vampn
DefaultGroupName=vampn
DisableProgramGroupPage=yes
OutputDir=..\..\out
OutputBaseFilename=vampn-setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
SetupIconFile=..\..\src\Vampn.App\Assets\vampn.ico
UninstallDisplayIcon={app}\vampn.exe
; после установки Windows перечитывает значки
ChangesAssociations=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
MinVersion=10.0.17763

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "autostart"; Description: "Запускать vampn при входе в Windows (значок в трее)"
Name: "desktopicon"; Description: "Значок на рабочем столе"; Flags: unchecked

[Files]
Source: "..\..\out\setup-ui\vampn-setup-ui.exe"; Flags: dontcopy
Source: "..\..\out\app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

; Windows помнит значок по пути к файлу и после обновления показывает прежний. Рисунок поменялся - поменять и число в имени
Source: "..\..\src\Vampn.App\Assets\vampn.ico"; DestDir: "{app}"; DestName: "vampn-4.ico"; Flags: ignoreversion

[Icons]
Name: "{group}\vampn"; Filename: "{app}\vampn.exe"; IconFilename: "{app}\vampn-4.ico"
Name: "{autodesktop}\vampn"; Filename: "{app}\vampn.exe"; IconFilename: "{app}\vampn-4.ico"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "vampn"; ValueData: """{app}\vampn.exe"" --tray"; Tasks: autostart; Flags: uninsdeletevalue

[Run]
Filename: "{app}\vampn.exe"; Description: "Запустить vampn"; Flags: nowait postinstall skipifsilent runasoriginaluser; Check: ServiceIsReady

[UninstallRun]
Filename: "{app}\vampn.exe"; Parameters: "--uninstall-service"; Flags: runhidden waituntilterminated; RunOnceId: "vampnservice"

[Code]
const
  UninstallKey = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{9B2E3C4D-7A1F-4E52-9D3B-5C7A8E1F0B21}_is1';
  WM_VAMPN_PROGRESS = $8000 + 77;  // то же число - в ui\SetupWindow.cs

var
  LastProgress: Integer;
  ServiceInstallError: String;
  GuardTimer: LongWord;
  GuardBusy: Boolean;

function PostMessage(Wnd: HWND; Msg: UINT; W, L: Longint): BOOL;
external 'PostMessageW@user32.dll stdcall';

function SetTimer(Wnd, IdEvent, Elapse, Func: LongWord): LongWord;
external 'SetTimer@user32.dll stdcall';
function KillTimer(Wnd, IdEvent: LongWord): BOOL;
external 'KillTimer@user32.dll stdcall';

function ServiceIsReady(): Boolean;
begin
  Result := ServiceInstallError = '';
end;

// Файл работающей программы на запись не открыть.
function InUse(const FileName: String): Boolean;
begin
  Result := False;
  if not FileExists(FileName) then
    Exit;
  try
    TFileStream.Create(FileName, fmOpenReadWrite or fmShareDenyNone).Free;
  except
    Result := True;
  end;
end;

// Окно перед обновлением закрылось, и человек нажимает значок, пока файлы меняются: программа занимает их, и установка обрывается
// («DeleteFile: сбой; код 5»). Пока идёт замена, запущенную программу закрываем: Inno повторяет попытку 4 раза по секунде,
// и таймер между ними срабатывает. Служба к этому времени уже остановлена.
procedure GuardTick(Wnd, Msg, IdEvent, Time: LongWord);
var
  Code: Integer;
begin
  if GuardBusy or not InUse(ExpandConstant('{app}\vampn.exe')) then
    Exit;
  GuardBusy := True;
  Log('vampn запущен во время установки - закрываю');
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM vampn.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  GuardBusy := False;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if CurStep = ssInstall then
    GuardTimer := SetTimer(0, 0, 300, CreateCallback(@GuardTick));
  if CurStep <> ssPostInstall then
    Exit;
  // дальше vampn.exe запускает сам установщик
  KillTimer(0, GuardTimer);
  WizardForm.StatusLabel.Caption := 'Установка и проверка службы vampn…';
  if not Exec(ExpandConstant('{app}\vampn.exe'), '--install-service', ExpandConstant('{app}'),
              SW_HIDE, ewWaitUntilTerminated, Code) then
    ServiceInstallError := 'Не удалось запустить установку службы vampn: ' + SysErrorMessage(Code)
  else if Code <> 0 then
    ServiceInstallError := Format('Служба vampn не подтвердила запуск. Код ошибки: %d.', [Code]);
  if ServiceInstallError <> '' then
    Log(ServiceInstallError);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and (ServiceInstallError <> '') then
  begin
    WizardForm.FinishedHeadingLabel.Caption := 'Не удалось установить службу vampn';
    WizardForm.FinishedLabel.Caption := ServiceInstallError;
  end;
end;

function GetCustomSetupExitCode(): Integer;
begin
  Result := 0;
  if ServiceInstallError <> '' then
    Result := 5;
end;

// Своё окно вместо мастера. Коды окна: 0 - закрыли, 10 - установлено, открыть vampn, 1 - окно упало посреди установки (она идёт сама);
// остальное - окно не показалось, тогда обычный мастер. Тихая установка (обновление службой) сюда не заходит.
function InitializeSetup(): Boolean;
var
  Code, Ignored: Integer;
  Dir: String;
begin
  Result := True;
  if WizardSilent or (ExpandConstant('{param:CLASSIC|0}') = '1') then
    Exit;
  try
    ExtractTemporaryFile('vampn-setup-ui.exe');
    if not Exec(ExpandConstant('{tmp}\vampn-setup-ui.exe'), '"--setup=' + ExpandConstant('{srcexe}') + '" --version={#AppVersion}', '', SW_SHOWNORMAL, ewWaitUntilTerminated, Code) then
      Exit;
  except
    Exit;
  end;
  Result := (Code <> 0) and (Code <> 1) and (Code <> 10);
  // открывает установщик, а не окно: у окна права администратора, у vampn их быть не должно
  if (Code = 10) and RegQueryStringValue(HKLM64, UninstallKey, 'InstallLocation', Dir) then
    ExecAsOriginalUser(AddBackslash(Dir) + 'vampn.exe', '', Dir, SW_SHOWNORMAL, ewNoWait, Ignored);
end;

// Тихая установка, запущенная своим окном, сообщает ему ход в сотых долях процента.
procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
var
  Wnd: Int64;
  Now: Integer;
begin
  Wnd := StrToInt64Def(ExpandConstant('{param:UIWND|0}'), 0);
  if (Wnd = 0) or (MaxProgress <= 0) then
    Exit;
  Now := (Int64(CurProgress) * 10000) div MaxProgress;
  if (Now >= LastProgress + 50) or ((Now >= 10000) and (LastProgress < 10000)) then
  begin
    LastProgress := Now;
    PostMessage(Wnd, WM_VAMPN_PROGRESS, Now, 0);
  end;
end;

// Перед обновлением служба останавливается (вместе с ядром), иначе файлы заняты. sc stop только просит службу остановиться,
// поэтому ждём состояния STOPPED (до 30 с; службы нет - первая установка); ядро, пережившее службу, закрывается принудительно.
// Так же и при тихой установке, которую запускает сама служба (обновление): /VERYSILENT /SUPPRESSMSGBOXES /FORCECLOSEAPPLICATIONS.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode, I: Integer;
begin
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop vampn', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  for I := 1 to 30 do
  begin
    if Exec(ExpandConstant('{cmd}'), '/c sc query vampn | find "STOPPED" >nul', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0) then
      Break;
    Exec(ExpandConstant('{sys}\sc.exe'), 'query vampn', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    if ResultCode = 1060 then
      Break;
    Sleep(1000);
  end;
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM amnezia-box.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;
