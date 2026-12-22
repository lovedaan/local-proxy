# local-proxy（Mihomo 本地代理方案）

基于 Mihomo 内核的本地代理，导入免费 Clash 订阅，仅把 Google 与 ChatGPT/OpenAI 相关域名走代理，其余流量直连，并自动设置 Windows 系统代理，使 Chrome / Edge 可以直接访问 Google 搜索与 ChatGPT，无需再依赖谷歌访问助手扩展。

## 目录结构

```
local-proxy/
├─ bin/mihomo.exe                 Mihomo 内核（v1.19.35 windows-amd64-compatible）
├─ config.yaml                    简化后的配置（由更新脚本自动生成）
├─ data/                          运行数据目录（可清空，会自动重建；包含运行日志）
├─ node/YYYY-MM-DD/               每次更新下载的订阅原始文件（测试后保留）
├─ start-proxy.bat                一键启动 + 检测 Google + 开启系统代理
├─ stop-proxy.bat                 停止本项目内核 + 关闭系统代理
├─ install-autostart.bat          安装开机（登录）自启
├─ uninstall-autostart.bat        卸载开机自启
├─ start-proxy.ps1 / stop-proxy.ps1 / install-autostart.ps1 / uninstall-autostart.ps1
└─ tools/
   ├─ update-config.bat           一键更新节点并重新生成 config.yaml（日常用这个）
   ├─ update-discovered-nodes.js  抓取/测试订阅，按端点去重并逐节点测速，生成精简 config.yaml
   ├─ build-config.js             从指定 Clash 订阅 YAML 生成 config.yaml（手动指定源用）
   └─ source-url.txt              仅 build-config.js 使用的订阅地址
```

## 快速使用

1. 双击 `start-proxy.bat`
   - 启动 `bin/mihomo.exe`（监听 HTTP/SOCKS5 混合端口 `127.0.0.1:7890`）
   - 通过代理访问 `https://www.google.com/generate_204` 检测连通性
   - 检测成功后自动写入系统代理 `127.0.0.1:7890`
   - 若 `config.yaml` 比当前运行中的 Mihomo 进程更新，会先重启内核再启用，保证新配置生效
   - 若 7890 端口被其他程序占用，会报错并中止，不会误复用其他进程
2. 打开 Chrome / Edge 直接访问 `https://www.google.com` 即可。
3. 不用时双击 `stop-proxy.bat`：仅关闭指向 `127.0.0.1:7890` 的系统代理，并只停止本项目 `bin\mihomo.exe` 启动的进程（不会影响其他 Clash/Mihomo 客户端）。

## 可选：开机自启

- 双击 `install-autostart.bat`：在当前用户「启动」文件夹创建 `LocalProxy-Mihomo.lnk`，登录后自动执行 `start-proxy.ps1`（无窗口运行）。
- 双击 `uninstall-autostart.bat`：删除该快捷方式。

## 节点失效时如何更新

双击 `tools/update-config.bat` 即可自动完成更新：

1. 使用本机当前日期访问 `https://v2ray-clash.github.io/newly-discovered-nodes/index.html?date=YYYY-MM-DD`。
2. 按页面中的 `xcblog-clash-box`、`xcblog-v2ray-box`、`xcblog-singbox-box` 对应规则生成订阅链接。
3. 将 Clash YAML、V2Ray TXT 和 Sing-box JSON 下载到 `node/YYYY-MM-DD/`（返回 `error code: xxx` 之类的错误页会自动跳过）。
4. 逐个启动 Mihomo 测试每份 Clash YAML 是否能通过代理访问 Google（同时兼容 `- name:` 单行与 `-` 换行 `name:` 两种订阅格式）。
5. 合并可用订阅时按节点端点去重（类型、服务器、端口、认证信息、传输方式及 TLS/SNI/路径等参数相同视为同一节点），重名节点自动追加 ` (2)` 等后缀。
6. 对合并后的每个节点逐节点测速：依次测试 Google `generate_204` 和 YouTube 静态资源，单目标超时 5000ms，延迟须大于 0 且不超过 5000ms，只保留两个目标都通过的节点。
7. 用通过测速的节点重新生成精简的 `config.yaml`，经 `mihomo -t` 校验后再覆盖写入；若没有可用订阅或测速无任何节点通过，则保留现有配置并报错退出。
8. 更新成功后，如果检测到代理正在运行，会自动调用 `start-proxy.ps1` 重启代理使新节点立即生效；若代理未运行，手动执行 `start-proxy.bat` 即可。

也可以指定日期或用 npm 脚本运行：

```powershell
node tools/update-discovered-nodes.js 2026-12-17
npm run update-nodes
```

### 手动指定订阅源生成配置（旧方式）

`tools/build-config.js` 适合手动指定一份 Clash 订阅 YAML（本地文件或 http(s) 地址）：

```powershell
node tools/build-config.js tools/source-url.txt
node tools/build-config.js https://example.com/sub.yaml
npm run build-config
```

不传参数时默认读取 `tools/source-url.txt` 中第一条非注释行。该文件仅由 `build-config.js` 使用，日常节点更新请用 `tools/update-config.bat`。

## 配置说明

- 混合端口：`127.0.0.1:7890`（HTTP/SOCKS5 共用，仅监听本机）
- 外部控制 API：`127.0.0.1:9090`（用于查看状态/切换节点，可用 Clash 客户端或 dashboard 访问）
- DNS：使用国内 `223.5.5.5` / `119.29.29.29` + fake-ip，不依赖 geosite/geoip 数据库，首次启动无需下载额外文件
- 分流规则：`DOMAIN-KEYWORD,google`、`googleapis.com`、`gstatic.com`、`googleusercontent.com`、`ggpht.com`、`googlevideo.com`、`gmail.com`、`youtube.com`、`youtu.be`，以及 ChatGPT/OpenAI 相关的 `chatgpt.com`、`openai.com`、`oaistatic.com`、`oaiusercontent.com`、`chat.com` 走代理，其余 `MATCH,DIRECT` 直连
- 主分组是「🚀 节点选择」，默认选中「♻️ 自动选择」（url-test，自动测速选延迟最低节点）；想指定节点可在 Clash 客户端/API（127.0.0.1:9090）中修改，或直接编辑 `config.yaml`

## 注意事项

- 免费节点来自公开网络爬取，稳定性、隐私和安全性无保障，不要用于登录敏感账号或传输机密数据；如遇全部节点失效，请更新订阅或改用自建/付费代理。
- 若系统里还装着谷歌访问助手（GoogleHelper）扩展，请先在 `chrome://extensions` 禁用或移除，避免它通过 `chrome.proxy` 覆盖系统代理。
- 启动脚本只修改当前用户的 IE/WinINet 系统代理（Chrome/Edge 默认使用系统代理），不会修改管理员级 WinHTTP 代理。
- 系统代理的绕过列表为 `<local>;localhost;127.0.0.1;bestwehotel.net;*.bestwehotel.net`：内网 bestwehotel.net 域名由浏览器直连、走本机内网 DNS，不经过 Mihomo；如还有其他内网域名，可在 `start-proxy.ps1` 的 `$bypass` 中继续追加。
- 启动日志写在 `data/mihomo.log` / `data/mihomo-error.log`，启动失败时会自动显示末尾几行便于排查。
