'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'config.yaml');
const MIHOMO = path.join(ROOT, 'bin', 'mihomo.exe');
const NODE_DIR = path.join(ROOT, 'node');
const DISCOVERY_URL = 'https://v2ray-clash.github.io/newly-discovered-nodes/index.html';

function localDate(date) {
  const d = date || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return { y: String(y), m, day, text: `${y}-${m}-${day}` };
}

async function downloadText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'local-proxy-updater' },
    redirect: 'follow'
  });
  if (!res.ok) throw new Error(`下载失败 ${res.status}: ${url}`);
  return await res.text();
}

async function discoverLinks(dateText) {
  const pageUrl = `${DISCOVERY_URL}?date=${encodeURIComponent(dateText)}`;
  const html = await downloadText(pageUrl);
  const boxes = {
    clash: /class=["'][^"']*xcblog-clash-box[^"']*["']/i.test(html),
    v2ray: /class=["'][^"']*xcblog-v2ray-box[^"']*["']/i.test(html),
    singbox: /class=["'][^"']*xcblog-singbox-box[^"']*["']/i.test(html)
  };
  if (!boxes.clash && !boxes.v2ray && !boxes.singbox) {
    throw new Error('发现页中未找到 xcblog-clash-box / xcblog-v2ray-box / xcblog-singbox-box');
  }

  const d = dateText.split('-');
  if (d.length !== 3) throw new Error('日期格式错误，应为 YYYY-MM-DD');
  const links = [];
  if (boxes.clash) {
    for (let i = 0; i < 5; i++) {
      links.push(`https://node.freeclashnode.com/uploads/${d[0]}/${d[1]}/${i}-${d[0]}${d[1]}${d[2]}.yaml`);
    }
  }
  if (boxes.v2ray) {
    for (let i = 0; i < 5; i++) {
      links.push(`https://node.freeclashnode.com/uploads/${d[0]}/${d[1]}/${i}-${d[0]}${d[1]}${d[2]}.txt`);
    }
  }
  if (boxes.singbox) {
    links.push(`https://node.freeclashnode.com/uploads/${d[0]}/${d[1]}/${d[0]}${d[1]}${d[2]}.json`);
  }

  return { pageUrl, links };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function tcpOpen(host, port, timeoutMs) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function extractProxyNames(proxiesText) {
  const names = [];
  const re = /^\s*(?:-\s*)?name:\s*(.+)$/gm;
  let m;
  while ((m = re.exec(proxiesText)) !== null) names.push(m[1].trim().replace(/^["']|["']$/g, '').replace(/["']$/g, ''));
  return names;
}

function extractSections(src) {
  const proxiesAt = src.search(/^proxies:\s*$/m);
  const groupsAt = src.search(/^proxy-groups:\s*$/m);
  if (proxiesAt < 0 || groupsAt < 0) throw new Error('订阅缺少 proxies 或 proxy-groups');

  let end = src.length;
  for (const marker of [/^rule-providers:\s*$/m, /^rules:\s*$/m]) {
    const match = marker.exec(src);
    if (match && match.index > groupsAt) end = Math.min(end, match.index);
  }
  return {
    fullBody: src.slice(proxiesAt, end).trimEnd(),
    proxyText: src.slice(proxiesAt, groupsAt).trimEnd(),
    groupText: src.slice(groupsAt, end).trimEnd()
  };
}

function makeHeader(port, controllerPort) {
  return [
    '# 由 tools/update-discovered-nodes.js 自动生成，请勿手动修改',
    `mixed-port: ${port}`,
    'allow-lan: false',
    'mode: rule',
    'log-level: info',
    'ipv6: false',
    `external-controller: 127.0.0.1:${controllerPort}`,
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
}

function makeRules(mainGroup) {
  return [
    'rules:',
    `  - DOMAIN-KEYWORD,google,${mainGroup}`,
    `  - DOMAIN-SUFFIX,googleapis.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,gstatic.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,googleusercontent.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,ggpht.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,googlevideo.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,gmail.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,youtube.com,${mainGroup}`,
    `  - DOMAIN-SUFFIX,youtu.be,${mainGroup}`,
    '  - MATCH,DIRECT',
    ''
  ].join('\n');
}

async function testSubscription(yamlPath, index, workDir) {
  if (!fs.existsSync(MIHOMO)) throw new Error(`找不到 Mihomo 内核: ${MIHOMO}`);
  const src = fs.readFileSync(yamlPath, 'utf8');
  let sections;
  try {
    sections = extractSections(src);
  } catch (e) {
    console.log(`  无效订阅结构: ${e.message}`);
    return false;
  }

  const proxyNames = extractProxyNames(sections.proxyText);
  if (!proxyNames.length) {
    console.log('  无有效 proxy 节点');
    return false;
  }

  const port = 17890 + index;
  const controllerPort = 19090 + index;
  const tempDir = path.join(workDir, `_test-${index}`);
  fs.mkdirSync(tempDir, { recursive: true });
  const tempConfig = path.join(tempDir, 'config.yaml');
  fs.writeFileSync(tempConfig, makeHeader(port, controllerPort) + sections.fullBody + '\n\n' + makeRules(extractMainGroup(sections.groupText)), 'utf8');

  const child = spawn(MIHOMO, ['-d', tempDir, '-f', tempConfig], {
    cwd: ROOT,
    windowsHide: true,
    stdio: 'ignore'
  });

  try {
    let listening = false;
    for (let i = 0; i < 20; i++) {
      listening = await tcpOpen('127.0.0.1', port, 200);
      if (listening) break;
      await sleep(250);
    }
    if (!listening) {
      console.log('  Mihomo 未监听测试端口');
      return false;
    }

    const curl = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
    const result = spawnSync(curl, [
      '-x', `http://127.0.0.1:${port}`,
      '-sS', '-o', 'NUL', '-w', '%{http_code}',
      '--max-time', '15',
      'https://www.google.com/generate_204'
    ], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
    const code = String(result.stdout || '').trim();
    console.log(`  测试 HTTP 状态码: ${code || '无响应'}`);
    return code === '204' || code === '200';
  } finally {
    if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

function extractMainGroup(groupText) {
  const match = groupText.match(/^\s*- name:\s*(.+)$/m);
  return match ? match[1].trim().replace(/["']/g, '') : '节点选择';
}

function mergeUsableConfigs(yamlPaths) {
  const sections = yamlPaths.map(p => extractSections(fs.readFileSync(p, 'utf8')));
  const first = sections[0];
  const mainGroup = extractMainGroup(first.groupText);

  const seenNames = new Set();
  const proxyBlocks = [];
  for (let i = 0; i < sections.length; i++) {
    const names = extractProxyNames(sections[i].proxyText);
    const blockLines = sections[i].proxyText.split(/\r?\n/);
    const kept = [];
    let currentName = null;

    for (const line of blockLines) {
      const nameMatch = line.match(/^\s*(?:-\s*)?name:\s*(.+)$/);
      if (nameMatch) {
        currentName = nameMatch[1].trim().replace(/^["']|["']$/g, '');
        if (seenNames.has(currentName)) {
          currentName = null;
          continue;
        }
        seenNames.add(currentName);
      }
      if (nameMatch || currentName !== null) kept.push(line);
    }

    if (kept.length) proxyBlocks.push(kept.join('\n').trimEnd());
  }

  const mergedNames = Array.from(seenNames);
  const mergedProxyText = 'proxies:\n' + proxyBlocks
    .map(block => block.replace(/^proxies:\s*\n?/m, ''))
    .join('\n');

  let groupText = first.groupText;
  const insertMatch = groupText.match(/(\n\s*proxies:\s*\n)(?!\s*-)/);
  if (!insertMatch) {
    const firstGroupAt = groupText.search(/^\s*- name:\s*.+$/m);
    if (firstGroupAt >= 0) {
      const firstProxyAt = groupText.search(/^\s*proxies:\s*$/m);
      if (firstProxyAt >= 0) {
        const proxyLineEnd = groupText.indexOf('\n', firstProxyAt);
        if (proxyLineEnd >= 0) {
          const extra = mergedNames.map(name => `    - ${name}`).join('\n');
          groupText = groupText.slice(0, proxyLineEnd + 1) + extra + '\n' + groupText.slice(proxyLineEnd + 1);
        }
      }
    }
  }

  return makeHeader(7890, 9090) + mergedProxyText + '\n\n' + groupText + '\n\n' + makeRules(mainGroup);
}

(async function main() {
  try {
    const argDate = process.argv[2];
    const date = argDate && /^\d{4}-\d{2}-\d{2}$/.test(argDate)
      ? argDate
      : localDate().text;
    const dateDir = path.join(NODE_DIR, date);
    fs.mkdirSync(dateDir, { recursive: true });

    console.log(`发现页日期: ${date}`);
    const discovered = await discoverLinks(date);
    console.log(`发现页: ${discovered.pageUrl}`);

    const downloaded = [];
    for (const url of discovered.links) {
      const fileName = path.basename(new URL(url).pathname);
      const dest = path.join(dateDir, fileName);
      try {
        const text = await downloadText(url);
        if (!text.trim()) throw new Error('内容为空');
        fs.writeFileSync(dest, text, 'utf8');
        downloaded.push(dest);
        console.log(`已下载: ${dest}`);
      } catch (e) {
        console.log(`下载失败，已跳过: ${url} (${e.message})`);
      }
    }

    const yamlFiles = downloaded.filter(p => p.toLowerCase().endsWith('.yaml'));
    if (!yamlFiles.length) throw new Error('没有下载到 Clash YAML 文件');

    const usable = [];
    for (let i = 0; i < yamlFiles.length; i++) {
      console.log(`正在测试订阅 ${i + 1}/${yamlFiles.length}: ${path.basename(yamlFiles[i])}`);
      if (await testSubscription(yamlFiles[i], i, dateDir)) {
        usable.push(yamlFiles[i]);
        console.log('  结果: 可用');
      } else {
        console.log('  结果: 不可用');
      }
    }

    if (!usable.length) throw new Error('没有可用订阅，保留现有 config.yaml');

    const merged = mergeUsableConfigs(usable);
    fs.writeFileSync(OUT, merged, 'utf8');
    console.log(`可用订阅数量: ${usable.length}`);
    console.log(`已更新: ${OUT}`);
  } catch (e) {
    console.error(`更新失败: ${e && e.message ? e.message : e}`);
    process.exit(1);
  }
})();
