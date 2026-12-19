; Установщик vampn для Windows (Inno Setup 6). Собирается в GitHub Actions (.github/workflows/windows.yml):
;   ISCC /DAppVersion=0.1.N desktop\installer\windows\vampn.iss
; Кладёт приложение в Program Files\vampn (ядро amnezia-box и wintun.dll - в подпапке core),
; ставит и запускает службу vampn (vampn.exe --service), при удалении убирает службу.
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
Source: "..\..\out\app\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\vampn"; Filename: "{app}\vampn.exe"
Name: "{autodesktop}\vampn"; Filename: "{app}\vampn.exe"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "vampn"; ValueData: """{app}\vampn.exe"" --tray"; Tasks: autostart; Flags: uninsdeletevalue

[Run]
Filename: "{app}\vampn.exe"; Parameters: "--install-service"; StatusMsg: "Установка службы vampn…"; Flags: runhidden waituntilterminated
Filename: "{app}\vampn.exe"; Description: "Запустить vampn"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{app}\vampn.exe"; Parameters: "--uninstall-service"; Flags: runhidden waituntilterminated; RunOnceId: "vampnservice"

[Code]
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
