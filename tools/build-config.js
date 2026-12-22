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
const {
  extractSections,
  extractMainGroup,
  splitProxyBlocks,
  makeHeader,
  makeRules
} = require('./update-discovered-nodes.js');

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

function checkSubscriptionText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('订阅内容为空');
  if (/^error code:\s*\d+/i.test(trimmed)) throw new Error('订阅返回错误页: ' + trimmed.slice(0, 80));
  return text;
}

async function loadSource(arg) {
  const source = arg || readSourceUrl();
  if (!source) throw new Error('未提供订阅地址，且 tools/source-url.txt 为空');
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, {
      headers: { 'User-Agent': 'local-proxy-builder' },
      redirect: 'follow'
    });
    if (!res.ok) throw new Error('下载订阅失败 HTTP ' + res.status);
    return { text: checkSubscriptionText(await res.text()), source: source };
  }
  const local = path.resolve(process.cwd(), source);
  if (!fs.existsSync(local)) throw new Error('文件不存在: ' + local);
  return { text: checkSubscriptionText(fs.readFileSync(local, 'utf8')), source: local };
}

function buildConfig(src) {
  const section = extractSections(src);
  const mainGroup = extractMainGroup(section.groupText);
  const blocks = splitProxyBlocks(section.proxyText);
  if (!blocks.length) throw new Error('订阅中没有解析到任何节点');

  const text = makeHeader(7890, 9090, '# 由 tools/build-config.js 自动生成，请勿手动修改；更新节点请运行 tools/update-config.bat')
    + 'proxies:\n' + blocks.map(block => block.text).join('\n')
    + '\n\n' + section.groupText
    + '\n\n' + makeRules(mainGroup);

  return { text: text, mainGroup: mainGroup, count: blocks.length };
}

if (require.main === module) {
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
}

module.exports = { buildConfig, loadSource };
