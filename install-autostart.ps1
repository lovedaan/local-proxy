#Requires -Version 5.1
$ErrorActionPreference = 'Stop'

$Root = $PSScriptRoot
if ([string]::IsNullOrEmpty($Root)) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$Root = (Resolve-Path -LiteralPath $Root).Path
$Startup = [Environment]::GetFolderPath('Startup')
$LnkPath = Join-Path $Startup 'LocalProxy-Mihomo.lnk'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($LnkPath)
$sc.TargetPath = 'powershell.exe'
$sc.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $Root 'start-proxy.ps1') + '"'
$sc.WorkingDirectory = $Root
$sc.WindowStyle = 7
$sc.Description = 'Start local mihomo proxy and enable system proxy'
$sc.Save()

Write-Host '已安装开机自启（当前用户登录时自动启动代理并设置系统代理）：'
Write-Host $LnkPath
Write-Host '卸载请运行 uninstall-autostart.bat'
