const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

const isBuilt = path.basename(path.dirname(__dirname)) === 'dist';
const projectRoot = isBuilt ? path.resolve(__dirname, '..', '..') : path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(projectRoot, '.env') });

let win = null;
let child = null;
const lines = [];

function env(name, fallback = '') {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : fallback;
}

function resolvedDataDir() {
  return path.resolve(projectRoot, env('NORMALDOCS_DATA_DIR', '.normaldocs-data'));
}

function commandPath(command) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(finder, [command], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
}

function resolveLibreOfficeLabel() {
  const configured = env('LIBREOFFICE_BIN', 'soffice');
  if (configured !== 'soffice' && existsSync(configured)) return configured;
  const fromPath = commandPath(configured || 'soffice');
  if (fromPath) return fromPath;
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
        'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
      ]
    : ['/usr/bin/soffice', '/usr/local/bin/soffice'];
  return candidates.find((candidate) => existsSync(candidate)) || `${configured} (not found)`;
}

function resolvePopplerLabel() {
  const configured = env('POPPLER_BIN_DIR', '');
  const pdfinfoName = process.platform === 'win32' ? 'pdfinfo.exe' : 'pdfinfo';
  const pdftoppmName = process.platform === 'win32' ? 'pdftoppm.exe' : 'pdftoppm';
  if (configured && existsSync(path.join(configured, pdfinfoName)) && existsSync(path.join(configured, pdftoppmName))) return configured;
  const fromPath = commandPath('pdfinfo');
  if (fromPath) return path.dirname(fromPath);
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\poppler\\Library\\bin',
        'C:\\Program Files\\poppler\\bin',
        'C:\\Tools\\poppler\\Library\\bin',
        'C:\\tools\\poppler\\Library\\bin',
        path.resolve(projectRoot, 'tools', 'poppler', 'Library', 'bin')
      ]
    : ['/usr/bin', '/usr/local/bin'];
  return candidates.find((candidate) => existsSync(path.join(candidate, pdftoppmName))) || 'PATH (not found)';
}

function push(line, level = 'info') {
  const text = String(line).trimEnd();
  if (!text) return;
  lines.push({ text, level, time: Date.now() });
  while (lines.length > 500) lines.shift();
  win?.webContents.send('daemon:log', lines.at(-1));
}

function metrics() {
  return {
    ready: lines.filter((line) => /\[normaldocs\]\s+ready\b/i.test(line.text)).length,
    failed: lines.filter((line) => /\[normaldocs\]\s+failed\b/i.test(line.text)).length,
    reconnects: lines.filter((line) => /reconnecting|stream_failed/i.test(line.text)).length
  };
}

function diagnostics() {
  const workerOrigin = env('NORMALDOCS_WORKER_ORIGIN', 'https://api.docs.tchirek.top').replace(/\/+$/, '');
  const deviceId = env('NORMALDOCS_DEVICE_ID', env('NORMALDOCS_DAEMON_DEVICE_ID', 'auto-generated'));
  const dataDir = resolvedDataDir();
  const libreOfficeBin = resolveLibreOfficeLabel();
  const popplerBinDir = resolvePopplerLabel();
  return {
    projectRoot,
    workerOrigin,
    deviceId,
    dataDir,
    libreOfficeBin,
    popplerBinDir: popplerBinDir || 'PATH',
    localPort: Number(env('NORMALDOCS_LOCAL_PORT', '8792')),
    hasDaemonSecret: Boolean(env('NORMALDOCS_DAEMON_SECRET')),
    builtCoreExists: existsSync(path.join(projectRoot, 'dist', 'index.js'))
  };
}

function status() {
  return {
    running: Boolean(child),
    pid: child?.pid || null,
    log: lines,
    metrics: metrics(),
    diagnostics: diagnostics()
  };
}

function startDaemon() {
  if (child) return status();
  const builtEntry = path.join(projectRoot, 'dist', 'index.js');
  const useBuiltCore = isBuilt && existsSync(builtEntry);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const command = useBuiltCore ? 'node' : npm;
  const args = useBuiltCore ? ['--enable-source-maps', builtEntry] : ['run', 'dev:core'];
  child = spawn(command, args, {
    cwd: projectRoot,
    env: { ...process.env },
    windowsHide: true
  });
  push(`[gui] starting daemon via ${useBuiltCore ? 'dist/index.js' : 'npm run dev:core'}`);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => chunk.split(/\r?\n/).forEach((line) => push(line, 'info')));
  child.stderr.on('data', (chunk) => chunk.split(/\r?\n/).forEach((line) => push(line, /failed|fatal|error/i.test(line) ? 'error' : 'warn')));
  child.on('error', (error) => {
    push(`[gui] daemon spawn failed: ${error.message}`, 'error');
    child = null;
    win?.webContents.send('daemon:status', status());
  });
  child.on('exit', (code, signal) => {
    push(`[gui] daemon exited code=${code ?? 'null'} signal=${signal ?? 'null'}`, code === 0 ? 'info' : 'warn');
    child = null;
    win?.webContents.send('daemon:status', status());
  });
  win?.webContents.send('daemon:status', status());
  return status();
}

function stopDaemon() {
  if (!child) return status();
  push('[gui] stopping daemon process');
  child.kill();
  child = null;
  win?.webContents.send('daemon:status', status());
  return status();
}

async function restartDaemon() {
  stopDaemon();
  await new Promise((resolve) => setTimeout(resolve, 250));
  return startDaemon();
}

function pageHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NormalDocs Daemon</title>
  <style>
    :root {
      color-scheme: light;
      --green: #2E6450;
      --ink: #111;
      --muted: #77746e;
      --paper: #f7f6f2;
      --panel: rgba(255, 255, 255, .78);
      --line: rgba(17, 17, 17, .09);
      --good: #1f9d55;
      --warn: #d18a00;
      --bad: #b42318;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      color: var(--ink);
      background:
        radial-gradient(circle at 16% -4%, rgba(46,100,80,.15), transparent 34%),
        linear-gradient(135deg, #fffdf8 0%, var(--paper) 42%, #ece8dc 100%);
      font: 14px/1.5 "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    main { width: min(880px, calc(100vw - 42px)); margin: 0 auto; padding: 34px 0; }
    header { display: flex; align-items: flex-end; justify-content: space-between; gap: 18px; margin-bottom: 18px; }
    h1, h2, p { margin: 0; }
    .eyebrow { margin-bottom: 5px; color: var(--muted); font-size: 12px; font-weight: 800; letter-spacing: .11em; text-transform: uppercase; }
    h1 { font-size: 34px; line-height: 1.05; letter-spacing: -.035em; font-weight: 850; }
    h1 .docs { color: var(--green); }
    h2 { font-size: 15px; font-weight: 760; letter-spacing: -.01em; }
    .status {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      min-height: 38px;
      padding: 9px 14px;
      border: 1px solid var(--line);
      border-radius: 999px;
      background: rgba(255,255,255,.74);
      box-shadow: 0 10px 28px rgba(0,0,0,.05);
      font-weight: 760;
    }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--warn); box-shadow: 0 0 0 4px rgba(209,138,0,.12); }
    .dot.on { background: var(--good); box-shadow: 0 0 0 4px rgba(31,157,85,.13); }
    .dot.off { background: var(--bad); box-shadow: 0 0 0 4px rgba(180,35,24,.12); }
    .panel {
      border: 1px solid var(--line);
      border-radius: 24px;
      padding: 20px;
      margin-bottom: 13px;
      background: var(--panel);
      box-shadow: 0 18px 55px rgba(0,0,0,.08);
      backdrop-filter: blur(18px);
    }
    .summary { color: var(--muted); line-height: 1.7; margin-top: 7px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
    button {
      min-height: 39px;
      border: 1px solid var(--line);
      border-radius: 999px;
      padding: 0 16px;
      background: rgba(255,255,255,.92);
      color: var(--ink);
      font: inherit;
      font-weight: 800;
      cursor: pointer;
      transition: transform .18s cubic-bezier(.2,.7,.2,1), background .18s ease, opacity .18s ease;
    }
    button:hover { transform: translateY(-1px); background: #f1f0ec; }
    button:active { transform: translateY(0); }
    button.primary { background: var(--ink); color: white; border-color: var(--ink); }
    button.danger { color: var(--bad); }
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 11px; margin-top: 18px; }
    .stat, .check {
      border: 1px solid var(--line);
      border-radius: 18px;
      background: rgba(255,255,255,.55);
      padding: 14px;
      min-height: 76px;
    }
    .stat strong { display: block; font-size: 25px; line-height: 1; letter-spacing: -.04em; }
    .stat span, .check span { display: block; color: var(--muted); font-size: 12px; margin-top: 7px; overflow-wrap: anywhere; }
    .check.good strong { color: var(--good); }
    .check.bad strong { color: var(--bad); }
    .check.warn strong { color: var(--warn); }
    .log {
      height: 310px;
      overflow: auto;
      margin: 16px 0 0;
      padding: 15px;
      border-radius: 18px;
      background: #0e1110;
      color: #d7e7dc;
      font: 12px/1.55 ui-monospace, SFMono-Regular, Consolas, monospace;
      white-space: pre-wrap;
    }
    footer { color: rgba(17,17,17,.46); font-size: 12px; margin-top: 16px; }
    @media (max-width: 720px) {
      header { align-items: flex-start; flex-direction: column; }
      .grid { grid-template-columns: 1fr; }
      main { width: min(100vw - 28px, 880px); padding: 22px 0; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <p class="eyebrow">local processing</p>
        <h1><span>Normal</span><span class="docs">Docs</span> Daemon</h1>
      </div>
      <div class="status"><span id="statusDot" class="dot"></span><span id="statusText">Starting</span></div>
    </header>

    <section class="panel">
      <h2>同步状态</h2>
      <p id="summary" class="summary">正在启动本地处理服务。文档原件经由 R2 保存，本程序只负责认领、转换、生成预览并回传处理结果。</p>
      <div class="actions">
        <button id="restart" class="primary">Restart Sync</button>
        <button id="stop">Stop</button>
        <button id="openWeb">Open NormalDocs</button>
        <button id="openData">Open Data Folder</button>
        <button id="openHealth">Open Health</button>
      </div>
      <div class="grid" aria-label="daemon metrics">
        <div class="stat"><strong id="readyCount">0</strong><span>ready this session</span></div>
        <div class="stat"><strong id="failedCount">0</strong><span>failed this session</span></div>
        <div class="stat"><strong id="pidText">-</strong><span>process id</span></div>
      </div>
    </section>

    <section class="panel">
      <h2>配置检查</h2>
      <div id="checks" class="grid"></div>
    </section>

    <section class="panel">
      <h2>实时日志</h2>
      <pre id="log" class="log"></pre>
    </section>

    <footer>只需要保持这个窗口运行。打印站式的文件字节传输不会经过 Tunnel；NormalDocs daemon 主动从 Worker/R2 拉取待处理文档。</footer>
  </main>
  <script>
    const api = window.normalDocsDaemon;
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    const summary = document.getElementById('summary');
    const log = document.getElementById('log');
    const checks = document.getElementById('checks');

    function checkCard(tone, title, detail) {
      return '<div class="check ' + tone + '"><strong>' + title + '</strong><span>' + detail + '</span></div>';
    }

    function renderChecks(diag) {
      const libreOk = !String(diag.libreOfficeBin).includes('not found');
      const popplerOk = !String(diag.popplerBinDir).includes('not found');
      checks.innerHTML = [
        checkCard(diag.hasDaemonSecret ? 'good' : 'bad', diag.hasDaemonSecret ? 'Daemon secret ready' : 'Daemon secret missing', 'NORMALDOCS_DAEMON_SECRET'),
        checkCard('good', 'Worker', diag.workerOrigin),
        checkCard(diag.builtCoreExists ? 'good' : 'warn', diag.builtCoreExists ? 'Built core ready' : 'Dev core mode', diag.builtCoreExists ? 'dist/index.js' : 'npm run dev:core'),
        checkCard(libreOk ? 'good' : 'bad', 'LibreOffice', diag.libreOfficeBin),
        checkCard(popplerOk ? 'good' : 'bad', 'Poppler', diag.popplerBinDir),
        checkCard('good', 'Data folder', diag.dataDir)
      ].join('');
    }

    function renderStatus(status) {
      statusDot.className = 'dot ' + (status.running ? 'on' : 'off');
      statusText.textContent = status.running ? 'Running #' + status.pid : 'Stopped';
      summary.textContent = status.running
        ? '后台服务正在运行；新上传文档会被自动认领、转换并回传预览。'
        : '后台服务已停止。点击 Restart Sync 即可继续处理待处理文档。';
      document.getElementById('readyCount').textContent = status.metrics.ready;
      document.getElementById('failedCount').textContent = status.metrics.failed;
      document.getElementById('pidText').textContent = status.pid || '-';
      renderChecks(status.diagnostics);
      log.textContent = status.log.map((line) => {
        const time = new Date(line.time).toLocaleTimeString();
        return time + '  ' + line.text;
      }).join('\\n');
      log.scrollTop = log.scrollHeight;
    }

    api.onLog(() => api.status().then(renderStatus));
    api.onStatus(renderStatus);
    document.getElementById('restart').onclick = () => api.restart().then(renderStatus);
    document.getElementById('stop').onclick = () => api.stop().then(renderStatus);
    document.getElementById('openWeb').onclick = () => api.openWeb();
    document.getElementById('openData').onclick = () => api.openData();
    document.getElementById('openHealth').onclick = () => api.openHealth();
    api.status().then(renderStatus);
    api.start().then(renderStatus);
  </script>
</body>
</html>`;
}

function createWindow() {
  win = new BrowserWindow({
    width: 940,
    height: 760,
    minWidth: 700,
    minHeight: 560,
    title: 'NormalDocs Daemon',
    backgroundColor: '#f7f6f2',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageHtml())}`);
}

ipcMain.handle('daemon:start', () => startDaemon());
ipcMain.handle('daemon:stop', () => stopDaemon());
ipcMain.handle('daemon:restart', () => restartDaemon());
ipcMain.handle('daemon:status', () => status());
ipcMain.handle('daemon:open-health', () => shell.openExternal(`http://127.0.0.1:${diagnostics().localPort}/health`));
ipcMain.handle('daemon:open-web', () => shell.openExternal('https://sicnu.docs.tchirek.top'));
ipcMain.handle('daemon:open-data', () => shell.openPath(resolvedDataDir()));

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(createWindow);
}

app.on('before-quit', () => stopDaemon());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
