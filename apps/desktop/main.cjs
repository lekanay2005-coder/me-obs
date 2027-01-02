const { app, BrowserWindow, dialog } = require('electron');
const { join } = require('node:path');
const { startStudioServer } = require('./studio-server.cjs');

// A stable loopback origin keeps browser storage consistent across launches.
const port = 43187;
let server;
let window;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const root = app.isPackaged ? join(process.resourcesPath, 'studio') : join(__dirname, '../studio/dist');
      server = await startStudioServer(root, port);
      window = new BrowserWindow({ width: 1440, height: 900, minWidth: 760, minHeight: 540, title: 'LumaCast Studio' });
      await window.loadURL(`http://127.0.0.1:${port}/`);
    } catch (error) {
      dialog.showErrorBox('LumaCast Studio could not start', String(error.message || error));
      app.quit();
    }
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => server?.close());
}
