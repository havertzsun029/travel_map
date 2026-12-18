const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PREFERRED_PORT = 17432;
const PORT_FALLBACK_RANGE = 20;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

let staticServer = null;
let mainWindow = null;

/**
 * Serve Vite production dist/ on a deterministic localhost port (17432, falling back
 * gracefully only if occupied) so localStorage (settings, custom themes, draft recovery)
 * and IndexedDB (uploaded fonts) persist reliably across restarts on macOS and Windows.
 */
function startStaticServer(distDir) {
  const resolvedDist = path.resolve(distDir);
  const distPrefix = resolvedDist + path.sep;

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
        let filePath = path.resolve(resolvedDist, relPath);

        // Strict path traversal guard
        if (filePath !== resolvedDist && !filePath.startsWith(distPrefix)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(resolvedDist, 'index.html');
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': ext === '.ttf' || ext === '.woff2' ? 'public, max-age=86400' : 'no-cache',
        });
        fs.createReadStream(filePath).pipe(res);
      } catch {
        res.writeHead(500);
        res.end('Internal Server Error');
      }
    });

    let attempt = 0;
    const tryListen = (port) => {
      const onError = (err) => {
        if (err && err.code === 'EADDRINUSE' && attempt < PORT_FALLBACK_RANGE) {
          attempt += 1;
          tryListen(attempt < PORT_FALLBACK_RANGE ? PREFERRED_PORT + attempt : 0);
        } else {
          reject(err);
        }
      };

      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', onError);
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind local server port'));
          return;
        }
        resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
      });
    };

    tryListen(PREFERRED_PORT);
  });
}

function triggerSmartUndoRedo(action) {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  wc.executeJavaScript(
    `(() => {
      const el = document.activeElement;
      const isText = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (isText) return true;
      window.dispatchEvent(new CustomEvent('app-${action}'));
      return false;
    })()`
  )
    .then((isTextInput) => {
      if (isTextInput) {
        if (action === 'undo') wc.undo();
        else wc.redo();
      }
    })
    .catch(() => {});
}

function setupAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about', label: '关于 RouteMap Studio' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide', label: '隐藏' },
              { role: 'hideOthers', label: '隐藏其他' },
              { role: 'unhide', label: '显示全部' },
              { type: 'separator' },
              { role: 'quit', label: '退出 RouteMap Studio' },
            ],
          },
        ]
      : []),
    {
      label: '编辑',
      submenu: [
        {
          label: '撤销',
          accelerator: 'CmdOrCtrl+Z',
          click: () => triggerSmartUndoRedo('undo'),
        },
        {
          label: '重做',
          accelerator: isMac ? 'Shift+Cmd+Z' : 'Ctrl+Y',
          click: () => triggerSmartUndoRedo('redo'),
        },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '刷新' },
        { role: 'forceReload', label: '强制刷新' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' },
        { role: 'toggleDevTools', label: '开发者工具' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow() {
  const devUrl = process.env.ELECTRON_DEV_URL;
  let targetUrl = devUrl;

  if (!targetUrl) {
    const distDir = path.join(__dirname, '..', 'dist');
    const started = await startStaticServer(distDir);
    staticServer = started.server;
    targetUrl = started.url;
  }

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#0b0b0d',
    title: 'RouteMap Studio v2.3',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Electron silently blocks window close & Cmd+Q when renderer prevents beforeunload
  // unless we handle `will-prevent-unload` and show a native confirmation dialog.
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'question',
      buttons: ['直接退出', '取消'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      title: '尚未保存工程',
      message: '当前路线图有未保存的修改',
      detail: '已自动保存恢复草稿，直接退出后下次打开可一键恢复。',
    });
    if (choice === 0) {
      event.preventDefault();
    }
  });

  await mainWindow.loadURL(targetUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  setupAppMenu();
  await createMainWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
});
