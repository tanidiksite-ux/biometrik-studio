"use strict";

const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const sharp = require("sharp");
const AdmZip = require("adm-zip");
const { autoUpdater } = require("electron-updater");
const { analyzePhoto, renderPhoto, renderSheet } = require("./pipeline/render");
const { PHOTO_PRESETS, PAPER_PRESETS, BACKGROUNDS, DEFAULT_OPTIONS } = require("./pipeline/presets");

const SETTINGS_FILE = () => path.join(app.getPath("userData"), "settings.json");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE(), "utf8"));
  } catch {
    return {};
  }
}

async function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  await fsp.mkdir(path.dirname(SETTINGS_FILE()), { recursive: true });
  await fsp.writeFile(SETTINGS_FILE(), JSON.stringify(next, null, 2), "utf8");
  return next;
}

function dataUrl(buffer, mime = "image/jpeg") {
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

function ok(payload) {
  return { ok: true, ...payload };
}

function fail(error) {
  return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

function registerIpc() {
  ipcMain.handle("app:info", () => {
    const settings = readSettings();
    return ok({
      version: app.getVersion(),
      electron: process.versions.electron,
      settings,
      presets: { photo: PHOTO_PRESETS, paper: PAPER_PRESETS, backgrounds: BACKGROUNDS },
      defaults: DEFAULT_OPTIONS,
    });
  });

  ipcMain.handle("settings:set", async (_event, patch) => ok({ settings: await writeSettings(patch) }));

  ipcMain.handle("dialog:pickImages", async () => {
    const result = await dialog.showOpenDialog({
      title: "Fotograf sec",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Goruntuler", extensions: ["jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp"] }],
    });
    if (result.canceled) return ok({ paths: [] });
    return ok({ paths: result.filePaths });
  });

  ipcMain.handle("dialog:pickFolder", async () => {
    const result = await dialog.showOpenDialog({ title: "Klasor sec", properties: ["openDirectory"] });
    if (result.canceled || result.filePaths.length === 0) return ok({ path: null, files: [] });
    const dir = result.filePaths[0];
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => path.join(dir, entry.name))
      .sort();
    return ok({ path: dir, files });
  });

  ipcMain.handle("photo:analyze", async (_event, { path: filePath }) => {
    try {
      const analysis = await analyzePhoto(filePath);
      const thumb = await renderPhoto(filePath, DEFAULT_OPTIONS, { preview: true });
      return ok({ analysis, preview: dataUrl(thumb.buffer), meta: thumb.meta });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("photo:render", async (_event, { path: filePath, options, preview = true }) => {
    try {
      const rendered = await renderPhoto(filePath, options, { preview });
      return ok({ preview: dataUrl(rendered.buffer), meta: rendered.meta, width: rendered.width, height: rendered.height });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("photo:export", async (_event, { path: filePath, options, directory, baseName }) => {
    try {
      const rendered = await renderPhoto(filePath, options, { preview: false });
      const dir = directory ?? (await writeSettings({})).lastExportFolder ?? app.getPath("pictures");
      await fsp.mkdir(dir, { recursive: true });
      const name = `${baseName || "vesikalik"}-${Date.now().toString(36)}.jpg`;
      const target = path.join(dir, name);
      await fsp.writeFile(target, rendered.buffer);
      await writeSettings({ lastExportFolder: dir });
      return ok({ file: target, meta: rendered.meta });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("sheet:render", async (_event, { paths, config, preview = true }) => {
    try {
      const sheet = await renderSheet(paths, config);
      let buffer = sheet.buffer;
      if (preview) {
        buffer = await sharp(buffer).resize({ width: 900 }).jpeg({ quality: 84 }).toBuffer();
      }
      return ok({ preview: dataUrl(buffer), layout: sheet.layout, width: sheet.width, height: sheet.height });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("sheet:export", async (_event, { paths, config, directory, baseName }) => {
    try {
      const sheet = await renderSheet(paths, config);
      const dir = directory ?? readSettings().lastExportFolder ?? app.getPath("pictures");
      await fsp.mkdir(dir, { recursive: true });
      const target = path.join(dir, `${baseName || "baski"}-${Date.now().toString(36)}.jpg`);
      await fsp.writeFile(target, sheet.buffer);
      await writeSettings({ lastExportFolder: dir });
      return ok({ file: target, layout: sheet.layout });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("batch:export", async (event, { items, directory, baseName, zip = true }) => {
    try {
      if (!Array.isArray(items) || items.length === 0) throw new Error("Aktarilacak fotograf yok.");
      const root = directory ?? readSettings().lastExportFolder ?? app.getPath("pictures");
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const folder = path.join(root, `${baseName || "vesikalik"}-${stamp}`);
      await fsp.mkdir(folder, { recursive: true });

      const produced = [];
      const failures = [];
      const used = new Set();
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        const label = path.basename(item.path);
        event.sender.send("studio:batch-progress", { index, total: items.length, name: label, stage: "render" });
        try {
          const rendered = await renderPhoto(item.path, item.options, { preview: false });
          const stem = path.basename(item.path, path.extname(item.path)).replace(/[\\/:*?"<>|]/g, "_");
          let name = `${stem}.jpg`;
          let suffix = 1;
          while (used.has(name.toLowerCase())) {
            name = `${stem}-${suffix++}.jpg`;
          }
          used.add(name.toLowerCase());
          const file = path.join(folder, name);
          await fsp.writeFile(file, rendered.buffer);
          produced.push({ file, meta: rendered.meta });
        } catch (error) {
          failures.push({ path: item.path, error: error instanceof Error ? error.message : String(error) });
        }
      }

      let archive = null;
      if (zip && produced.length > 0) {
        archive = `${folder}.zip`;
        const zipFile = new AdmZip();
        for (const entry of produced) zipFile.addLocalFile(entry.file);
        zipFile.writeZip(archive);
      }

      await writeSettings({ lastExportFolder: root });
      event.sender.send("studio:batch-progress", { index: items.length, total: items.length, name: "", stage: "done" });
      return ok({ folder, count: produced.length, files: produced.map((entry) => entry.file), archive, failures });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("update:check", async () => {
    if (!app.isPackaged) return ok({ state: "dev" });
    try {
      const result = await autoUpdater.checkForUpdates();
      return ok({ state: "checking", version: result?.updateInfo?.version ?? null });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("update:install", () => {
    if (!app.isPackaged) return ok({ state: "dev" });
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return ok({ state: "installing" });
  });

  ipcMain.handle("shell:reveal", async (_event, { path: target }) => {
    shell.showItemInFolder(target);
    return ok({});
  });
}

/**
 * GitHub Releases üzerinden otomatik güncelleme.
 * Paketlenmemiş geliştirme çalışmasında devre dışıdır.
 */
function setupUpdater(win) {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-available", (info) => {
    win.webContents.send("studio:update", { state: "available", version: info.version });
  });
  autoUpdater.on("download-progress", (progress) => {
    win.webContents.send("studio:update", {
      state: "downloading",
      percent: Math.round(progress.percent),
    });
  });
  autoUpdater.on("update-downloaded", (info) => {
    win.webContents.send("studio:update", { state: "downloaded", version: info.version });
  });
  autoUpdater.on("update-not-available", () => {
    win.webContents.send("studio:update", { state: "current" });
  });
  autoUpdater.on("error", (error) => {
    win.webContents.send("studio:update", {
      state: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  });
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {});
  }, 4000);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: "#0d1014",
    title: "Biometrik Studio",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  win.webContents.on("did-finish-load", () => {
    const files = imagePathsFromArgv();
    if (files.length) win.webContents.send("studio:open-files", files);
  });
  return win;
}

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp"]);

/** Uygulama dosyayla acildiginda (surukle-birak / "Birlikte ac") yollari toplar. */
function imagePathsFromArgv() {
  return process.argv
    .slice(1)
    .filter((arg) => !arg.startsWith("-"))
    .filter((arg) => IMAGE_EXTENSIONS.has(path.extname(arg).toLowerCase()))
    .filter((arg) => {
      try {
        return fs.statSync(arg).isFile();
      } catch {
        return false;
      }
    });
}

app.whenReady().then(() => {
  nativeTheme.themeSource = "dark";
  registerIpc();
  const mainWindow = createWindow();
  setupUpdater(mainWindow);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
