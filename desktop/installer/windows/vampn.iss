; Установщик vampn для Windows (Inno Setup 6). Собирается в GitHub Actions (.github/workflows/windows.yml):
;   ISCC /DAppVersion=0.1.N desktop\installer\windows\vampn.iss
; Кладёт приложение в Program Files\vampn (ядро amnezia-box и wintun.dll - в подпапке core),
; ставит и запускает службу vampn (vampn.exe --service), при удалении убирает службу.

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
// Перед обновлением служба останавливается (вместе с ядром), иначе файлы заняты.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop vampn', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(3000);
  Result := '';
end;
