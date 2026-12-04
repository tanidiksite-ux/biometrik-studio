"use strict";

const { contextBridge, ipcRenderer, webUtils } = require("electron");

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld("studio", {
  info: () => invoke("app:info"),
  saveSettings: (patch) => invoke("settings:set", patch),
  pickImages: () => invoke("dialog:pickImages"),
  pickFolder: () => invoke("dialog:pickFolder"),
  analyze: (filePath) => invoke("photo:analyze", { path: filePath }),
  render: (filePath, options, preview = true) => invoke("photo:render", { path: filePath, options, preview }),
  exportPhoto: (payload) => invoke("photo:export", payload),
  renderSheet: (payload) => invoke("sheet:render", payload),
  exportSheet: (payload) => invoke("sheet:export", payload),
  exportBatch: (payload) => invoke("batch:export", payload),
  onBatchProgress: (callback) => {
    ipcRenderer.on("studio:batch-progress", (_event, progress) => callback(progress));
  },
  reveal: (target) => invoke("shell:reveal", { path: target }),
  checkForUpdate: () => invoke("update:check"),
  installUpdate: () => invoke("update:install"),
  onUpdate: (callback) => {
    ipcRenderer.on("studio:update", (_event, status) => callback(status));
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
  onOpenFiles: (callback) => {
    ipcRenderer.on("studio:open-files", (_event, paths) => callback(paths));
  },
});
