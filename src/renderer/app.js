const state = {
  info: null,
  presets: { photo: [], paper: [], backgrounds: [] },
  defaults: null,
  items: [],
  selectedId: null,
  paperId: "paper-10x15",
  gapMm: 3,
  cutMarks: true,
  busy: false,
  renderToken: 0,
};

const $ = (id) => document.getElementById(id);
const uid = () => Math.random().toString(36).slice(2, 10);

function toast(message, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  $("toasts").appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function fileName(filePath) {
  return filePath.split(/[\\/]/).pop();
}

function selected() {
  return state.items.find((item) => item.id === state.selectedId) ?? null;
}

/* ------------------------------------------------------------------ init */

async function init() {
  const info = await window.studio.info();
  state.info = info;
  state.presets = info.presets;
  state.defaults = info.defaults;

  const presetSelect = $("preset-select");
  for (const preset of info.presets.photo) {
    const option = document.createElement("option");
    option.value = preset.id;
    option.textContent = preset.label;
    presetSelect.appendChild(option);
  }
  presetSelect.value = info.defaults.presetId;

  const paperSelect = $("paper-select");
  for (const paper of info.presets.paper) {
    const option = document.createElement("option");
    option.value = paper.id;
    option.textContent = paper.label;
    paperSelect.appendChild(option);
  }
  paperSelect.value = state.paperId;

  renderSwatches();
  wireEvents();
  setStatus("Hazır");
}

function renderSwatches() {
  const container = $("swatches");
  container.innerHTML = "";
  for (const background of state.presets.backgrounds) {
    const button = document.createElement("button");
    button.className = "swatch";
    button.style.background = background.color;
    button.title = background.label;
    button.dataset.color = background.color;
    button.addEventListener("click", () => {
      const item = selected();
      if (!item) return;
      item.options.background = { type: "color", color: background.color };
      syncSwatches(background.color);
      scheduleRender();
    });
    container.appendChild(button);
  }
}

function syncSwatches(activeColor) {
  for (const el of $("swatches").querySelectorAll(".swatch")) {
    el.classList.toggle("active", el.dataset.color === activeColor);
  }
}

/* --------------------------------------------------------------- events */

function wireEvents() {
  $("btn-import").addEventListener("click", importImages);
  $("btn-import-2").addEventListener("click", importImages);
  $("btn-folder").addEventListener("click", importFolder);
  $("btn-sheet").addEventListener("click", openSheet);
  $("btn-close-sheet").addEventListener("click", () => ($("sheet-modal").hidden = true));
  $("btn-export").addEventListener("click", exportPhoto);
  $("btn-export-sheet").addEventListener("click", exportSheet);
  $("btn-batch").addEventListener("click", exportBatch);
  $("btn-update").addEventListener("click", async () => {
    setStatus("Güncelleme kuruluyor…");
    await window.studio.installUpdate();
  });
  window.studio.onUpdate(handleUpdate);
  $("btn-apply-all").addEventListener("click", applyToAll);
  window.studio.onBatchProgress((progress) => {
    if (progress.stage === "done") {
      setStatus("Toplu işlem tamamlandı");
      return;
    }
    setStatus(`İşleniyor ${progress.index + 1}/${progress.total} · ${progress.name}`);
  });

  $("preset-select").addEventListener("change", (event) => {
    const item = selected();
    if (!item) return;
    item.options.presetId = event.target.value;
    item.options.headRatio = null;
    const preset = state.presets.photo.find((p) => p.id === event.target.value);
    if (preset) $("head-range").value = String(Math.round(preset.headRatio * 100));
    syncLabels();
    scheduleRender();
  });

  bindRange("head-range", "head-value", (value) => `${value}%`, (item, value) => {
    item.options.headRatio = value / 100;
  });
  bindRange("shift-range", "shift-value", (value) => String(value), (item, value) => {
    item.options.eyeLineOffset = value / 100;
  });
  bindRange("zoom-range", "zoom-value", (value) => `${(value / 100).toFixed(2)}×`, (item, value) => {
    item.options.zoom = value / 100;
  });
  bindRange("offsetx-range", "offsetx-value", (value) => `${value}%`, (item, value) => {
    item.options.shiftX = value / 100;
  });
  bindRange("smooth-range", "smooth-value", (value) => String(value), (item, value) => {
    item.options.retouch.smooth = value;
  });
  bindRange("brightness-range", "brightness-value", (value) => String(value), (item, value) => {
    item.options.retouch.brightness = value;
  });
  bindRange("contrast-range", "contrast-value", (value) => String(value), (item, value) => {
    item.options.retouch.contrast = value;
  });
  bindRange("saturation-range", "saturation-value", (value) => String(value), (item, value) => {
    item.options.retouch.saturation = value;
  });

  $("bg-remove").addEventListener("change", (event) => {
    const item = selected();
    if (!item) return;
    item.options.removeBackground = event.target.checked;
    scheduleRender();
  });

  $("paper-select").addEventListener("change", (event) => {
    state.paperId = event.target.value;
    renderSheetPreview();
  });
  $("gap-range").addEventListener("input", (event) => {
    state.gapMm = Number(event.target.value);
    $("gap-value").textContent = event.target.value;
    renderSheetPreview();
  });
  $("cut-marks").addEventListener("change", (event) => {
    state.cutMarks = event.target.checked;
    renderSheetPreview();
  });

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
      event.preventDefault();
      importImages();
    }
    if (event.key === "Escape" && !$("sheet-modal").hidden) $("sheet-modal").hidden = true;
  });

  window.studio.onOpenFiles((paths) => addPaths(paths));

  let dragDepth = 0;
  document.addEventListener("dragenter", (event) => {
    event.preventDefault();
    dragDepth += 1;
    document.body.classList.add("dropping");
  });
  document.addEventListener("dragover", (event) => event.preventDefault());
  document.addEventListener("dragleave", (event) => {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove("dropping");
  });
  document.addEventListener("drop", async (event) => {
    event.preventDefault();
    dragDepth = 0;
    document.body.classList.remove("dropping");
    const paths = [...(event.dataTransfer?.files ?? [])]
      .map((file) => {
        try {
          return window.studio.pathForFile(file);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    if (paths.length) await addPaths(paths);
  });
}

function bindRange(rangeId, valueId, format, apply) {
  const range = $(rangeId);
  range.addEventListener("input", (event) => {
    const value = Number(event.target.value);
    $(valueId).textContent = format(value);
    const item = selected();
    if (!item) return;
    apply(item, value);
    scheduleRender();
  });
}

/* --------------------------------------------------------------- import */

async function importImages() {
  const result = await window.studio.pickImages();
  if (result.ok && result.paths.length) await addPaths(result.paths);
}

async function importFolder() {
  const folder = await window.studio.pickFolder();
  if (!folder.ok || !folder.path) return;
  if (!folder.files?.length) {
    toast("Klasörde desteklenen görüntü dosyası bulunamadı.", "error");
    return;
  }
  await addPaths(folder.files);
  toast(`${folder.files.length} fotoğraf kuyruğa eklendi.`, "ok");
}

async function addPaths(paths) {
  for (const filePath of paths) {
    const item = {
      id: uid(),
      path: filePath,
      name: fileName(filePath),
      thumb: null,
      analysis: null,
      meta: null,
      options: JSON.parse(JSON.stringify(state.defaults)),
      status: "pending",
    };
    state.items.push(item);
  }
  renderQueue();
  await processPending();
}

async function processPending() {
  const next = state.items.find((item) => item.status === "pending");
  if (!next) return;
  next.status = "loading";
  renderQueue();
  setStatus(`${next.name} inceleniyor…`);
  const result = await window.studio.analyze(next.path);
  if (!result.ok) {
    next.status = "error";
    toast(`${next.name}: ${result.error}`, "error");
    renderQueue();
    await processPending();
    return;
  }
  next.analysis = result.analysis;
  next.meta = result.meta;
  next.thumb = result.preview;
  next.status = "ready";
  renderQueue();
  setStatus("Hazır");
  if (!state.selectedId) selectItem(next.id);
  await processPending();
}

function renderQueue() {
  const queue = $("queue");
  queue.innerHTML = "";
  $("queue-count").textContent = String(state.items.length);
  if (state.items.length === 0) {
    queue.innerHTML = '<div class="queue-empty">Henüz fotoğraf yok.<br /><small>Fotoğraf Ekle ile başlayın.</small></div>';
    return;
  }
  for (const item of state.items) {
    const button = document.createElement("button");
    button.className = `thumb${item.id === state.selectedId ? " active" : ""}`;
    const faceCount = item.analysis?.faceCount ?? 0;
    const badge =
      item.status === "ready"
        ? `<span class="badge ${faceCount ? "ok" : "warn"}">${faceCount ? "yüz bulundu" : "yüz yok"}</span>`
        : item.status === "loading"
          ? '<span class="badge">işleniyor…</span>'
          : item.status === "error"
            ? '<span class="badge warn">hata</span>'
            : "";
    button.innerHTML = `
      <img src="${item.thumb ?? ""}" alt="" />
      <div class="thumb-meta">
        <div class="thumb-name">${item.name}</div>
        <div class="thumb-sub">${item.analysis ? `${item.analysis.width}×${item.analysis.height}` : "—"}</div>
        ${badge}
      </div>`;
    button.addEventListener("click", () => selectItem(item.id));
    queue.appendChild(button);
  }
}

/* -------------------------------------------------------------- select */

function selectItem(id) {
  state.selectedId = id;
  renderQueue();
  const item = selected();
  if (!item) return;
  $("empty-state").hidden = true;
  $("inspector-empty").hidden = true;
  $("inspector-body").hidden = false;
  $("preview").hidden = false;
  $("preset-select").value = item.options.presetId;
  $("head-range").value = String(Math.round((item.options.headRatio ?? defaultHead(item)) * 100));
  $("shift-range").value = String(Math.round((item.options.eyeLineOffset ?? 0) * 100));
  $("zoom-range").value = String(Math.round((item.options.zoom ?? 1) * 100));
  $("offsetx-range").value = String(Math.round((item.options.shiftX ?? 0.5) * 100));
  $("smooth-range").value = String(item.options.retouch.smooth);
  $("brightness-range").value = String(item.options.retouch.brightness);
  $("contrast-range").value = String(item.options.retouch.contrast);
  $("saturation-range").value = String(item.options.retouch.saturation);
  $("bg-remove").checked = item.options.removeBackground !== false;
  const preset = state.presets.photo.find((p) => p.id === item.options.presetId);
  syncSwatches(item.options.background?.color ?? preset?.background ?? "#ffffff");
  syncLabels();
  if (item.meta) showChecks(item.meta);
  if (item.thumb) $("preview").src = item.thumb;
  scheduleRender(true);
}

function defaultHead(item) {
  const preset = state.presets.photo.find((p) => p.id === item.options.presetId);
  return preset?.headRatio ?? 0.75;
}

function syncLabels() {
  $("head-value").textContent = `${$("head-range").value}%`;
  $("shift-value").textContent = $("shift-range").value;
  const zoom = Number($("zoom-range").value) / 100;
  $("zoom-value").textContent = `${zoom.toFixed(2)}×`;
  $("offsetx-value").textContent = `${$("offsetx-range").value}%`;
  $("smooth-value").textContent = $("smooth-range").value;
  $("brightness-value").textContent = $("brightness-range").value;
  $("contrast-value").textContent = $("contrast-range").value;
  $("saturation-value").textContent = $("saturation-range").value;
}

/* -------------------------------------------------------------- render */

let renderTimer = null;
function scheduleRender(immediate = false) {
  clearTimeout(renderTimer);
  const delay = immediate ? 0 : 220;
  renderTimer = setTimeout(() => renderPreview(), delay);
}

async function renderPreview() {
  const item = selected();
  if (!item || item.status !== "ready") return;
  const token = ++state.renderToken;
  $("preview-loading").hidden = false;
  try {
    const result = await window.studio.render(item.path, item.options, true);
    if (token !== state.renderToken) return;
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    $("preview").src = result.preview;
    item.meta = result.meta;
    showChecks(result.meta);
  } catch (error) {
    if (token === state.renderToken) toast(String(error), "error");
  } finally {
    if (token === state.renderToken) $("preview-loading").hidden = true;
  }
}

function showChecks(meta) {
  const container = $("checks");
  container.innerHTML = "";
  if (meta?.meb) {
    renderMebReport(meta.meb);
    setStatus(`MEB ${meta.outputWidth}×${meta.outputHeight} px · ${meta.dpi} DPI`);
    $("status-size").textContent = `${meta.outputWidth}×${meta.outputHeight} px`;
    $("status-dpi").textContent = `${meta.dpi} DPI`;
    return;
  }
  const checks = meta?.checks;
  if (!checks) return;
  const chip = (text, kind = "") => {
    const el = document.createElement("span");
    el.className = `check ${kind}`;
    el.innerHTML = text;
    container.appendChild(el);
  };
  if (checks.headRatio != null) chip(`Baş oranı <b>${(checks.headRatio * 100).toFixed(1)}%</b>`, checks.headRatio >= 0.7 && checks.headRatio <= 0.8 ? "ok" : "warn");
  if (checks.eyeLine != null) chip(`Göz hattı <b>${(checks.eyeLine * 100).toFixed(1)}%</b>`);
  chip(`Parlaklık <b>${Math.round(checks.brightness * 100)}</b>`);
  chip(`Keskinlik <b>${Math.round(checks.sharpness * 1000)}</b>`);
  for (const warning of checks.warnings) chip(warning.message, warning.level === "error" ? "error" : "warn");
  if (checks.warnings.length === 0) chip("Kontroller tamam", "ok");
  setStatus(`${meta.mm.width}×${meta.mm.height} mm · ${meta.outputWidth}×${meta.outputHeight} px`);
  $("status-size").textContent = `${meta.outputWidth}×${meta.outputHeight} px`;
  $("status-dpi").textContent = `${meta.dpi} DPI`;
}

/* -------------------------------------------------------------- export */

async function exportPhoto() {
  const item = selected();
  if (!item || item.status !== "ready") return;
  setBusy(true);
  const result = await window.studio.exportPhoto({
    path: item.path,
    options: item.options,
    baseName: item.name.replace(/\.[^.]+$/, ""),
  });
  setBusy(false);
  if (!result.ok) {
    toast(result.error, "error");
    return;
  }
  toast(`Kaydedildi: ${result.file}`, "ok");
}

function setBusy(value) {
  state.busy = value;
  $("btn-export").disabled = value;
  $("btn-export-sheet").disabled = value;
  $("btn-batch").disabled = value;
}

/* ---------------------------------------------------------------- batch */

async function applyToAll() {
  const item = selected();
  if (!item) return;
  const ready = state.items.filter((entry) => entry.status === "ready");
  for (const entry of ready) {
    entry.options = JSON.parse(JSON.stringify(item.options));
    entry.options.headRatio = item.options.headRatio;
  }
  renderQueue();
  toast(`Ayar ${ready.length} fotoğrafa uygulandı.`, "ok");
  scheduleRender(true);
}

async function exportBatch() {
  const ready = state.items.filter((item) => item.status === "ready");
  if (ready.length === 0) {
    toast("Kuyrukta işlenmiş fotoğraf yok.", "error");
    return;
  }
  if (state.busy) return;
  setBusy(true);
  setStatus(`Toplu işlem başladı · ${ready.length} fotoğraf`);
  const result = await window.studio.exportBatch({
    items: ready.map((item) => ({ path: item.path, options: item.options })),
    baseName: "vesikalik",
    zip: true,
  });
  setBusy(false);
  if (!result.ok) {
    setStatus("Hazır");
    toast(result.error, "error");
    return;
  }
  setStatus(`${result.count} fotoğraf kaydedildi`);
  const failed = result.failures?.length ?? 0;
  toast(
    `${result.count} fotoğraf kaydedildi${failed ? `, ${failed} hata` : ""} → ${result.folder}`,
    failed ? "error" : "ok",
  );
  if (result.archive) toast(`Arşiv: ${result.archive}`, "ok");
}

/* --------------------------------------------------------------- sheet */

async function openSheet() {
  const ready = state.items.filter((item) => item.status === "ready");
  if (ready.length === 0) {
    toast("Önce en az bir fotoğraf ekleyin.", "error");
    return;
  }
  $("sheet-modal").hidden = false;
  await renderSheetPreview();
}

let sheetTimer = null;
function renderSheetPreview() {
  clearTimeout(sheetTimer);
  sheetTimer = setTimeout(async () => {
    const ready = state.items.filter((item) => item.status === "ready");
    if (ready.length === 0) return;
    $("sheet-info").textContent = "Hazırlanıyor…";
    const result = await window.studio.renderSheet({
      paths: ready.map((item) => item.path),
      config: {
        paperId: state.paperId,
        gapMm: state.gapMm,
        cutMarks: state.cutMarks,
        options: ready[0]?.options,
      },
      preview: true,
    });
    if (!result.ok) {
      $("sheet-info").textContent = result.error;
      return;
    }
    $("sheet-image").src = result.preview;
    $("sheet-info").textContent = `${result.layout.count} fotoğraf · ${result.layout.cols}×${result.layout.rows} düzen · ${result.width}×${result.height} px`;
  }, 150);
}

async function exportSheet() {
  const ready = state.items.filter((item) => item.status === "ready");
  if (ready.length === 0) return;
  setBusy(true);
  const result = await window.studio.exportSheet({
    paths: ready.map((item) => item.path),
    config: {
      paperId: state.paperId,
      gapMm: state.gapMm,
      cutMarks: state.cutMarks,
      options: ready[0]?.options,
    },
    baseName: "baski",
  });
  setBusy(false);
  if (!result.ok) {
    toast(result.error, "error");
    return;
  }
  toast(`Baskı sayfası kaydedildi: ${result.file}`, "ok");
}

function renderMebReport(report) {
  const list = $("meb-rules");
  const score = $("meb-score");
  list.innerHTML = "";
  const blocking = report.rules.filter((rule) => !rule.advisory);
  const failed = blocking.filter((rule) => !rule.ok).length;
  score.textContent = failed === 0 ? "6/6 TAMAM" : `${blocking.length - failed}/${blocking.length} TAMAM`;
  score.classList.toggle("ok", failed === 0);

  for (const rule of report.rules) {
    const item = document.createElement("li");
    item.className = rule.ok ? "ok" : rule.advisory ? "info" : "bad";
    const mark = rule.ok ? "✓" : rule.advisory ? "!" : "✕";
    item.innerHTML = `<span class="mark">${mark}</span><span class="txt"><b>${rule.label}</b><small>${rule.detail}</small></span>`;
    list.appendChild(item);
  }

  const chip = (text, kind) => {
    const el = document.createElement("span");
    el.className = `check ${kind}`;
    el.innerHTML = text;
    $("checks").appendChild(el);
  };
  chip(failed === 0 ? "MEB kontrolleri <b>TAMAM</b>" : `<b>${failed}</b> kural hatası`, failed === 0 ? "ok" : "error");
  const head = report.rules.find((rule) => rule.id === "headSize");
  const eye = report.rules.find((rule) => rule.id === "eyeLine");
  if (head) chip(head.detail, head.ok ? "" : "warn");
  if (eye) chip(eye.detail, eye.ok ? "" : "warn");
}

function handleUpdate(status) {
  $("btn-update").hidden = true;
  if (status.state === "available") {
    setStatus(`Yeni sürüm bulundu (v${status.version}) · indiriliyor…`);
    return;
  }
  if (status.state === "downloading") {
    setStatus(`Güncelleme indiriliyor · %${status.percent}`);
    return;
  }
  if (status.state === "downloaded") {
    const button = $("btn-update");
    button.hidden = false;
    button.textContent = `Güncelle v${status.version}`;
    toast(`Yeni sürüm hazır (v${status.version}). Güncelle'ye bas.`, "ok");
    return;
  }
  if (status.state === "current") {
    setStatus("Sürüm güncel");
    return;
  }
  if (status.state === "error") {
    setStatus("Güncelleme denetlenemedi");
  }
}

function setStatus(text) {
  $("status-text").textContent = text;
}

init().catch((error) => toast(String(error), "error"));

// Gelistirme sirasinda CDP/otomasyon ile durumu incelemek icin.
Object.defineProperty(window, "__studio", {
  value: { state, selected, scheduleRender, renderPreview, exportPhoto, renderSheetPreview },
  enumerable: false,
});
