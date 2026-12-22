# 安卓 App 调研方案（基于现有 local-proxy）

> 目标：在安卓手机上做一个 App，开启后手机能访问 Google（含 YouTube / ChatGPT 等同一批域名）。
> 本文只做调研与选型，不写业务代码。调研日期：2026-12-22。

## 0. 决策更新（2026-12-22 已确认）

- 用途：**自己用，不上架** → 合规路线确定为"侧载自用"，第 7 节的商店限制不再阻塞。
- 网络场景：**4G 和连路由器 Wi-Fi 都要能用** → 必须手机端独立跑内核 + VpnService 全局接管，R1b（借 PC 出口）只能当兜底。
- 许可：**接受开源** → 可直接 fork 现成 GPL 项目。
- 结论收敛：**走 R2，fork ClashMetaForAndroid（CMFA）做轻改造**。具体执行见 `docs/android-fork-plan.md`。

> 许可更正：**mihomo 内核本身是 MIT**（Copyright 2023 KT，宽松许可，可闭源集成）；**CMFA 客户端是 GPL-3.0**。所以"fork CMFA"带 GPL 义务，"自己写 App + 集成 mihomo（MIT）"不带。自用不分发时两者都没有实际约束。

---

## 1. 结论先行

安卓和 Windows 的差别不在"代理规则"，而在**流量接管方式**：Windows 靠改系统代理（只对遵守系统代理的 App 生效，本质是 HTTP 代理），安卓要让 Chrome 和任意 App 都走代理，唯一不需要 root 的正规做法是 **VpnService（TUN 虚拟网卡）**，把内核作为"本地出口"接管全部流量。

因此建议按"先验证、再定方案"三段推进：

| 阶段 | 做什么 | 投入 | 目的 |
|---|---|---|---|
| P0 验证 | 手机装现成开源客户端（CMFA），导入移植版 config | 0.5 天，0 代码 | 证明现有节点在移动网络下可用、规则可用 |
| P1 最小闭环 | PC 定时生成 config → 托管成订阅 → 手机订阅更新 | 2–3 天 | 不写 App 也能长期日常使用 |
| P2 自研 App | fork CMFA 定制 / Kotlin+VpnService+sing-box | 3 周 / 6–8 周 | 才是"自己的 App" |

**推荐**：先做 P0，再做 P1 满足日常使用；确认"必须是自己独立 App"后，走 **P2-A（fork CMFA）**，而不是从零自研内核集成。

---

## 2. 现状盘点：哪些资产能复用

| 现有资产 | 安卓可复用性 | 说明 |
|---|---|---|
| `bin/mihomo.exe` | ⚠️ 不能直接用 | 需换 arm64 内核；且移动端不能像桌面那样跑子进程（见 4.2） |
| `config.yaml`（43 节点、9 个分组、域名分流规则） | ✅ 主体可复用 | 需补 `tun:` 段、私有网段/内网直连规则、DNS 与 TUN 网段错开（见 4.1） |
| `tools/update-discovered-nodes.js`（抓订阅、去重、逐节点测速、生成配置） | ❌ 手机跑不了 | 依赖 Node + 执行 `mihomo` 二进制做测速；逻辑保留在 PC/服务端即可 |
| 测速思路（Google 204 + YouTube 双目标） | ✅ 思路可复用 | App 内改成调内核 REST `GET /group/{name}/delay`，不需要移植 JS |
| `start-proxy.ps1` 写系统代理 | ❌ 不适用 | 安卓对应 VpnService，不是改注册表 |
| 内网 `bestwehotel.net` 绕过 | ✅ 思路可复用 | 安卓换成 `DOMAIN-SUFFIX,bestwehotel.net,DIRECT` + 私有 IP-CIDR 直连 |

节点协议分布（当前 config）：http 28、ss 2、trojan 1、vless 1 —— 全是主流协议，主流内核都支持，不构成选型障碍。

---

## 3. 安卓端"接管流量"的四种方式

| 方式 | 覆盖范围 | 是否需要 root | 用户操作 | 结论 |
|---|---|---|---|---|
| **VpnService + TUN** | 全部 App（可选分应用） | 否 | 首次授权一次，之后一键开关 | ✅ 唯一推荐 |
| 手动 Wi-Fi 代理 | 仅 Wi-Fi，且只有部分 App 遵守 | 否 | 每次换网络都要重设 | 仅作兜底/调试 |
| 浏览器内代理设置 | 仅 Firefox 类浏览器 | 否 | 浏览器内配置 | 仅调试 |
| root + iptables 透明代理 | 全局 | 是 | 刷机/Magisk | ❌ 门槛过高 |

结论：产品形态就是"一个 VpnService 前台服务 + 一个内核 + 一个开关界面"。VpnService 建立虚拟网卡后，内核（mihomo / sing-box）在里面做规则分流，只有命中的域名走远程节点，其余照常直连——和你 Windows 上"只代理 Google 系"的思路完全一致。

---

## 4. 关键技术点与坑（PoC 必须逐条验证）

### 4.1 config 移植到安卓

需要新增/修改的段：

```yaml
tun:
  enable: true
  stack: gvisor          # 或 system，兼容性优先 gvisor
  auto-route: true
  auto-detect-interface: true
  dns-hijack:
    - any:53
  # inet4-address 注意不要和 dns.fake-ip-range 网段冲突
```

必须注意：

1. **网段冲突**：`dns.fake-ip-range: 198.18.0.1/16`，VpnService 分配的 TUN 地址要错开（例如 `172.19.0.1/30`），否则 fake-ip 和虚拟网卡地址打架，表现为"能连上但全部超时"。
2. **DNS**：安卓的"私人 DNS（Private DNS）"开启时会绕过部分 DNS 路径，需在 App 内检测并提示关闭，或明确走 fake-ip + `dns-hijack`。
3. **IPv6**：现有 `ipv6: false`，VpnService 也不要添加 IPv6 路由，否则部分 IPv6-only 场景会泄漏/卡死。
4. **本机回环**：VpnService 必须对自己 App 的包名 `addDisallowedApplication`，否则内核的出站连接被自己再抓一遍，形成环路。
5. **内网直连**：补 `IP-CIDR,10.0.0.0/8,DIRECT`、`172.16.0.0/12`、`192.168.0.0/16`、`DOMAIN-SUFFIX,bestwehotel.net,DIRECT`，否则连公司 Wi-Fi 时 OA/内网系统打不开（这是 Windows 版踩过的同一个坑）。
6. **QUIC/UDP**：现有节点多数是 http 型且 `udp: true`，但免费节点 UDP 转发质量参差。YouTube 走 QUIC 会偶发卡顿，必要时对 `googlevideo.com` 加 `disable-quic` 或强制 TCP。

### 4.2 内核怎么进 App（最容易低估的部分）

安卓上内核有两种形态，选错了会直接卡死：

- **库形态（推荐）**：把内核编成 `.so`/`.aar`，在 App 进程内加载，VpnService 把 TUN fd 交给它。
- **子进程形态（不推荐）**：像桌面那样 `exec` 一个二进制。**Android 10 起禁止从不小于可写的应用目录 `execve()`（W^X 机制）**，只能靠降 `targetSdk` 或把二进制塞进 native lib 目录绕过，容易被系统查杀、也过不了安全审核。

内核选型对比：

| 内核 | 安卓封装成熟度 | 与现有 config 兼容 | 许可 |
|---|---|---|---|
| **mihomo**（现用） | 官方无现成 Android AAR；需自己用 gomobile/c-shared 编（CMFA 把 mihomo 作为 git submodule 编译，完整流程可直接复用） | 100%（就是同一份 YAML） | **MIT**（内核） |
| **sing-box** | 官方提供 `libbox.aar`（gomobile），专为 VpnService 集成设计 | 需把 Clash YAML 转 sing-box JSON（节点协议都支持，规则/分组要重写或走 subconverter） | GPL 系（集成前核对 LICENSE 与例外条款） |
| **Xray-core** | 有 `libv2ray.aar`（v2rayNG 在用） | 需转换配置；不支持 Clash 的分组模型 | MPL-2.0 |

> 现实取舍：**要"配置零改动"，就用 mihomo（fork CMFA）；要"集成最省事"，就用 sing-box（重写配置）**。二者都不能两全。

### 4.3 保活与体验

- 前台服务 + 常驻通知（Android 13+ 需 `POST_NOTIFICATIONS`）；Android 14+ 要声明前台服务类型。
- 国产 ROM（小米/华为/OPPO/vivo）会杀后台，必须引导用户加"电池白名单/自启动"。
- 支持系统级"始终开启的 VPN（Always-on VPN）"+"阻止无 VPN 连接"，这样开机即连、断线不泄漏。
- 分应用代理：`addAllowedApplication` / `addDisallowedApplication`（需要 `QUERY_ALL_PACKAGES`），实用价值高（比如银行 App 不走代理）。
- 电量：内核常驻 + 频繁测速是主要耗电来源，测速间隔不要太短（≥5 分钟或手动触发）。

### 4.4 权限清单

`BIND_VPN_SERVICE`（服务声明）、`FOREGROUND_SERVICE` + 类型、`POST_NOTIFICATIONS`、`QUERY_ALL_PACKAGES`（分应用代理）、`RECEIVE_BOOT_COMPLETED`（自启，可配合 Always-on VPN 免掉）。

---

## 5. 五条落地路线对比

| 路线 | 做法 | 开发量 | 周期 | 风险 | 适用 |
|---|---|---|---|---|---|
| **R0 现成客户端** | 手机装 Clash Meta for Android（CMFA，mihomo 内核，仍在维护，v2.11.38）导入移植版 config | 0 | 0.5 天 | 无 | ✅ 先做，验证节点可用性 |
| **R1 订阅托管** | PC 上现有脚本定时跑 → 生成 config → 推到 Gist/对象存储 → 手机订阅 URL，CMFA 定时更新 | 脚本改造 | 2–3 天 | 低 | ✅ 自用长期方案，性价比最高 |
| **R2 fork CMFA** | 拉 CMFA 源码，改包名/图标/UI/默认配置，复用其 mihomo 构建链，出自己签名的 APK | 中 | 2–4 周 | 中（Go/NDK 构建环境、GPL 开源义务） | ✅ 要"自己的 App"时首选 |
| **R3 自研 + sing-box** | Kotlin/Compose + VpnService + `libbox.aar`，自己写配置转换、订阅、测速、UI | 大 | 6–8 周 | 中高（协议转换、规则语义差异） | 想完全自主、能接受重写配置 |
| **R4 自研 + mihomo 库** | 自己做 gomobile/c-shared 封装 + JNI 桥 + VpnService | 很大 | 8 周+ | 高（内核封装、ABI、稳定性全靠自己） | ❌ 不建议 |
| R5 子进程 sidecar | 把 mihomo 二进制打包，App 里 exec | 中 | 2–3 周 | 很高（Android 10+ W^X，易被杀） | ❌ 不建议 |

补充一条**低成本替代方案（R1b）**：不在手机跑内核，PC 上 `allow-lan: true` 开 7890，手机在同一 Wi-Fi 下把代理指向 PC 的内网 IP。零开发、当天可用；缺点是 PC 必须开机、只能同网段、4G 下不可用。适合过渡和排障对照。

---

## 6. 若自研：推荐架构（R2/R3 通用）

```
┌────────────────────────── App 进程 ──────────────────────────┐
│  UI (Compose)                                                │
│   ├── 开关 / 状态 / 当前节点 / 上下行流量                     │
│   ├── 订阅管理（URL、更新、多配置切换）                       │
│   └── 设置（分应用、开机自启、日志级别）                      │
│                                                              │
│  VpnService（前台服务）                                       │
│   ├── Builder: addAddress / addRoute / addDnsServer           │
│   │           addDisallowedApplication(自身包名)              │
│   ├── establish() → TUN fd ──► 内核（库形态）                 │
│   └── 通知栏常驻 + 流量统计                                   │
│                                                              │
│  Core Bridge（JNI / Libbox）                                  │
│   ├── start(config) / stop() / reload(config)                 │
│   └── REST 本地控制口 127.0.0.1:9090（组切换、延迟测速、日志）  │
└──────────────────────────────────────────────────────────────┘
        │ TUN
        ▼
  规则匹配（google/openai 域名 → 代理组；私网/内网 → DIRECT；其余 → DIRECT）
        │
        ▼
  远程节点（免费订阅 / 自建）→ 目标站点
```

配置下发链路（复用现有 PC 脚本，避免把 JS 移植到手机）：

```
PC: update-discovered-nodes.js（抓订阅→去重→逐节点测速→生成精简 config）
        ↓ 上传
Gist / 对象存储 / 自建 HTTP（带 token）
        ↓ App 拉取（手动或每 12h）
手机: 校验（YAML 结构 + 至少 N 个节点）→ 写入本地 → 内核热重载
失败: 保留上一份可用配置（和现在 PC 上"测速无节点则保留旧配置"的策略一致）
```

App 内"一键测速"直接调内核 `GET /group/{name}/delay?url=...&timeout=5000`，不需要重写测速逻辑。

---

## 7. 合规与分发（决定产品形态，必须提前定）

1. **国内应用商店上不了**：vivo 开放平台审核规范明确把"非法 VPN、翻墙、境外媒体等产品"列入暂不收录；其他家审核口径类似。想上架国内商店，此路基本不通。
2. **Google Play** 对 VpnService 有专门政策：只能用于 VPN 核心功能（或家长控制/企业/安全/远程访问等例外），用于规避访问限制的用途有被拒风险。
3. **现实做法**：自用侧载（`adb install` 或本地 APK 安装），不对外分发、不做商店上架、不打包成"翻墙工具"传播。
4. **开源义务**：**CMFA 是 GPL-3.0**，fork 后自用不受约束，但一旦对外分发就必须开源（含修改）。**mihomo 内核是 MIT**，可以闭源集成。sing-box 也是 GPL 系，集成前核对 LICENSE 与例外条款。
5. **节点本身的风险**：当前节点全部来自公开网络爬取的免费订阅，稳定性、隐私、安全都无保障。手机上会登录微信、银行、邮箱等敏感账号，建议：默认只代理 Google/OpenAI 域名（现有规则已经是这样，保持不要改成全局），敏感 App 用分应用代理排除，绝不走免费节点登录重要账号。
6. **稳定性预期**：免费节点在移动网络下的存活率明显低于宽带，日常体验大概率是"今天能用、明天要更新"。若追求稳定，**自建节点（境外 VPS + sing-box/hysteria2，约 $3–5/月）** 是唯一可靠解，且不涉及免费节点的合规与隐私问题。

---

## 8. PoC 验证清单（建议按顺序做，每步都有明确验收）

| 步骤 | 内容 | 验收标准 | 预计 |
|---|---|---|---|
| P0-1 | 生成安卓版 config（加 `tun:`、私网直连、内网域名直连，网段错开） | `mihomo -t` 校验通过 | 2h |
| P0-2 | 手机装 CMFA，导入该 config，开启 | Chrome 打开 `google.com` 能搜索、YouTube 能播放、`chatgpt.com` 可达 | 2h |
| P0-3 | 断网/切 4G/切 Wi-Fi、锁屏 30 分钟 | 连接不中断或自动恢复；无 DNS 泄漏（访问 `1.1.1.1/help` 核对出口） | 0.5 天 |
| P0-4 | 国产 App 回归 | 微信、支付宝、淘宝、银行 App 正常；公司 Wi-Fi 下内网 OA 正常 | 0.5 天 |
| P1 | PC 生成 → Gist 托管 → 手机订阅更新 → 内核热重载 | 一条命令更新节点，手机端 1 分钟内生效 | 2–3 天 |
| P2 | fork CMFA：改包名/名称/图标/默认配置，出签名 APK | 安装后开箱即用（无需手动导入配置） | 2–4 周 |
| P3 | 产品化：分应用代理、一键测速、订阅多配置、日志导出、开机自启 | 日常可替代 CMFA | 1–2 周 |

**P0 是最关键的一步**：如果现有免费节点在手机 4G 下大面积不可用，那么自研 App 做出来也一样不好用，问题不在客户端而在节点源。这一步必须在写任何安卓代码之前完成。

---

## 9. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 免费节点大面积失效 | 手机端完全不可用 | 保留上一份可用配置；多订阅源；长期考虑自建节点 |
| fake-ip 与 TUN 网段/私有 DNS 冲突 | 连上但全超时，最难排查 | 网段规划 + 先小范围验证 + 保留详细日志 |
| 国产 ROM 杀后台 | 频繁断连 | 前台服务 + 电池白名单引导 + Always-on VPN |
| 内核编译环境（Go/NDK/gomobile） | 构建卡住数天 | fork CMFA 直接复用其构建脚本与 CI；不要从零封装 |
| Android 10+ W^X | 子进程方案不可行 | 只走库形态 |
| 商店审核 / 分发合规 | 无法上架 | 自用侧载，不分发 |
| GPL 传染 | 不能闭源分发 | 只自用，或按 GPL 开源 |
| 你的技术栈是前端（Vue/Taro） | 安卓原生 + Go 构建是新领域 | 优先 R1（零安卓开发）；自研时选 R2 复用成熟工程，而不是从零起 |

---

## 10. 待确认的三件事（定了就能出详细技术方案和排期）

1. **只自己用，还是要给别人用/上架？** —— 决定合规路线（自用侧载 vs 直接放弃分发）。
2. **手机要独立联网（4G 下也能用），还是只在连着 PC/公司 Wi-Fi 时借用 PC 出口？** —— 前者必须 App 内置内核，后者零开发即可。
3. **能不能接受 GPL 开源（fork 后对外分发就要开源）？** —— 能接受 → R2 fork CMFA；不能接受 → 只能自研 R3，工作量和风险都上一个台阶。

另需确认：目标机型与最低 Android 版本、是否需要分应用代理、是否愿意为稳定性付费买 VPS 自建节点。
