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

function stripQuotes(s) {
  const t = String(s).trim();
  if (t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'"))) {
    return t.slice(1, -1);
  }
  return t.replace(/^["']|["']$/g, '');
}

function extractProxyNames(proxiesText) {
  const names = [];
  const re = /^\s*(?:-\s*)?name:\s*(.+)$/gm;
  let m;
  while ((m = re.exec(proxiesText)) !== null) names.push(stripQuotes(m[1]));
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

function makeHeader(port, controllerPort, comment) {
  return [
    comment || '# 由 tools/update-discovered-nodes.js 自动生成，请勿手动修改',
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

const TEST_URL = 'https://www.google.com/generate_204';

async function triggerHealthCheck(controllerPort, mainGroup) {
  const base = `http://127.0.0.1:${controllerPort}`;
  try {
    const mainRes = await fetch(`${base}/proxies/${encodeURIComponent(mainGroup)}`, { signal: AbortSignal.timeout(2000) });
    if (!mainRes.ok) return { attempted: false, ok: false };
    const mainInfo = await mainRes.json();
    let currentName = mainInfo.now;
    let depth = 0;

    while (currentName && depth < 3) {
      const res = await fetch(`${base}/proxies/${encodeURIComponent(currentName)}`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) break;
      const detail = await res.json();
      if (!Array.isArray(detail.all)) break; // 不是代理组（单个节点）
      const type = String(detail.type || '').toLowerCase();
      if (type === 'urltest' || type === 'fallback' || type === 'loadbalance') {
        try {
          const delayUrl = `${base}/group/${encodeURIComponent(currentName)}/delay?url=${encodeURIComponent(TEST_URL)}&timeout=5000`;
          const delayRes = await fetch(delayUrl, { signal: AbortSignal.timeout(9000) });
          const body = await delayRes.text();
          if (delayRes.ok) {
            let okCount = 0;
            try { okCount = Object.keys(JSON.parse(body)).length; } catch (_) {}
            console.log(`  测速组「${currentName}」延迟测试通过（可用节点 ${okCount || '>=1'} 个）`);
            return { attempted: true, ok: true };
          }
          console.log(`  测速组「${currentName}」无可用节点`);
          return { attempted: true, ok: false };
        } catch (_) {
          console.log(`  测速组「${currentName}」延迟测试超时`);
          return { attempted: true, ok: false };
        }
      }
      if (type === 'selector') {
        currentName = detail.now;
        depth++;
        continue;
      }
      break;
    }

    if (currentName && currentName !== 'DIRECT' && currentName !== 'REJECT') {
      try {
        const delayRes = await fetch(`${base}/proxies/${encodeURIComponent(currentName)}/delay?url=${encodeURIComponent(TEST_URL)}&timeout=5000`, { signal: AbortSignal.timeout(7000) });
        if (delayRes.ok) {
          console.log(`  当前节点延迟测试通过: ${currentName}`);
          return { attempted: true, ok: true };
        }
        return { attempted: false, ok: false };
      } catch (_) {
        return { attempted: false, ok: false };
      }
    }
  } catch (_) {
    // 控制 API 不可用时退回纯 curl 检测
  }
  return { attempted: false, ok: false };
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
  const mainGroup = extractMainGroup(sections.groupText);
  fs.writeFileSync(tempConfig, makeHeader(port, controllerPort) + sections.fullBody + '\n\n' + makeRules(mainGroup), 'utf8');

  const child = spawn(MIHOMO, ['-d', tempDir, '-f', tempConfig], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let childLog = '';
  let exited = false;
  child.stdout.on('data', d => { childLog += d.toString(); });
  child.stderr.on('data', d => { childLog += d.toString(); });
  child.once('exit', () => { exited = true; });

  const logTail = () => childLog.trim().split(/\r?\n/).slice(-8).join('\n');

  try {
    let listening = false;
    for (let i = 0; i < 60; i++) {
      if (exited && child.exitCode !== null && child.exitCode !== 0) break;
      listening = await tcpOpen('127.0.0.1', port, 200);
      if (listening) break;
      await sleep(250);
    }
    if (!listening) {
      console.log('  Mihomo 未监听测试端口' + (exited ? `（进程已退出，code=${child.exitCode}）` : ''));
      const tail = logTail();
      if (tail) console.log('  内核日志:\n    ' + tail.split('\n').join('\n    '));
      return false;
    }

    const health = await triggerHealthCheck(controllerPort, mainGroup);
    if (health.attempted && !health.ok) {
      const tail = logTail();
      if (tail) console.log('  内核日志:\n    ' + tail.split('\n').join('\n    '));
      return false;
    }

    const curl = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
    let code = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const result = spawnSync(curl, [
        '-x', `http://127.0.0.1:${port}`,
        '-sS', '-o', 'NUL', '-w', '%{http_code}',
        '--max-time', '15',
        'https://www.google.com/generate_204'
      ], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
      code = String(result.stdout || '').trim();
      console.log(`  测试 HTTP 状态码(第${attempt}次): ${code || '无响应'}`);
      if (code === '204' || code === '200') break;
      if (attempt < 2) await sleep(1500);
    }
    if (code !== '204' && code !== '200') {
      const tail = logTail();
      if (tail) console.log('  内核日志:\n    ' + tail.split('\n').join('\n    '));
      return false;
    }
    return true;
  } finally {
    if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

function extractMainGroup(groupText) {
  // 兼容两种 YAML 写法：
  //   - name: 🚀 节点选择
  //   -
  //     name: '🚀 节点选择'
  const match = groupText.match(/^\s*(?:-\s*)?name:\s*(.+)$/m);
  return match ? stripQuotes(match[1]) : '节点选择';
}

function splitProxyBlocks(proxyText) {
  const lines = proxyText.split(/\r?\n/);
  let start = lines.findIndex(line => /^\s*proxies:\s*$/.test(line));
  if (start < 0) start = 0;
  // 找出列表项缩进（例如 "  -" 或 "-"）
  let itemIndent = null;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)-(?:\s|$)/);
    if (m) { itemIndent = m[1]; break; }
  }
  const blocks = [];
  let current = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const isItemStart = itemIndent !== null
      ? new RegExp(`^${itemIndent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(?:\\s|$)`).test(line)
      : /^\s*-(?:\s|$)/.test(line);
    if (isItemStart) {
      if (current) blocks.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) blocks.push(current);

  const parsed = [];
  for (const blockLines of blocks) {
    const blockText = blockLines.join('\n').replace(/\s+$/, '');
    const nameMatch = blockText.match(/^\s*(?:-\s*)?name:\s*(.+)$/m);
    if (!nameMatch) continue;
    parsed.push({ name: stripQuotes(nameMatch[1]), text: blockText });
  }
  return parsed;
}

function appendMissingToFirstGroup(groupText, proxyNames) {
  const lines = groupText.split(/\r?\n/);
  const pgIdx = lines.findIndex(line => /^proxy-groups:\s*$/.test(line));
  if (pgIdx < 0) return groupText;

  let groupStart = -1;
  for (let i = pgIdx + 1; i < lines.length; i++) {
    if (/^\s*-(?:\s|$)/.test(lines[i])) { groupStart = i; break; }
  }
  if (groupStart < 0) return groupText;
  const itemIndent = lines[groupStart].match(/^(\s*)-/)[1];

  let groupEnd = lines.length;
  for (let i = groupStart + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)-(?:\s|$)/);
    if (m && m[1] === itemIndent) { groupEnd = i; break; }
  }

  let proxiesIdx = -1;
  for (let i = groupStart; i < groupEnd; i++) {
    if (/^\s*proxies:\s*$/.test(lines[i])) { proxiesIdx = i; break; }
  }
  if (proxiesIdx < 0) return groupText;

  const keyIndent = lines[proxiesIdx].match(/^(\s*)/)[1];
  const existing = new Set();
  let insertAt = proxiesIdx + 1;
  for (let i = proxiesIdx + 1; i < groupEnd; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= keyIndent.length) break;
    const m = line.match(/^\s*-\s*(.+?)\s*$/);
    if (m) {
      existing.add(stripQuotes(m[1]));
      insertAt = i + 1;
    }
  }

  const missing = proxyNames.filter(name => !existing.has(name));
  if (!missing.length) return groupText;
  const entryIndent = keyIndent + '  ';
  const newLines = missing.map(name => `${entryIndent}- ${JSON.stringify(name)}`);
  lines.splice(insertAt, 0, ...newLines);
  return lines.join('\n');
}

function mergeUsableConfigs(yamlPaths) {
  const sections = yamlPaths.map(p => extractSections(fs.readFileSync(p, 'utf8')));
  const first = sections[0];
  const mainGroup = extractMainGroup(first.groupText);

  const seenNames = new Set();
  const proxyBlocks = [];
  for (const section of sections) {
    for (const block of splitProxyBlocks(section.proxyText)) {
      if (seenNames.has(block.name)) continue;
      seenNames.add(block.name);
      proxyBlocks.push(block.text);
    }
  }

  const mergedNames = Array.from(seenNames);
  const mergedProxyText = 'proxies:\n' + proxyBlocks.join('\n');
  const groupText = appendMissingToFirstGroup(first.groupText, mergedNames);

  return makeHeader(7890, 9090) + mergedProxyText + '\n\n' + groupText + '\n\n' + makeRules(mainGroup);
}

async function restartProxyIfRunning() {
  const running = await tcpOpen('127.0.0.1', 7890, 500);
  if (!running) return;
  console.log('检测到代理正在运行，正在重启使新节点生效...');
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const logPath = path.join(ROOT, 'data', 'update-restart.log');
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  let fd = null;
  try {
    fd = fs.openSync(logPath, 'w');
    // 不用管道继承，避免 Mihomo 子进程持有调用方 stdout 管道导致调用方等待不返回
    const result = spawnSync(ps, [
      '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(ROOT, 'start-proxy.ps1')
    ], { cwd: ROOT, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 120000 });
    fs.closeSync(fd);
    fd = null;
    if (fs.existsSync(logPath)) {
      const logBuf = fs.readFileSync(logPath);
      let logText = logBuf.toString('utf8');
      if (logText.includes('\uFFFD')) {
        try { logText = new TextDecoder('gbk').decode(logBuf); } catch (_) {}
      }
      if (logText.trim()) process.stdout.write(logText.endsWith('\n') ? logText : logText + '\n');
    }
    if (result.error) {
      throw new Error(`配置已更新，但代理重启失败（${result.error.message}），请手动运行 start-proxy.bat 检查`);
    }
    if (result.status !== 0) {
      throw new Error(`配置已更新，但代理重启失败（exit ${result.status}），请手动运行 start-proxy.bat 检查`);
    }
    console.log('代理已重启，新节点已生效。');
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }
}

module.exports = {
  stripQuotes,
  extractProxyNames,
  extractSections,
  extractMainGroup,
  splitProxyBlocks,
  appendMissingToFirstGroup,
  makeHeader,
  makeRules,
  mergeUsableConfigs,
  testSubscription
};

if (require.main === module) {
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
          const trimmed = text.trim();
          if (!trimmed) throw new Error('内容为空');
          if (/^error code:\s*\d+/i.test(trimmed)) throw new Error(`订阅返回错误页: ${trimmed.slice(0, 80)}`);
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
      await restartProxyIfRunning();
    } catch (e) {
      console.error(`更新失败: ${e && e.message ? e.message : e}`);
      process.exit(1);
    }
  })();
}
