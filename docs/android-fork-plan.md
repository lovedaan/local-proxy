# 安卓 App fork 改造执行方案（GitHub 项目选型 + 步骤）

> 前提：自用、不上架、4G/Wi-Fi 都要能直连、接受开源。
> 结论：**fork `MetaCubeX/ClashMetaForAndroid`（CMFA）做轻改造**，不要从零写。
> 调研日期：2026-12-22。

---

## 1. GitHub 候选项目（已逐个核实，数据取 GitHub API）

| 项目 | 语言 | ★ | 许可 | 最近提交 | 适合作底座？ |
|---|---|---|---|---|---|
| **MetaCubeX/ClashMetaForAndroid** | Kotlin | 52.0k | GPL-3.0 | 2026-12-22 | ✅ **首选**。mihomo 内核做 submodule 内嵌，TUN/DNS/分应用/开机自启全都现成，配置与你现有 YAML 100% 兼容 |
| concord-net/FlClash（原 chen08209 仓库已迁移） | Dart/Flutter | 72.2k | GPL-3.0 | 2026-12-20 | ⭕ 备选。双端（含 Windows），但 Flutter 栈与你 Vue 背景不同，且改内置配置比 CMFA 绕 |
| KaringX/clashmi | Dart | 11.3k | GPL-3.0 | 2026-12-21 | ⭕ 多端，Flutter，同上 |
| hiddify/hiddify-app | Dart | 35.3k | GPL-3.0 | 2026-12-21 | ⭕ sing-box 内核，配置要重写 |
| 2dust/v2rayNG | Kotlin | 68.2k | GPL-3.0 | 2026-12-18 | ⭕ Xray 内核，不支持 Clash 分组模型，配置要转换 |
| SagerNet/sing-box-for-android | Kotlin | 1.5k | 自定义（NOASSERTION，需看 LICENSE） | 2026-12-21 | ⭕ 官方极简客户端，**当 VpnService+libbox 集成的参考代码**最有价值 |
| WhiteDNS/WhiteVPN | Kotlin | 432 | GPL-3.0 | 2026-12-02 | ⭕ mihomo 内核，UI 现代，但体量小、跟随上游能力弱 |
| MatsuriDayo/NekoBoxForAndroid | Kotlin | 23.8k | 自定义 | 2026-02-09 | ❌ 已归档（archived） |
| xuhaoyang/ClashForAndroid | Java | 3.0k | GPL-3.0 | 2023-11（停更） | ❌ 原版 Clash 内核，已停更 |

**为什么选 CMFA：**

1. 内核集成这道最难的题它已经做完了：`core/src/foss/golang/clash` 是 mihomo 的 git submodule，Gradle 里直接把 Go 源码编进 APK，不需要你自己写 gomobile/JNI 桥。
2. 你现有 `config.yaml` 不用改协议、不用转格式，加个 `tun:` 段就能用。
3. 4G + Wi-Fi 通吃的关键能力（VpnService 全局 TUN、fake-ip DNS、分应用代理、Always-on VPN）都是现成的设置项。
4. 仓库自带 `release.keystore` 和三套 GitHub Actions 构建流（`build-release.yaml`：JDK 21 + Go 1.26 + `git submodule update --init --recursive` + `./gradlew app:assembleMetaRelease`），fork 后不装 Go/NDK 也能出包。
5. 活跃：最近提交就在今天，node 内核能跟上游同步（免费节点场景下，内核/协议更新很重要）。

---

## 2. 改造分四级：先做 L0，再决定要不要往上升

| 级别 | 做什么 | 改动 | 用工 | 结果 |
|---|---|---|---|---|
| **L0** | 不改代码：官方 APK + 托管订阅 URL | 0 行 | 10 分钟 | 手机上能用，但每次要手动导入/更新 |
| **L1** | 换皮：包名、应用名、图标 | 3–5 处 | 0.5–1 天 | 装上是"自己的 App"，打开仍需导入配置 |
| **L2** | 内置默认配置 + 首次启动引导 | 50–150 行 Kotlin | 1–2 天 | 装完即用：打开 → 授权 VPN → 开关 |
| **L3** | 精简首页（只留开关/节点/延迟/流量） | Compose UI 改动 | 3–7 天 | 体验像"一键加速"App |
| L4 | 深度定制（多订阅源、一键测速、日志导出） | 较多 | 2 周+ | 一般没必要 |

**给你的建议：L0 验证节点 → L1+L2 出成品。** L3 视审美需求再说，L4 不值得（CMFA 的设置页本来就够用）。

---

## 3. L0：先不动代码（今天就能做）

1. 手机装 CMFA 官方 arm64 APK（v2.11.38，2026-12-12，从 GitHub Releases 下 `cmfa-2.11.38-meta-arm64-v8a-release.apk`）。
2. 把现在的 `config.yaml` 处理成手机版（关键差异只有这几处）：

```yaml
# 保留原有 mixed-port / dns(fake-ip) / proxies / proxy-groups / rules
tun:
  enable: true
  stack: gvisor
  auto-route: true
  auto-detect-interface: true
  dns-hijack:
    - any:53
  inet4-address: 172.19.0.1/30     # 必须与 fake-ip-range 198.18.0.1/16 错开

rules:
  # 放在 MATCH 之前，保证内网/局域网不走代理
  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve
  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve
  - DOMAIN-SUFFIX,bestwehotel.net,DIRECT
  # …原有 google / openai 规则…
  - MATCH,DIRECT
```

3. CMFA 里"配置 → 新建 → 从文件导入"，选中 yaml；开开关；Chrome 打开 google.com 验证。
4. 顺手验证：锁屏 30 分钟、切 4G、切 Wi-Fi、开微信/银行 App、连公司 Wi-Fi 开内网 OA。

> 这一步的结果决定后面所有投入：节点在移动网络下不行，改 App 也没用。

---

## 4. L1：换皮（包名 / 名称 / 图标）

```bash
# 1) fork 到自己的 GitHub 账号，再拉下来（必须带 --recursive，否则内核源码缺失）
git clone --recursive https://github.com/<你的账号>/ClashMetaForAndroid.git
cd ClashMetaForAndroid
git submodule update --init --recursive --force
```

必改项：

| 文件 | 改什么 | 说明 |
|---|---|---|
| `app/build.gradle.kts` | `applicationId = "com.你的域名.localproxy"` | **必须改**，否则与官方版签名冲突、无法覆盖安装 |
| `app/src/main/res/values/strings.xml` | `app_name` | 桌面显示名 |
| `app/src/main/res/mipmap-*/ic_launcher.webp` 等 | 应用图标 | 用 Android Studio Image Asset 生成一套最省事 |
| `app/src/main/res/values/colors.xml` / theme | 主色（可选） | L3 再动 |
| `release.keystore` + `signing.properties` | 换成自己的签名 | 见下 |

签名：仓库自带 `release.keystore` 是上游发布用的，自用可以直接沿用，但**建议换成自己的**，否则以后想装官方版会被签名冲突卡住。

```bash
keytool -genkeypair -v -keystore my.keystore -alias localproxy \
  -keyalg RSA -keysize 2048 -validity 10000
```

`signing.properties` 写入 `keystore.password` / `key.alias` / `key.password`（CMFA 的 workflow 就是这么传的）。

构建（二选一）：

- **本地**：JDK 21 + Android SDK + NDK + Go 1.26，然后 `./gradlew app:assembleMetaRelease`；产物在 `app/build/outputs/apk/meta/release/`。Windows 上注意开启长路径、避免路径带空格，Go 交叉编译最容易在这卡住。
- **云端（推荐）**：push 到自己的 fork → GitHub Actions 跑自带 `build-release.yaml` → 直接下 APK。不用在本机装 Go/NDK，这条最省事。

装到手机：`adb install -r app-meta-arm64-v8a-release.apk`。

---

## 5. L2：内置默认配置，装完即用

目标：第一次打开就有可用配置，不用手动导入文件。

两种实现，按省事程度排序：

**方案 A（推荐，改动最小）**：内置配置 + 首次启动自动导入

1. 把手机版 `config.yaml` 放进 `app/src/main/assets/default-config.yaml`。
2. 在 App 启动入口（`MainActivity` 或 `App.kt` 的初始化处）加一段逻辑：
   - 判断应用私有目录里是否已有 profile；
   - 没有则把 assets 的 yaml 复制到 profile 目录，写入配置列表并设为当前项；
   - 已有则跳过。
3. 复用 CMFA 现有的 profile 存储/解析代码（`design` 与 `app` 模块里已有现成的 Profile 序列化与校验），不要自己另造一套存储。

**方案 B（更稳，零风险）**：内置订阅 URL + 一键导入引导

- 只把"订阅地址"内置到常量，首页放一个"导入配置"按钮，调 CMFA 已有的导入逻辑。
- 好处：不碰 profile 存储内部实现，升级上游时几乎不会冲突；坏处：用户（你自己）多点一次。

**开箱体验补两件事：**

- 引导"始终开启的 VPN"（系统设置 → VPN → 齿轮 → 始终开启 + 阻止无 VPN 连接），这样开机自动连、断线不泄漏。
- 国产 ROM 加白名单（自启动 + 电池不优化），否则锁屏后被杀。

---

## 6. 节点更新链路（复用现有 PC 脚本，不移植到手机）

```
PC: tools/update-discovered-nodes.js
    抓订阅 → 端点去重 → 逐节点测速（Google 204 + YouTube）→ 生成精简 config.yaml
        ↓
上传：GitHub Gist（公开）或对象存储/Worker（随机路径当 token）
        ↓
手机 CMFA：配置 → 订阅 URL → 定时更新（默认 24h，可手动）
        ↓
失败兜底：CMFA 保留上一份可用配置（与 PC 脚本"无可用节点则保留旧配置"策略一致）
```

注意点：

- Gist 的 raw 地址可以加 `?t=时间戳` 绕缓存。
- 私密 Gist 的 raw 需要 token，CMFA 未必支持自定义 header → 用公开 Gist 最省事；节点本身就来自公开源，泄漏面没有实质增加。
- 手机端不需要 Node，也不需要跑测速脚本：内核的 url-test 组自己会测速选最优节点。

---

## 7. 排期与验收

| 阶段 | 内容 | 工时 | 验收 |
|---|---|---|---|
| D1 | L0：移植 config、装官方 APK 验证 | 0.5 天 | 4G + Wi-Fi 下 Chrome 能搜 Google、YouTube 能播、chatgpt.com 可达；微信/银行正常 |
| D2 | L1：换包名/名称/图标，跑通构建出 APK | 0.5–1 天 | 手机上装的是自己的 App，开关能用 |
| D3 | L2：内置配置 + 首启引导 + Always-on | 1–2 天 | 卸载重装后，打开 → 授权 → 开关，3 步可用 |
| D4 | 更新链路：Gist 订阅 + 定时更新 | 0.5 天 | PC 一条命令更新节点，手机端自动生效 |
| D5（可选） | L3：精简首页 UI | 3–7 天 | 只有开关/节点/延迟/流量四个模块 |

总计：**3–4 天出可用成品**（不含可选 UI）。

---

## 8. 已知坑（按踩坑概率排序）

1. **忘记 `--recursive`**：`core/src/foss/golang/clash` 是 submodule，缺了会编译失败，报错还很不直观。
2. **Go/NDK 环境**：本地构建最容易死在 Go 交叉编译和 NDK 版本上。优先用 GitHub Actions 出包。
3. **包名没改**：和官方版签名不同，装不上或装成两个图标。
4. **TUN 网段与 fake-ip 撞**：现象是"显示已连接但全部超时"，把 `inet4-address` 改成 `172.19.0.1/30` 之类与 `198.18.0.1/16` 不重叠的网段。
5. **内网/局域网被代理**：一定要把私有 IP 段和 `bestwehotel.net` 放在 `MATCH` 前面直连（这正是 PC 版踩过的坑）。
6. **国产 ROM 杀后台**：必须引导加白名单，否则用一会儿就断。
7. **私人 DNS**：Android 开启"私人 DNS"时可能影响解析路径，App 内检测到就提示关闭。
8. **跟随上游**：定期 `git remote add upstream https://github.com/MetaCubeX/ClashMetaForAndroid` + rebase，别让内核停在旧版本（协议和风控都在变）。

---

## 9. 一句话总结

不用从零开发。**fork CMFA，改 `applicationId` + 应用名 + 图标，把 config 塞进 assets 做首启导入，用 GitHub Actions 出 APK，订阅走 Gist 自动更新**——3–4 天能有一个"自用、4G/Wi-Fi 都能用、装完即用"的安卓 App。
