const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');

let win = null;
let child = null;
const lines = [];

function push(line) {
  const text = String(line).trimEnd();
  if (!text) return;
  lines.push({ text, time: Date.now() });
  while (lines.length > 300) lines.shift();
  win?.webContents.send('daemon:log', lines.at(-1));
}

function status() {
  return {
    running: Boolean(child),
    pid: child?.pid || null,
    log: lines
  };
}

function startDaemon() {
  if (child) return status();
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  child = spawn(npm, ['run', 'dev:core'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env },
    windowsHide: true
  });
  push('[gui] daemon process starting');
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => chunk.split(/\r?\n/).forEach(push));
  child.stderr.on('data', (chunk) => chunk.split(/\r?\n/).forEach(push));
  child.on('exit', (code, signal) => {
    push(`[gui] daemon exited code=${code ?? 'null'} signal=${signal ?? 'null'}`);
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

function pageHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NormalDocs Daemon</title>
  <style>
    :root { color-scheme: light; --green: #2E6450; --ink: #111; --paper: #f6f5ef; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; font: 14px/1.5 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: radial-gradient(circle at 15% 0%, #fff 0, #f7f4e9 35%, #ece8dc 100%); color: var(--ink); }
    main { max-width: 900px; margin: 0 auto; padding: 36px 24px; }
    header { display: flex; justify-content: space-between; gap: 16px; align-items: center; margin-bottom: 24px; }
    h1 { margin: 0; font-size: 30px; letter-spacing: -.03em; }
    h1 span:last-child { color: var(--green); }
    .card { border: 1px solid rgb(0 0 0 / .07); background: rgb(255 255 255 / .72); box-shadow: 0 24px 70px rgb(0 0 0 / .10); border-radius: 28px; backdrop-filter: blur(20px); padding: 22px; }
    .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .pill { border-radius: 999px; padding: 8px 13px; background: rgb(46 100 80 / .12); color: var(--green); font-weight: 700; }
    button { border: 0; border-radius: 999px; padding: 11px 16px; font-weight: 800; cursor: pointer; transition: transform .18s ease, opacity .18s ease; }
    button:hover { transform: translateY(-1px); }
    .primary { background: var(--ink); color: white; }
    .ghost { background: white; color: var(--ink); box-shadow: inset 0 0 0 1px rgb(0 0 0 / .08); }
    pre { margin: 18px 0 0; height: 430px; overflow: auto; padding: 18px; border-radius: 20px; background: #0e1110; color: #d7e7dc; white-space: pre-wrap; font-size: 12px; }
    footer { opacity: .55; margin-top: 18px; font-size: 12px; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1><span>Normal</span><span>Docs</span> Daemon</h1>
      <span id="state" class="pill">starting</span>
    </header>
    <section class="card">
      <div class="row">
        <button id="start" class="primary">Start Sync</button>
        <button id="stop" class="ghost">Stop</button>
        <button id="open" class="ghost">Open Local Health</button>
      </div>
      <pre id="log"></pre>
    </section>
    <footer>Documents move through R2; this local app only pulls claimed work and writes processed previews back.</footer>
  </main>
  <script>
    const api = window.normalDocsDaemon;
    const state = document.getElementById('state');
    const log = document.getElementById('log');
    function renderStatus(status) {
      state.textContent = status.running ? 'running #' + status.pid : 'stopped';
      log.textContent = status.log.map((line) => new Date(line.time).toLocaleTimeString() + '  ' + line.text).join('\\n');
      log.scrollTop = log.scrollHeight;
    }
    api.onLog(() => api.status().then(renderStatus));
    api.onStatus(renderStatus);
    document.getElementById('start').onclick = () => api.start().then(renderStatus);
    document.getElementById('stop').onclick = () => api.stop().then(renderStatus);
    document.getElementById('open').onclick = () => api.openHealth();
    api.status().then(renderStatus);
    api.start().then(renderStatus);
  </script>
</body>
</html>`;
}

function createWindow() {
  win = new BrowserWindow({
    width: 940,
    height: 720,
    minWidth: 680,
    minHeight: 520,
    title: 'NormalDocs Daemon',
    backgroundColor: '#f6f5ef',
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
ipcMain.handle('daemon:status', () => status());
ipcMain.handle('daemon:open-health', () => shell.openExternal('http://127.0.0.1:8792/health'));

app.whenReady().then(createWindow);
app.on('before-quit', () => stopDaemon());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
