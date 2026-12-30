#define Version GetEnv("APP_VERSION")
[Setup]
AppId={{8BA3BBD6-72B8-4C7F-A01D-323AB592EF8D}
AppName=Mutuals
AppVersion={#Version}
DefaultDirName={localappdata}\Programs\Mutuals
DefaultGroupName=Mutuals
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
WizardStyle=modern
UninstallDisplayIcon={app}\Mutuals.exe
OutputDir=..\dist
OutputBaseFilename=Mutuals-Windows-x64-Setup
Compression=lzma2
SolidCompression=yes

[Files]
Source: "..\dist\Mutuals\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\build\MicrosoftEdgeWebview2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: NeedsRuntime

[Icons]
Name: "{autoprograms}\Mutuals"; Filename: "{app}\Mutuals.exe"

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing Microsoft Edge WebView2…"; Flags: waituntilterminated; Check: NeedsRuntime
Filename: "{app}\Mutuals.exe"; Description: "Open Mutuals"; Flags: nowait postinstall skipifsilent

[Code]
function NeedsRuntime: Boolean;
var
  Version: String;
  Key: String;
begin
  Key := 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := not ((RegQueryStringValue(HKLM32, Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')) or
                 (RegQueryStringValue(HKCU, Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')));
end;
