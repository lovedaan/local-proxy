'use strict';
/*
 * 从 Clash Meta（Mihomo）订阅 YAML 生成简化版 config.yaml
 *
 * 用法：
 *   node build-config.js                 # 读取同目录 source-url.txt 中的地址
 *   node build-config.js <本地 yaml 路径>
 *   node build-config.js <http(s) 订阅地址>
 *
 * 生成结果：保留 proxies / proxy-groups，DNS 改为国内直连 DNS（不依赖 geosite/geoip 数据库），
 * 规则只让 Google 相关域名走代理，其他流量直连。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'config.yaml');
const SOURCE_URL_FILE = path.join(__dirname, 'source-url.txt');

function readSourceUrl() {
  if (!fs.existsSync(SOURCE_URL_FILE)) return '';
  const lines = fs.readFileSync(SOURCE_URL_FILE, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const s = line.trim();
    if (s && !s.startsWith('#')) return s;
  }
  return '';
}

async function loadSource(arg) {
  const source = arg || readSourceUrl();
  if (!source) throw new Error('未提供订阅地址，且 tools/source-url.txt 为空');
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { headers: { 'User-Agent': 'local-proxy-builder' } });
    if (!res.ok) throw new Error('下载订阅失败 HTTP ' + res.status);
    return { text: await res.text(), source: source };
  }
  const local = path.resolve(process.cwd(), source);
  if (!fs.existsSync(local)) throw new Error('文件不存在: ' + local);
  return { text: fs.readFileSync(local, 'utf8'), source: local };
}

function buildConfig(src) {
  const proxiesAt = src.search(/^proxies:/m);
  const groupsAt = src.search(/^proxy-groups:/m);
  if (proxiesAt < 0 || groupsAt < 0) throw new Error('订阅 YAML 缺少 proxies 或 proxy-groups 段');

  let end = src.length;
  for (const marker of [/^rule-providers:/m, /^rules:/m]) {
    const m = marker.exec(src);
    if (m && m.index > groupsAt) end = Math.min(end, m.index);
  }

  const body = src.slice(proxiesAt, end).trimEnd();
  const groupBlock = src.slice(groupsAt, end);
  const firstGroupMatch = groupBlock.match(/^\s*- name:\s*(.+)$/m);
  const mainGroup = firstGroupMatch ? firstGroupMatch[1].trim() : '节点选择';
  const proxySection = body.split(/^proxies:\s*$/m)[1] || '';
  const count = (proxySection.match(/^\s*-\s+type:/gm) || []).length;

  const header = [
    '# 由 tools/build-config.js 自动生成，请勿手动修改；更新节点请运行 tools/update-config.bat',
    'mixed-port: 7890',
    'allow-lan: false',
    'mode: rule',
    'log-level: info',
    'ipv6: false',
    'external-controller: 127.0.0.1:9090',
    'dns:',
    '  enable: true',
    '  ipv6: false',
    '  enhanced-mode: fake-ip',
    '  fake-ip-range: 198.18.0.1/16',
    '  default-nameserver:',
    '    - 223.5.5.5',
    '    - 119.29.29.29',
    '  proxy-server-nameserver:',
    '    - 223.5.5.5',
    '    - 119.29.29.29',
    '  nameserver:',
    '    - 223.5.5.5',
    '    - 119.29.29.29',
    ''
  ].join('\n');

  const rules = [
    'rules:',
    '  - DOMAIN-KEYWORD,google,' + mainGroup,
    '  - DOMAIN-SUFFIX,googleapis.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,gstatic.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,googleusercontent.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,ggpht.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,googlevideo.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,gmail.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,youtube.com,' + mainGroup,
    '  - DOMAIN-SUFFIX,youtu.be,' + mainGroup,
    '  - MATCH,DIRECT',
    ''
  ].join('\n');

  return { text: header + body + '\n\n' + rules, mainGroup: mainGroup, count: count };
}

(async function main() {
  try {
    const loaded = await loadSource(process.argv[2]);
    const built = buildConfig(loaded.text);
    fs.writeFileSync(OUT, built.text, 'utf8');
    console.log('节点来源: ' + loaded.source);
    console.log('节点数量: ' + built.count + '，主分组: ' + built.mainGroup);
    console.log('已生成: ' + OUT);
  } catch (e) {
    console.error('生成失败: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
})();
