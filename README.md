# local-proxy（Mihomo 本地代理方案）

基于 Mihomo 内核的本地代理，导入免费 Clash 订阅，仅把 Google 相关域名走代理，其余流量直连，并自动设置 Windows 系统代理，使 Chrome / Edge 可以直接访问 Google 搜索，无需再依赖谷歌访问助手扩展。

## 目录结构

```
local-proxy/
├─ bin/mihomo.exe           Mihomo 内核（v1.19.35 windows-amd64-compatible）
├─ config.yaml              简化后的配置（由 tools/build-config.js 生成）
├─ data/                    运行数据目录（可清空，会自动重建）
├─ start-proxy.bat          一键启动 + 检测 Google + 开启系统代理
├─ stop-proxy.bat           停止内核 + 关闭系统代理
├─ install-autostart.bat    安装开机（登录）自启
├─ uninstall-autostart.bat  卸载开机自启
├─ start-proxy.ps1 / stop-proxy.ps1 / install-autostart.ps1 / uninstall-autostart.ps1
└─ tools/
   ├─ build-config.js       从 Clash 订阅 YAML 生成简化 config.yaml
   ├─ update-config.bat     一键更新节点并重新生成 config.yaml
   └─ source-url.txt        节点订阅地址（每天更新后替换这里）
```

## 快速使用

1. 双击 `start-proxy.bat`
   - 启动 `bin/mihomo.exe`（监听 HTTP/SOCKS5 混合端口 `127.0.0.1:7890`）
   - 通过代理访问 `https://www.google.com/generate_204` 检测连通性
   - 检测成功后自动写入系统代理 `127.0.0.1:7890`
2. 打开 Chrome / Edge 直接访问 `https://www.google.com` 即可。
3. 不用时双击 `stop-proxy.bat`，关闭系统代理并停止 Mihomo。

## 可选：开机自启

- 双击 `install-autostart.bat`：在当前用户「启动」文件夹创建 `LocalProxy-Mihomo.lnk`，登录后自动执行 `start-proxy.ps1`（无窗口运行）。
- 双击 `uninstall-autostart.bat`：删除该快捷方式。

## 节点失效时如何更新

双击 `tools/update-config.bat` 即可自动完成更新：

1. 使用本机当前日期访问 `https://v2ray-clash.github.io/newly-discovered-nodes/index.html?date=YYYY-MM-DD`。
2. 按页面中的 `xcblog-clash-box`、`xcblog-v2ray-box`、`xcblog-singbox-box` 对应规则生成订阅链接。
3. 将 Clash YAML、V2Ray TXT 和 Sing-box JSON 下载到 `node/YYYY-MM-DD/`。
4.逐个启动 Mihomo 测试每份 Clash YAML 是否能通过代理访问 Google。
5. 仅合并测试可用的订阅节点到 `config.yaml`；如果没有可用订阅，则保留现有配置。

也可以指定日期运行：

```powershell
node tools/update-discovered-nodes.js 2026-12-17
```

如果代理正在运行，先双击 `stop-proxy.bat`，再双击 `start-proxy.bat`。

## 配置说明

- 混合端口：`127.0.0.1:7890`（HTTP/SOCKS5 共用，仅监听本机）
- 外部控制 API：`127.0.0.1:9090`（用于查看状态/切换节点，可用 Clash 客户端或 dashboard 访问）
- DNS：使用国内 `223.5.5.5` / `119.29.29.29` + fake-ip，不依赖 geosite/geoip 数据库，首次启动无需下载额外文件
- 分流规则：`DOMAIN-KEYWORD,google`、`googleapis.com`、`gstatic.com`、`googleusercontent.com`、`ggpht.com`、`googlevideo.com`、`gmail.com`、`youtube.com`、`youtu.be` 走代理，其余 `MATCH,DIRECT` 直连
- 主分组是「🚀 节点选择」，默认选中「♻️ 自动选择」（url-test，自动测速选延迟最低节点）；想指定节点可在 Clash 客户端/API（127.0.0.1:9090）中修改，或直接编辑 `config.yaml`

## 注意事项

- 免费节点来自公开网络爬取，稳定性、隐私和安全性无保障，不要用于登录敏感账号或传输机密数据；如遇全部节点失效，请更新订阅或改用自建/付费代理。
- 若系统里还装着谷歌访问助手（GoogleHelper）扩展，请先在 `chrome://extensions` 禁用或移除，避免它通过 `chrome.proxy` 覆盖系统代理。
- 启动脚本只修改当前用户的 IE/WinINet 系统代理（Chrome/Edge 默认使用系统代理），不会修改管理员级 WinHTTP 代理。
