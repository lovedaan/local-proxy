#Requires -Version 5.1
$ErrorActionPreference = 'SilentlyContinue'

function Disable-SystemProxy {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    Set-ItemProperty -Path $key -Name ProxyEnable -Value 0 -Type DWord
    if (-not ('LocalProxyWinInet' -as [type])) {
        Add-Type -Namespace 'LocalProxy' -Name 'WinInet' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("wininet.dll", SetLastError = true)]
public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
'@
    }
    # 39 = INTERNET_OPTION_SETTINGS_CHANGED, 37 = INTERNET_OPTION_REFRESH
    [LocalProxy.WinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
    [LocalProxy.WinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
}

Disable-SystemProxy
Write-Host '系统代理已关闭（恢复直连）。'

$stopped = 0
Get-Process -Name 'mihomo' -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
    $stopped++
}
if ($stopped -gt 0) {
    Write-Host "已停止 Mihomo 进程 ($stopped 个)。"
} else {
    Write-Host '没有正在运行的 Mihomo 进程。'
}
