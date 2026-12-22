; 攒票小匣 · 电脑端安装包（Inno Setup 6）
;
; 打好的 exe 来自 dist\invoice-helper-desktop.exe，由 build-installer.bat 先生成。
; 直接编译本脚本：ISCC.exe invoice-helper.iss

#define AppName "攒票小匣"
#define AppVersion "0.7.5"
#define AppExe "invoice-helper-desktop.exe"
#define AppFolder "ZanPiaoXiaXia"

[Setup]
AppId={{6C1E4B32-9A57-4C0D-8F2B-7D3A51E9C4A1}
AppName={#AppName} 电脑端
AppVersion={#AppVersion}
AppVerName={#AppName} 电脑端 {#AppVersion}
DefaultDirName={localappdata}\Programs\{#AppFolder}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
UninstallDisplayName={#AppName} 电脑端
UninstallDisplayIcon={app}\{#AppExe}
; 装到用户目录而不是 Program Files：data 就在 exe 旁边，
; 升级、卸载、重装都不会碰它，已在用的同事不用迁移台账。
; 需要管理员只是为了装的时候一次性写好防火墙规则。
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog
UsedUserAreasWarning=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\dist
OutputBaseFilename={#AppName}-电脑端-v{#AppVersion}-安装包
SetupIconFile=..\assets\tray.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no

[Languages]
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加任务："
; 手机能不能连上，取决于这台电脑上有没有人在跑它，所以默认就开。
Name: "autostart"; Description: "开机自动启动（推荐）"; GroupDescription: "附加任务："

[Registry]
; 托盘菜单里的「开机自动启动」是同一项，两边写同一个值，改哪边都生效。
; 命令行的 -data 必须给绝对路径：Run 键拉起的进程 CWD 在 system32。
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; \
  ValueName: "攒票小匣"; ValueData: """{app}\{#AppExe}"" -data ""{app}\data"" -background"; \
  Flags: uninsdeletevalue; Tasks: autostart

[Files]
Source: "..\..\dist\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
; 本地 OCR 组件随安装包一起发，同事装一次就齐（拍照识别不用再手动放 ocr 目录）。
; 源目录不进 Git：打包前把 RapidOCR-json 官方包解压到 desktop\ocr\RapidOCR-json\。
Source: "..\ocr\*"; DestDir: "{app}\ocr"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
; data 是运行时唯一的写入点。安装位置允许用户自己改（比如挪到 D 盘省 C 盘空间），
; 但有些盘符的根目录只给 Users「读取和执行」，继承下来台账就写不进去，
; 表现出来是「程序能开、一录发票就报错」，很难查。这里直接把权限钉死。
Name: "{app}\data"; Permissions: users-modify

[Icons]
Name: "{group}\{#AppName} 电脑端"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"
Name: "{autodesktop}\{#AppName} 电脑端"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
; 只放行专用网络：手机连电脑走的就是家里/办公室这张网，公用网络不该开口子。
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""{#AppName} 8765 TCP"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""{#AppName} mDNS 5353 UDP"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Invoice Helper 8765 TCP"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Invoice Helper 5353 UDP mDNS"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""{#AppName} 8765 TCP"" dir=in action=allow protocol=TCP localport=8765 profile=private"; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""{#AppName} mDNS 5353 UDP"" dir=in action=allow protocol=UDP localport=5353 profile=private"; Flags: runhidden
; WorkingDir 与 -data 都必须显式给死：安装向导的当前目录不是 {app}，
; 靠相对路径会到下载目录下面另开一份空台账。
Filename: "{app}\{#AppExe}"; Parameters: "-data ""{app}\data"""; WorkingDir: "{app}"; Description: "立即启动 {#AppName}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""{#AppName} 8765 TCP"""; Flags: runhidden; RunOnceId: "DelFwTcp"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""{#AppName} mDNS 5353 UDP"""; Flags: runhidden; RunOnceId: "DelFwMdns"

[UninstallDelete]
; 只删程序自己的日志，data 里的台账、备份、PIN 一律留着：
; 卸载是"我不想用了"，不是"把我的票删了"。
Type: filesandordirs; Name: "{app}\data\logs"

[Code]
const
  QuitFileName = 'quit.request';

{ 让正在运行的实例自己收尾再退，别在写台账的中途把它 taskkill 掉。
  老版本没有这套机制，等不到就只能强杀。 }
procedure StopRunningInstance;
var
  ExePath, QuitFile: String;
  Index, ResultCode: Integer;
begin
  ExePath := ExpandConstant('{app}\{#AppExe}');
  if not FileExists(ExePath) then
    Exit;

  QuitFile := ExpandConstant('{app}\data\') + QuitFileName;
  ForceDirectories(ExtractFileDir(QuitFile));
  SaveStringToFile(QuitFile, 'quit', False);

  { 进程收到请求后会删掉这个文件再退出，文件消失就说明已经收尾干净。 }
  for Index := 1 to 15 do
  begin
    Sleep(200);
    if not FileExists(QuitFile) then
      Exit;
  end;

  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM {#AppExe} /F', '',
    SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(500);
  if FileExists(QuitFile) then
    DeleteFile(QuitFile);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssInstall then
    StopRunningInstance;
end;

{ 自启项可能是从托盘菜单里开的，那种情况 [Registry] 的 uninsdeletevalue 管不到，
  卸载后会在 Run 键里留一条指向已删除 exe 的记录，每次登录白试一遍。 }
procedure RemoveAutostart;
begin
  RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', '{#AppName}');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    StopRunningInstance;
  if CurUninstallStep = usPostUninstall then
    RemoveAutostart;
end;
