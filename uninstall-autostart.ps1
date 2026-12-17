#Requires -Version 5.1
$ErrorActionPreference = 'Stop'

$Startup = [Environment]::GetFolderPath('Startup')
$LnkPath = Join-Path $Startup 'LocalProxy-Mihomo.lnk'

if (Test-Path $LnkPath) {
    Remove-Item -LiteralPath $LnkPath -Force
    Write-Host '已移除开机自启快捷方式：'
    Write-Host $LnkPath
} else {
    Write-Host '未发现开机自启快捷方式，无需卸载。'
}
