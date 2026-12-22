#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Root = $PSScriptRoot
if ([string]::IsNullOrEmpty($Root)) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$Root = (Resolve-Path -LiteralPath $Root).Path
$Exe = Join-Path $Root 'bin\mihomo.exe'
$ProxyPort = 7890

function Get-SystemProxyState {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    $props = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
    if (-not $props) { return 'off' }
    if ([int]$props.ProxyEnable -ne 1) { return 'off' }
    $server = [string]$props.ProxyServer
    if ([string]::IsNullOrWhiteSpace($server)) { return 'other' }
    foreach ($part in ($server -split ';')) {
        $p = $part.Trim()
        if ($p -match '=') { $p = ($p -split '=')[-1].Trim() }
        $p = $p -replace '^https?://', ''
        if ($p -ieq '127.0.0.1:7890' -or $p -ieq 'localhost:7890') { return 'ours' }
    }
    return 'other'
}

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

$proxyState = Get-SystemProxyState
if ($proxyState -eq 'ours') {
    Disable-SystemProxy
    Write-Host '系统代理已关闭（恢复直连）。'
} elseif ($proxyState -eq 'off') {
    Write-Host '系统代理当前未开启，无需关闭。'
} else {
    Write-Host '系统代理指向其他地址，保持原样不修改。'
}

$target = [System.IO.Path]::GetFullPath($Exe)
$procs = @(Get-CimInstance Win32_Process -Filter "Name='mihomo.exe'" -ErrorAction SilentlyContinue | Where-Object {
    ($_.ExecutablePath -and ([System.IO.Path]::GetFullPath($_.ExecutablePath) -ieq $target)) -or
    ($_.CommandLine -and ($_.CommandLine -imatch [regex]::Escape($target)))
})

$stopped = 0
foreach ($proc in $procs) {
    try {
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction Stop
        $stopped++
    } catch {
        Write-Host ("停止本项目 Mihomo 进程失败（PID " + $proc.ProcessId + "）: " + $_.Exception.Message) -ForegroundColor Yellow
    }
}
if ($stopped -gt 0) {
    Write-Host "已停止本项目 Mihomo 进程 ($stopped 个)。"
} else {
    Write-Host '没有本项目的 Mihomo 进程在运行。'
}
