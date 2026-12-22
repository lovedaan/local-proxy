#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Root = $PSScriptRoot
if ([string]::IsNullOrEmpty($Root)) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$Root = (Resolve-Path -LiteralPath $Root).Path
$Exe = Join-Path $Root 'bin\mihomo.exe'
$Config = Join-Path $Root 'config.yaml'
$DataDir = Join-Path $Root 'data'
$ProxyHost = '127.0.0.1'
$ProxyPort = 7890

function Get-ProjectMihomoProcesses {
    $target = [System.IO.Path]::GetFullPath($Exe)
    return @(Get-CimInstance Win32_Process -Filter "Name='mihomo.exe'" -ErrorAction SilentlyContinue | Where-Object {
        ($_.ExecutablePath -and ([System.IO.Path]::GetFullPath($_.ExecutablePath) -ieq $target)) -or
        ($_.CommandLine -and ($_.CommandLine -imatch [regex]::Escape($target)))
    })
}

function Get-PortOwnerPid {
    $conn = Get-NetTCPConnection -State Listen -LocalPort $ProxyPort -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { return [int]$conn.OwningProcess }
    return 0
}

function Test-ProxyPort {
    return ((Get-PortOwnerPid) -ne 0)
}

function Test-GoogleViaProxy {
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    if (Test-Path $curl) {
        # PowerShell 5.1 会把原生命令的 stderr 在 Stop 模式下当终止错误，这里临时放宽
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            $code = & $curl -x "http://${ProxyHost}:${ProxyPort}" -sS -o NUL -w '%{http_code}' --max-time 15 'https://www.google.com/generate_204' 2>$null
            return ($code -eq '204' -or $code -eq '200')
        } catch {
            return $false
        } finally {
            $ErrorActionPreference = $prev
        }
    }
    try {
        $r = Invoke-WebRequest -Uri 'https://www.google.com/generate_204' -Proxy "http://${ProxyHost}:${ProxyPort}" -TimeoutSec 15 -UseBasicParsing
        return ($r.StatusCode -eq 204)
    } catch {
        return $false
    }
}

function Get-JsonUtf8 {
    param([string]$Uri, [int]$TimeoutSec = 3)
    $resp = Invoke-WebRequest -Uri $Uri -TimeoutSec $TimeoutSec -UseBasicParsing -ErrorAction Stop
    $stream = $resp.RawContentStream
    if ($stream.CanSeek) { $stream.Position = 0 }
    $ms = New-Object System.IO.MemoryStream
    $stream.CopyTo($ms)
    $text = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
    return ($text | ConvertFrom-Json)
}

function Invoke-ProxyHealthCheck {
    try {
        $base = 'http://127.0.0.1:9090'
        $groupName = $null
        try {
            $rulesResp = Get-JsonUtf8 -Uri "$base/rules" -TimeoutSec 3
            $rule = @($rulesResp.rules) | Where-Object { $_.type -eq 'DomainKeyword' -and $_.payload -eq 'google' } | Select-Object -First 1
            if ($rule -and $rule.proxy) { $groupName = [string]$rule.proxy }
        } catch {
        }
        if ([string]::IsNullOrWhiteSpace($groupName)) { $groupName = '🚀 节点选择' }

        $visited = @{}
        for ($depth = 0; $depth -lt 4; $depth++) {
            $encoded = [Uri]::EscapeDataString($groupName)
            $info = Get-JsonUtf8 -Uri "$base/proxies/$encoded" -TimeoutSec 3
            if (-not $info.all) { break }
            $type = ([string]$info.type).ToLowerInvariant()
            if ($type -eq 'urltest' -or $type -eq 'fallback' -or $type -eq 'loadbalance') {
                $testUrl = 'https://www.google.com/generate_204'
                $delayUrl = "$base/group/$encoded/delay?url=" + [Uri]::EscapeDataString($testUrl) + '&timeout=5000'
                try {
                    $null = Invoke-WebRequest -Uri $delayUrl -TimeoutSec 15 -UseBasicParsing -ErrorAction Stop
                    return $true
                } catch {
                    return $false
                }
            }
            if ($type -eq 'selector') {
                $next = [string]$info.now
                if ([string]::IsNullOrWhiteSpace($next) -or $visited.ContainsKey($next)) { break }
                $visited[$next] = $true
                $groupName = $next
                continue
            }
            break
        }
    } catch {
    }
    return $false
}

function Enable-SystemProxy {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    # 内网域名加入绕过列表，浏览器直连并使用本机内网 DNS，不经过 Mihomo
    $bypass = '<local>;localhost;127.0.0.1;bestwehotel.net;*.bestwehotel.net'
    Set-ItemProperty -Path $key -Name ProxyEnable -Value 1 -Type DWord
    Set-ItemProperty -Path $key -Name ProxyServer -Value "${ProxyHost}:${ProxyPort}" -Type String
    Set-ItemProperty -Path $key -Name ProxyOverride -Value $bypass -Type String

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

function Show-MihomoLogTail {
    foreach ($file in @((Join-Path $DataDir 'mihomo-error.log'), (Join-Path $DataDir 'mihomo.log'))) {
        if (Test-Path -LiteralPath $file) {
            $lines = @(Get-Content -LiteralPath $file -Tail 8 -ErrorAction SilentlyContinue)
            if ($lines.Count -gt 0) {
                Write-Host ("--- " + (Split-Path -Leaf $file) + " ---")
                $lines | ForEach-Object { Write-Host ("  " + $_) }
                return
            }
        }
    }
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

$ownerPid = Get-PortOwnerPid
$projectProcs = Get-ProjectMihomoProcesses
$needStart = $false

if ($ownerPid -ne 0) {
    $owner = $projectProcs | Where-Object { $_.ProcessId -eq $ownerPid } | Select-Object -First 1
    if (-not $owner) {
        $other = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
        $otherName = if ($other) { $other.ProcessName } else { '未知进程' }
        Write-Host "端口 $ProxyPort 已被其他进程占用（PID $ownerPid，$otherName），不是本项目启动的 Mihomo，已中止。" -ForegroundColor Red
        Write-Host '请先关闭占用该端口的程序，或修改 config.yaml 中的 mixed-port。'
        exit 1
    }
    $configTime = (Get-Item -LiteralPath $Config).LastWriteTime
    $ownerProc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
    $procStart = if ($ownerProc) { $ownerProc.StartTime } else { $null }
    if ($procStart -and ($configTime -gt $procStart)) {
        Write-Host '检测到 config.yaml 比当前 Mihomo 进程更新，正在重启使新配置生效...'
        $needStart = $true
    } else {
        Write-Host '检测到端口 7890 已由本项目 Mihomo 监听，复用已有进程。'
    }
} else {
    $needStart = $true
}

if ($needStart) {
    foreach ($proc in $projectProcs) {
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
    for ($i = 0; $i -lt 20; $i++) {
        if (-not (Test-ProxyPort)) { break }
        Start-Sleep -Milliseconds 250
    }
    if (Test-ProxyPort) {
        Write-Host "端口 $ProxyPort 未能释放，启动失败。" -ForegroundColor Red
        exit 1
    }

    Write-Host '正在启动 Mihomo 内核...'
    $outLog = Join-Path $DataDir 'mihomo.log'
    $errLog = Join-Path $DataDir 'mihomo-error.log'
    $argLine = '-d "' + $DataDir + '" -f "' + $Config + '"'
    Start-Process -FilePath $Exe -ArgumentList $argLine -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog | Out-Null
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 250
        if (Test-ProxyPort) { break }
    }
}

if (-not (Test-ProxyPort)) {
    Write-Host '代理端口 7890 未监听，启动失败。' -ForegroundColor Red
    Show-MihomoLogTail
    Write-Host '可手动在 local-proxy 目录执行以下命令查看报错：'
    Write-Host ('  "' + $Exe + '" -d "' + $DataDir + '" -f "' + $Config + '"')
    exit 1
}

Write-Host 'Mihomo 已运行（127.0.0.1:7890），正在触发节点测速并检测 Google 连通性...'
[void](Invoke-ProxyHealthCheck)
$googleOk = $false
for ($attempt = 1; $attempt -le 3; $attempt++) {
    if (Test-GoogleViaProxy) { $googleOk = $true; break }
    if ($attempt -lt 3) {
        Write-Host "第 $attempt 次检测未通过，等待自动测速完成后重试..."
        Start-Sleep -Seconds 2
    }
}
if (-not $googleOk) {
    Write-Host '代理已启动，但暂时无法通过代理访问 Google（节点可能失效）。未开启系统代理。' -ForegroundColor Yellow
    Write-Host '请运行 tools\update-config.bat 更新节点后再试。' -ForegroundColor Yellow
    exit 2
}

Enable-SystemProxy
Write-Host '成功：系统代理已设置为 127.0.0.1:7890，Chrome / Edge 可直接访问 https://www.google.com' -ForegroundColor Green
exit 0
