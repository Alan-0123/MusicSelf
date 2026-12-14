; MusicSelf Windows 安装包脚本（Inno Setup 6）
;
; 与 Squirrel 那个「双击即静默安装」的包不同，这个有完整的向导：
; 欢迎页 → 许可 → 选择安装位置 → 可选「仅为我安装 / 为所有人安装」→ 进度 → 完成页。
;
; 由 forge 的 postMake 钩子调用，参数：
;   /DMyAppVersion=<版本号>   写入 AppVersion 与输出文件名
;   /DMyOutputDir=<输出目录>  默认 ../dist
;
; 单独编译：ISCC.exe /DMyAppVersion=1.0.9 release\build-windows.iss

#define MyAppName "MusicSelf"
#define MyAppExeName "MusicSelf.exe"

#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#ifndef MyOutputDir
  #define MyOutputDir "..\dist"
#endif

[Setup]
; AppId 决定卸载项与升级判定的身份，必须保持不变
AppId={{B2C4E1A7-3F58-4C61-9A2D-7E4F1B9C5D30}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=MusicSelf
VersionInfoVersion={#MyAppVersion}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
; 安装位置的「浏览」按钮在目录页，用户可自行指定
DisableDirPage=no
DisableProgramGroupPage=yes
; 让用户在安装时选「为所有人安装（需要管理员）」还是「仅为我安装」；
; commandline 允许 /ALLUSERS、/CURRENTUSER 显式指定（静默安装时用得上）
PrivilegesRequiredOverridesAllowed=dialog commandline
; 升级时沿用上次的安装目录
UsePreviousAppDir=yes
OutputDir={#MyOutputDir}
OutputBaseFilename=MusicSelf-{#MyAppVersion}-win-x64-setup
SetupIconFile=..\res\logo.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; 向导侧边图：上游那张（MusicFree 猫头）不适合再出现在我们的安装向导里，直接不显示
; WizardImageFile=windows\wizard-image-*.bmp
; 只有系统界面语言不是任何一种内置语言时才弹语言选择
ShowLanguageDialog=auto
ChangesAssociations=yes
; 升级时如果应用还开着，让安装程序关掉它再覆盖文件
CloseApplications=yes
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0

[Languages]
Name: "chinesesimplified"; MessagesFile: "windows\ChineseSimplified.isl"
Name: "chinesetraditional"; MessagesFile: "windows\ChineseTraditional.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
; 排除 portable 目录：它一旦被装进安装目录，应用会误判为绿色模式，把数据写到安装目录里
Source: "..\out\MusicSelf-win32-x64\*"; DestDir: "{app}"; Excludes: "portable\*,portable"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
; 只登记为「打开方式」的候选，不改用户当前的默认播放器
Root: HKA; Subkey: "Software\Classes\MusicSelf.AudioFile"; ValueType: string; ValueName: ""; ValueData: "{#MyAppName}"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\MusicSelf.AudioFile\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\{#MyAppExeName},0"
Root: HKA; Subkey: "Software\Classes\MusicSelf.AudioFile\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" ""%1"""
Root: HKA; Subkey: "Software\Classes\.mp3\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.m4a\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.flac\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.wav\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.ogg\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.aac\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.wma\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.ape\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.opus\OpenWithProgids"; ValueType: string; ValueName: "MusicSelf.AudioFile"; ValueData: ""; Flags: uninsdeletevalue

[Run]
; runasoriginaluser：即使安装时用了管理员权限，启动应用也用当前登录用户，避免应用被提权
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent runasoriginaluser
