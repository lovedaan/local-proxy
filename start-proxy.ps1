#Requires -Version 5.1
$ErrorActionPreference = 'Stop'

$Root = $PSScriptRoot
if ([string]::IsNullOrEmpty($Root)) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$Root = (Resolve-Path -LiteralPath $Root).Path
$Exe = Join-Path $Root 'bin\mihomo.exe'
$Config = Join-Path $Root 'config.yaml'
$DataDir = Join-Path $Root 'data'
$ProxyHost = '127.0.0.1'
$ProxyPort = 7890

function Test-ProxyPort {
    $c = Get-NetTCPConnection -State Listen -LocalPort $ProxyPort -ErrorAction SilentlyContinue
    return [bool]$c
}

function Test-GoogleViaProxy {
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    if (Test-Path $curl) {
        $code = & $curl -x "http://${ProxyHost}:${ProxyPort}" -sS -o NUL -w '%{http_code}' --max-time 15 'https://www.google.com/generate_204' 2>$null
        return ($code -eq '204' -or $code -eq '200')
    }
    try {
        $r = Invoke-WebRequest -Uri 'https://www.google.com/generate_204' -Proxy "http://${ProxyHost}:${ProxyPort}" -TimeoutSec 15 -UseBasicParsing
        return ($r.StatusCode -eq 204)
    } catch {
        return $false
    }
}

function Enable-SystemProxy {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    Set-ItemProperty -Path $key -Name ProxyEnable -Value 1 -Type DWord
    Set-ItemProperty -Path $key -Name ProxyServer -Value "${ProxyHost}:${ProxyPort}" -Type String
    Set-ItemProperty -Path $key -Name ProxyOverride -Value '<local>;localhost;127.0.0.1' -Type String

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

if (-not (Test-Path $Exe)) {
    Write-Host "找不到 Mihomo 可执行文件: $Exe" -ForegroundColor Red
    Write-Host '请重新下载 mihomo-windows-amd64-compatible 压缩包并解压到 bin\mihomo.exe'
    exit 1
}
if (-not (Test-Path $Config)) {
    Write-Host "找不到配置文件: $Config" -ForegroundColor Red
    Write-Host '请先运行 tools\update-config.bat 生成配置文件'
    exit 1
}

New-Item -ItemType Directory -Force $DataDir | Out-Null

if (-not (Test-ProxyPort)) {
    Write-Host '正在启动 Mihomo 内核...'
    $argLine = '-d "' + $DataDir + '" -f "' + $Config + '"'
    Start-Process -FilePath $Exe -ArgumentList $argLine -WorkingDirectory $Root -WindowStyle Hidden | Out-Null
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-ProxyPort) { break }
    }
} else {
    Write-Host '检测到端口 7890 已在监听，复用已有进程。'
}

if (-not (Test-ProxyPort)) {
    Write-Host '代理端口 7890 未监听，启动失败。' -ForegroundColor Red
    Write-Host '可手动在 local-proxy 目录执行以下命令查看报错：'
    Write-Host ('  "' + $Exe + '" -d "' + $DataDir + '" -f "' + $Config + '"')
    exit 1
}

Write-Host 'Mihomo 已运行（127.0.0.1:7890），正在检测 Google 连通性...'
if (-not (Test-GoogleViaProxy)) {
    Write-Host '代理已启动，但暂时无法通过代理访问 Google（节点可能失效）。未开启系统代理。' -ForegroundColor Yellow
    Write-Host '请运行 tools\update-config.bat 更新节点后再试。' -ForegroundColor Yellow
    exit 2
}

Enable-SystemProxy
Write-Host '成功：系统代理已设置为 127.0.0.1:7890，Chrome / Edge 可直接访问 https://www.google.com' -ForegroundColor Green
exit 0
