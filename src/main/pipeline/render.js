"use strict";

const sharp = require("sharp");
const { detectFaces } = require("./face");
const { segmentForeground, refineMask } = require("./matting");
const { getPreset, mmToPx, getPaper, BACKGROUNDS } = require("./presets");
const {
  measureBackground,
  measureSkin,
  normalizeSkinTone,
  removeRedEye,
  whitenBackground,
  whitenConnectedBackground,
  whitenLightBackground,
  borderIsLight,
  validateMeb,
} = require("./meb");

const MAX_OUTPUT_EDGE = 8000;

const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Yuz geometrisinden bas yuksekligi, cene ve tepe noktasini tahmin eder.
 * Oranlar yetiskin yuz antropometrisine dayanir; kullanici sliders ile ince ayar yapar.
 */
function faceMetrics(face) {
  const { leftEye, rightEye, rightMouth, leftMouth, nose } = face.landmarks;
  const eyeCenter = midpoint(leftEye, rightEye);
  const mouthCenter = midpoint(rightMouth, leftMouth);
  const eyeToMouth = Math.max(1, mouthCenter.y - eyeCenter.y);
  const chinY = mouthCenter.y + 0.95 * eyeToMouth;
  const headHeight = (chinY - eyeCenter.y) / 0.52;
  return {
    eyeCenter,
    mouthCenter,
    nose,
    eyeDistance: distance(leftEye, rightEye),
    eyeTilt: Math.abs(leftEye.y - rightEye.y) / Math.max(1, distance(leftEye, rightEye)),
    rollDegrees:
      (Math.atan2(
        (rightEye.x <= leftEye.x ? rightEye.y - leftEye.y : leftEye.y - rightEye.y),
        Math.abs(rightEye.x - leftEye.x),
      ) *
        180) /
      Math.PI,
    chinY,
    headHeight,
    headTopY: chinY - headHeight,
    box: face.box,
    score: face.score,
  };
}

async function normalizeImage(inputPath) {
  const { data, info } = await sharp(inputPath).rotate().toBuffer({ resolveWithObject: true });
  return { buffer: data, width: info.width, height: info.height };
}

/** Goruntudeki en buyuk yuzu dondurur (yoksa null). */
async function analyzePhoto(inputPath) {
  const img = await normalizeImage(inputPath);
  const faces = await detectFaces(img.buffer, img.width, img.height);
  if (faces.length === 0) {
    return { width: img.width, height: img.height, face: null, metrics: null, faceCount: 0 };
  }
  const best = faces.reduce((a, b) => (a.box.w * a.box.h >= b.box.w * b.box.h ? a : b));
  return {
    width: img.width,
    height: img.height,
    face: best,
    metrics: faceMetrics(best),
    faceCount: faces.length,
  };
}

function resolveBackground(options, preset) {
  const bg = options.background ?? {};
  if (bg.type === "color") {
    const presetBg = BACKGROUNDS.find((b) => b.color === preset.background) ?? BACKGROUNDS[0];
    return bg.color ?? presetBg.color;
  }
  return preset.background;
}

function hexToRgb(hex) {
  const value = hex.replace("#", "");
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

/**
 * Yuz olcumlerine gore kaynak goruntude kirpma dikdortgeni hesaplar.
 *
 * MEB modunda kadraj, antropometri yerine dogrudan yuz kutusuna gore kurulur:
 * kutu yuksekligi cikti yuksekliginin belirli bir orani olacak sekilde olceklenir
 * ve kutunun merkezi hedef noktaya oturtulur. Boylece "yuz ortalanmis olmali"
 * kurali her fotografa ayni sekilde saglanir.
 */
function computeCrop(metrics, preset, options, image = null) {
  const outW = mmToPx(preset.widthMm, preset.dpi);
  const outH = mmToPx(preset.heightMm, preset.dpi);

  // Kadrajı koru: fotoğraf zaten hedef orandaysa hiçbir kenarı kesilmez.
  // Oran tutmuyorsa (geniş/kare çekim) yüz oranlarına göre kadraj kurulur.
  const targetAspect = outW / outH;
  const sourceAspect = image && image.height > 0 ? image.width / image.height : 0;
  const aspectMatches =
    image && Math.abs(sourceAspect - targetAspect) / targetAspect < 0.05;
  const keepFrame =
    image &&
    Number.isFinite(image.width) &&
    (options.framing === "preserve" || (options.framing !== "fit" && aspectMatches));
  if (keepFrame) {
    return { left: 0, top: 0, width: image.width, height: image.height, outW, outH };
  }
  const zoom = Math.min(2.5, Math.max(0.6, options.zoom ?? 1));
  const shiftX = (options.shiftX ?? 0.5) - 0.5;
  const headRatio = options.headRatio ?? preset.headRatio;
  const eyeLine = preset.eyeLine;

  let cropW;
  let cropH;
  let anchorX;
  let anchorY;
  let anchorOffsetY;

  if (preset.meb && metrics) {
    // MEB şablonu: yüz yüksekliği ve göz hizası mm cinsinden tanımlı.
    const scale = (headRatio * outH) / Math.max(1, metrics.headHeight);
    cropW = outW / scale / zoom;
    cropH = outH / scale / zoom;
    anchorX = metrics.box ? metrics.box.x + metrics.box.w / 2 : metrics.eyeCenter.x;
    anchorY = metrics.eyeCenter.y;
    anchorOffsetY = (eyeLine * outH) / scale / zoom;
  } else {
    const anchor = metrics?.eyeCenter ?? { x: 0.5, y: 0.4 };
    const headHeight = metrics?.headHeight ?? outH * 0.5;
    const scale = (headRatio * outH) / Math.max(1, headHeight);
    cropW = outW / scale / zoom;
    cropH = outH / scale / zoom;
    anchorX = anchor.x;
    anchorY = anchor.y;
    anchorOffsetY = (eyeLine * outH + (options.eyeLineOffset ?? 0) * outH) / scale / zoom;
  }

  // Görüntüden büyük kırpma istenemez: taşan alan beyazla doldurulur ve
  // kenarlarda görünür beyaz çerçeve oluşur. Kırpmayı görüntüye sığdırıyoruz.
  let left = anchorX - cropW / 2 + shiftX * cropW;
  let top = anchorY - anchorOffsetY;

  if (image && Number.isFinite(image.width) && Number.isFinite(image.height)) {
    const maxW = image.width * 0.998;
    const maxH = image.height * 0.998;
    const fit = Math.min(1, maxW / cropW, maxH / cropH);
    if (fit < 1) {
      cropW *= fit;
      cropH *= fit;
      left = anchorX - cropW / 2 + shiftX * cropW;
      top = anchorY - anchorOffsetY * fit;
    }
    left = Math.max(0, Math.min(left, image.width - cropW));
    top = Math.max(0, Math.min(top, image.height - cropH));
  }

  return { left, top, width: cropW, height: cropH, outW, outH };
}

/** Cikti kadraji kaynagin tamami mi? (cerceve korunuyorsa donus uygulanmaz) */
function keepFullFrame(options, image) {
  const preset = getPreset(options.presetId);
  const outW = mmToPx(preset.widthMm, preset.dpi);
  const outH = mmToPx(preset.heightMm, preset.dpi);
  const target = outW / outH;
  const source = image.width / image.height;
  const matches = Math.abs(source - target) / target < 0.05;
  return options.framing === "preserve" || (options.framing !== "fit" && matches);
}


/**
 * Görüntüyü (dx, dy) kadar kaydırır; boşalan alan beyazla doldurulur.
 * Beyaz zemin üzerinde birkaç piksellik kayma görünmez, ama yüzü tam orta
 * çizgiye oturtmaya yarar. Kırpma veya ölçek değişimi yapılmaz.
 */
function shiftImage(rgb, width, height, dx, dy) {
  const ox = Math.round(dx);
  const oy = Math.round(dy);
  if (!ox && !oy) return rgb;
  const out = Buffer.alloc(width * height * 3, 255);
  for (let y = 0; y < height; y += 1) {
    const sy = y - oy;
    if (sy < 0 || sy >= height) continue;
    const x0 = Math.max(0, -ox);
    const x1 = Math.min(width, width - ox);
    if (x1 <= x0) continue;
    const srcStart = (sy * width + x0) * 3;
    const dstStart = (y * width + x0 + ox) * 3;
    rgb.copy(out, dstStart, srcStart, srcStart + (x1 - x0) * 3);
  }
  return out;
}

/** Kaynak koordinatlarini cikti koordinatina cevirir. */
function toOutputBox(box, rect, width, height) {
  return {
    x: ((box.x - rect.left) / rect.width) * width,
    y: ((box.y - rect.top) / rect.height) * height,
    w: (box.w / rect.width) * width,
    h: (box.h / rect.height) * height,
  };
}

function toOutputPoint(point, rect, width, height) {
  return {
    x: ((point.x - rect.left) / rect.width) * width,
    y: ((point.y - rect.top) / rect.height) * height,
  };
}

/**
 * Kaynak goruntuden verilen dikdortgeni alir; disari tasarsa arka plan rengiyle doldurur.
 */
async function extractRegion(buffer, width, height, rect, fillRgb) {
  // Ongorulen dikdortgen goruntu disina tasabilir. Gorunen parcayi kirpip
  // arka plan rengindeki tuvale yerlestiriyoruz; boylece alan her zaman gecerli olur.
  const left = Math.round(rect.left);
  const top = Math.round(rect.top);
  const w = Math.max(2, Math.round(rect.width));
  const h = Math.max(2, Math.round(rect.height));

  const sx = Math.max(0, left);
  const sy = Math.max(0, top);
  const ex = Math.min(width, left + w);
  const ey = Math.min(height, top + h);
  const cw = ex - sx;
  const ch = ey - sy;

  const canvas = sharp({ create: { width: w, height: h, channels: 3, background: fillRgb } });
  if (cw <= 0 || ch <= 0) return canvas.png().toBuffer();

  const part = await sharp(buffer).extract({ left: sx, top: sy, width: cw, height: ch }).toBuffer();
  return canvas.composite([{ input: part, left: sx - left, top: sy - top }]).png().toBuffer();
}

function applyRetouch(pipeline, retouch = {}) {
  let out = pipeline;
  const brightness = 1 + (retouch.brightness ?? 0) / 100;
  const saturation = 1 + (retouch.saturation ?? 0) / 100;
  if (brightness !== 1 || saturation !== 1) {
    out = out.modulate({ brightness, saturation });
  }
  if (retouch.contrast) {
    const c = retouch.contrast / 100;
    const factor = 1 + c;
    const offset = 128 * (1 - factor);
    out = out.linear(factor, offset);
  }
  if (retouch.sharpen) {
    out = out.sharpen({ sigma: 0.6 + (retouch.sharpen / 100) * 1.2 });
  }
  return out;
}

/**
 * Yumusatma icin yumusak kenarli elips maske (0..1). Yuz kutusuna gore olceklenir.
 */
function ellipseMask(width, height, box, strength = 1) {
  const mask = new Float32Array(width * height);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const rx = Math.max(8, box.w * 0.62);
  const ry = Math.max(8, box.h * 0.74);
  const inner = 0.85;
  const outer = 1.25;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      const t = Math.min(1, Math.max(0, (outer - d) / (outer - inner)));
      mask[y * width + x] = t * strength;
    }
  }
  return mask;
}

/**
 * Maskeyle sinirli cilt yumusatma: bulanik kopyayi alfa ile harmanlar.
 */
async function applySmoothing(buffer, width, height, mask, amount) {
  const k = Math.min(0.8, (amount / 100) * 0.8);
  if (k <= 0) return buffer;
  const blurred = await sharp(buffer)
    .blur(1.2 + k * 4.5)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = blurred.data;
  for (let i = 0; i < width * height; i += 1) {
    const a = Math.round(255 * k * (mask ? mask[i] : 1));
    if (a < pixels[i * 4 + 3]) pixels[i * 4 + 3] = a;
  }
  const layer = await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return sharp(buffer).composite([{ input: layer, blend: "over" }]).png().toBuffer();
}

/**
 * MEB onarimlari: beyaz arka plan, kırmızı göz temizliği, ten rengi dengeleme.
 * Ardından son görüntü üzerinde kuralları yeniden ölçer.
 */
async function applyMebFixes({ buffer, width, height, rect, face, mask, options, backgroundMode = "matte" }) {
  const meb = options.meb ?? {};

  // Son ölçekte kalan baş eğikliğini düzelt: MEB şablonu gözlerin aynı
  // seviyede olmasını istiyor. Düzeltme çıktı çözünürlüğünde yapılır ki
  // doğrulayıcının gördüğü geometri ile birebir örtüşsün.
  if (meb.level !== false) {
    const probe = await detectFaces(buffer, width, height);
    if (probe.length) {
      const p = probe.reduce((a, b) => (a.box.w * a.box.h >= b.box.w * b.box.h ? a : b));
      const { leftEye, rightEye } = p.landmarks;
      const [eyeA, eyeB] = rightEye.x <= leftEye.x ? [rightEye, leftEye] : [leftEye, rightEye];
      const tilt = (Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x) * 180) / Math.PI;
      if (Math.abs(tilt) > 0.4 && Math.abs(tilt) < 15) {
        buffer = await sharp(buffer)
          .rotate(-tilt, { background: "#ffffff" })
          .resize(width, height, { fit: "cover", position: "centre" })
          .png()
          .toBuffer();
      }
    }
  }

  const { data } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgb = Buffer.from(data);

  if (meb.whiten !== false) {
    if (backgroundMode === "whiten" || !mask) {
      whitenLightBackground(rgb, width, height);
    } else {
      whitenBackground(rgb, width, height, mask);
      whitenLightBackground(rgb, width, height);
    }
  }

  const faceBoxOut = face ? toOutputBox(face.box, rect, width, height) : null;
  const tracked = { redEye: null, skinTone: null };

  if (meb.redEye !== false && face) {
    const eyes = [
      toOutputPoint(face.landmarks.leftEye, rect, width, height),
      toOutputPoint(face.landmarks.rightEye, rect, width, height),
    ];
    const eyeDistance = Math.hypot(eyes[0].x - eyes[1].x, eyes[0].y - eyes[1].y);
    tracked.redEye = removeRedEye(rgb, width, height, eyes, eyeDistance);
  }

  if (meb.skinTone !== false && faceBoxOut) {
    tracked.skinTone = normalizeSkinTone(rgb, width, height, faceBoxOut);
  }

  // Yüz kutusunun merkezini tam orta noktaya getir (hem yatay hem dikey).
  // Kayma birkaç pikseldir; kırpma ve ölçek değişimi yoktur, boşluk beyazdır.
  let alignedRgb = rgb;
  if (meb.center !== false) {
    const nudge = ((options.shiftX ?? 0.5) - 0.5) * width * 0.12;
    const limitX = width * 0.06;
    const limitY = height * 0.04;
    let totalDx = 0;
    let totalDy = 0;
    // Dedektör kaydırmadan sonra kutuyu bir miktar oynattığı için iki geçiş.
    for (let pass = 0; pass < 2; pass += 1) {
      const encoded = await sharp(alignedRgb, {
        raw: { width, height, channels: 3 },
      })
        .png()
        .toBuffer();
      const probe = await detectFaces(encoded, width, height);
      if (!probe.length) break;
      const box = probe[0].box;
      const dx = Math.max(
        -limitX,
        Math.min(
          limitX,
          Math.round(width / 2 - (box.x + box.w / 2) + (pass === 0 ? nudge : 0)),
        ),
      );
      const dy = Math.max(
        -limitY,
        Math.min(limitY, Math.round(height / 2 - (box.y + box.h / 2))),
      );
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) break;
      alignedRgb = shiftImage(alignedRgb, width, height, dx, dy);
      totalDx += dx;
      totalDy += dy;
    }
    tracked.center = { dx: totalDx, dy: totalDy };
  }

  const fixedBuffer = await sharp(alignedRgb, {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();

  // Dogrulama: MEB denetleyicisinin gordugu son dosya uzerinden.
  const outFaces = await detectFaces(fixedBuffer, width, height);
  const best = outFaces.length
    ? outFaces.reduce((a, b) => (a.box.w * a.box.h >= b.box.w * b.box.h ? a : b))
    : null;
  const skin = best ? measureSkin(rgb, width, height, best.box) : null;
  const eyePoints = best ? [best.landmarks.leftEye, best.landmarks.rightEye] : [];
  const eyeDistance = best ? Math.hypot(eyePoints[0].x - eyePoints[1].x, eyePoints[0].y - eyePoints[1].y) : 0;
  const background = measureBackground(rgb, width, height, best?.box ?? null);
  const outMetrics = best ? faceMetrics(best) : null;

  // Taç noktası: beyazlatılmış görüntüde ilk kez belirgin ölçüde beyaz
  // olmayan satır. Hem maskeli hem maskesiz modda aynı şekilde çalışır.
  let crownY = null;
  {
    const need = Math.max(2, Math.round(width * 0.06));
    for (let y = 0; y < height && crownY === null; y += 1) {
      let nonWhite = 0;
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3;
        if (!(rgb[i] > 246 && rgb[i + 1] > 246 && rgb[i + 2] > 246)) nonWhite += 1;
      }
      if (nonWhite > need) crownY = y;
    }
  }
  const report = validateMeb({
    width,
    height,
    faces: outFaces,
    skin,
    eyeDistance,
    eyePoints,
    background,
    rgb,
    metrics: outMetrics,
    crownY,
  });

  return {
    buffer: fixedBuffer,
    report: {
      ...report,
      fixes: tracked,
      background,
      skin,
    },
  };
}

/**
 * Fotografi preset'e gore isler.
 * @returns {Promise<{buffer: Buffer, width: number, height: number, meta: object}>}
 */
async function renderPhoto(inputPath, options, { preview = false } = {}) {
  const preset = getPreset(options.presetId);
  let img = await normalizeImage(inputPath);
  let faces = await detectFaces(img.buffer, img.width, img.height);
  let face = faces.length
    ? faces.reduce((a, b) => (a.box.w * a.box.h >= b.box.w * b.box.h ? a : b))
    : null;

  // MEB sablonu gozlerin ayni seviyede olmasini istiyor: bas egikligini duzelt.
  if (preset.meb && face && options.meb?.level !== false && !keepFullFrame(options, img)) {
    const { leftEye, rightEye } = face.landmarks;
    const [eyeA, eyeB] = rightEye.x <= leftEye.x ? [rightEye, leftEye] : [leftEye, rightEye];
    const roll = (Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x) * 180) / Math.PI;
    if (Math.abs(roll) > 0.4 && Math.abs(roll) < 25) {
      const rotated = await sharp(img.buffer)
        .rotate(-roll, { background: { r: 255, g: 255, b: 255 } })
        .toBuffer({ resolveWithObject: true });
      img = { buffer: rotated.data, width: rotated.info.width, height: rotated.info.height };
      faces = await detectFaces(img.buffer, img.width, img.height);
      face = faces.length ? faces.reduce((a, b) => (a.box.w * a.box.h >= b.box.w * b.box.h ? a : b)) : null;
    }
  }
  const metrics = face ? faceMetrics(face) : null;

  const bgHex = resolveBackground(options, preset);
  const fillRgb = hexToRgb(bgHex);
  const rect = computeCrop(metrics, preset, options || {}, img);

  const cropped = await extractRegion(img.buffer, img.width, img.height, rect, fillRgb);
  const outW = Math.min(MAX_OUTPUT_EDGE, rect.outW);
  const outH = Math.min(MAX_OUTPUT_EDGE, rect.outH);
  // MEB'de çıktı zaten küçük (394x512); doğrulama birebir olmalı, küçültme yok.
  const renderW = preview && !preset.meb ? Math.min(outW, 460) : outW;
  const renderH = Math.round((renderW / outW) * outH);

  // Korunan kadrajda oran bozulmasın diye kırp-ve-sığdır; aksi halde ger.
  const resizeFit = rect.width === img.width && rect.height === img.height ? "cover" : "fill";
  const base = sharp(cropped).resize(renderW, renderH, { fit: resizeFit });
  const normalizedCrop = await base.toBuffer({ resolveWithObject: true });
  // Olcumler arka plan degistirilmeden once, kirpilmis gercek fotograf uzerinde yapilir.
  const stats = await imageStats(normalizedCrop.data);

  // Açık ve nötr zeminli fotoğraflarda AI maskesi boyun/çene altını siliyor;
  // bu durumda maske yerine yalnızca zemin beyazlatılır.
  let backgroundMode = options.backgroundMode ?? "auto";
  if (backgroundMode === "auto") {
    // normalizedCrop.data kodlanmış görüntüdür; zemin kararı için ham piksel gerekir.
    const probe = await sharp(normalizedCrop.data)
      .resize(196, 256, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    backgroundMode = borderIsLight(probe.data, probe.info.width, probe.info.height) ? "whiten" : "matte";
  }

  let compositeBuffer = normalizedCrop.data;
  let cutout = null;
  let foregroundMask = null;
  if (options.removeBackground !== false && backgroundMode === "matte") {
    const alpha = await segmentForeground(compositeBuffer, renderW, renderH);
    const refined = refineMask(alpha, 0.4);
    foregroundMask = refined;
    const rgba = await sharp(compositeBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixels = rgba.data;
    for (let i = 0; i < refined.length; i += 1) {
      pixels[i * 4 + 3] = Math.round(refined[i] * 255 * (pixels[i * 4 + 3] / 255));
    }
    cutout = await sharp(pixels, { raw: { width: renderW, height: renderH, channels: 4 } }).png().toBuffer();
    compositeBuffer = await sharp({
      create: { width: renderW, height: renderH, channels: 3, background: fillRgb },
    })
      .composite([{ input: cutout, blend: "over" }])
      .png()
      .toBuffer();
  }

  // Cilt yumusatma: maske varsa yalnizca kisi uzerinde, yoksa yuz elipsi icinde.
  const smoothAmount = options.retouch?.smooth ?? 0;
  let workingBuffer = compositeBuffer;
  if (smoothAmount > 0) {
    let mask = foregroundMask;
    if (!mask && face) {
      mask = ellipseMask(renderW, renderH, {
        x: ((face.box.x - rect.left) / rect.width) * renderW,
        y: ((face.box.y - rect.top) / rect.height) * renderH,
        w: (face.box.w / rect.width) * renderW,
        h: (face.box.h / rect.height) * renderH,
      });
    }
    workingBuffer = await applySmoothing(workingBuffer, renderW, renderH, mask, smoothAmount);
  }

  let pipeline = sharp(workingBuffer);
  pipeline = applyRetouch(pipeline, options.retouch);
  let processedBuffer = await pipeline.png().toBuffer();

  let mebReport = null;
  if (preset.meb && options.meb?.enabled !== false) {
    const fixed = await applyMebFixes({
      buffer: processedBuffer,
      width: renderW,
      height: renderH,
      rect,
      face,
      mask: foregroundMask,
      options,
      backgroundMode,
    });
    processedBuffer = fixed.buffer;
    mebReport = fixed.report;
  }

  const finalBuffer =
    preview && !preset.meb
      ? await sharp(processedBuffer).jpeg({ quality: 82 }).toBuffer()
      : await sharp(processedBuffer).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).withMetadata({ density: preset.dpi }).toBuffer();

  const checks = buildChecks({
    preset,
    metrics,
    rect,
    outW,
    outH,
    stats,
    faceCount: faces.length,
  });

  return {
    buffer: finalBuffer,
    width: renderW,
    height: renderH,
    meta: {
      preset: preset.id,
      outputWidth: outW,
      outputHeight: outH,
      dpi: preset.dpi,
      mm: { width: preset.widthMm, height: preset.heightMm },
      faceCount: faces.length,
      faceScore: face?.score ?? null,
      metrics: metrics
        ? {
            eyeCenter: metrics.eyeCenter,
            chinY: metrics.chinY,
            headTopY: metrics.headTopY,
            headHeight: metrics.headHeight,
            eyeDistance: metrics.eyeDistance,
          }
        : null,
      checks,
      meb: mebReport,
    },
  };
}

/** Kucuk bir gri tonlamali kopya uzerinden parlaklik, kontrast ve keskinlik olcer. */
async function imageStats(buffer) {
  const { data, info } = await sharp(buffer)
    .greyscale()
    .resize(240, 240, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i += 1) {
    sum += data[i];
    sumSq += data[i] * data[i];
  }
  const n = data.length;
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  let gradient = 0;
  const w = info.width;
  const h = info.height;
  for (let y = 1; y < h; y += 1) {
    for (let x = 1; x < w; x += 1) {
      const i = y * w + x;
      gradient += Math.abs(data[i] - data[i - 1]) + Math.abs(data[i] - data[i - w]);
    }
  }
  return {
    brightness: mean / 255,
    contrast: Math.sqrt(variance) / 255,
    sharpness: gradient / (w * h * 2 * 255),
  };
}

function buildChecks({ preset, metrics, rect, outW, outH, stats, faceCount }) {
  const warnings = [];
  const headRatio = metrics ? metrics.headHeight / (rect.height) : null;
  const eyeLineActual = metrics ? (metrics.eyeCenter.y - rect.top) / rect.height : null;
  const eyeOffsetX = metrics ? (metrics.eyeCenter.x - rect.left) / rect.width - 0.5 : null;

  if (faceCount === 0) warnings.push({ level: "error", code: "no-face", message: "Yuz bulunamadi; kirpma elle ayarlanmali." });
  if (faceCount > 1) warnings.push({ level: "warn", code: "multi-face", message: `${faceCount} yuz bulundu; en buyugu kullanildi.` });
  if (headRatio !== null) {
    const [lo, hi] = preset.headRatioRange;
    if (headRatio < lo - 0.02 || headRatio > hi + 0.02) {
      warnings.push({
        level: "warn",
        code: "head-size",
        message: `Bas orani ${(headRatio * 100).toFixed(1)}% (beklenen ${(lo * 100).toFixed(0)}-${(hi * 100).toFixed(0)}%).`,
      });
    }
  }
  if (eyeLineActual !== null) {
    const [lo, hi] = preset.eyeLineRange;
    if (eyeLineActual < lo - 0.02 || eyeLineActual > hi + 0.02) {
      warnings.push({
        level: "warn",
        code: "eye-line",
        message: `Goz hatti ${(eyeLineActual * 100).toFixed(1)}% (beklenen ${(lo * 100).toFixed(0)}-${(hi * 100).toFixed(0)}%).`,
      });
    }
  }
  if (eyeOffsetX !== null && Math.abs(eyeOffsetX) > 0.06) {
    warnings.push({ level: "warn", code: "centering", message: "Yuz yatayda tam ortalanmis degil." });
  }
  if (stats.brightness < 0.32) warnings.push({ level: "warn", code: "dark", message: "Fotograf karanlik." });
  if (stats.brightness > 0.82) warnings.push({ level: "warn", code: "bright", message: "Fotograf fazla parlak." });
  if (stats.sharpness < 0.012) warnings.push({ level: "warn", code: "blur", message: "Fotograf odakta degil gibi gorunuyor." });
  if (stats.contrast < 0.08) warnings.push({ level: "warn", code: "flat", message: "Kontrast dusuk." });

  return {
    headRatio,
    eyeLine: eyeLineActual,
    eyeOffsetX,
    brightness: stats.brightness,
    contrast: stats.contrast,
    sharpness: stats.sharpness,
    ok: warnings.every((w) => w.level !== "error"),
    warnings,
  };
}

/**
 * Baski sayfasi (N-up) olusturur.
 * @param {string[]} paths islenmis fotograf dosyalari veya kaynak yollar
 * @param {{paperId?: string, options?: object, label?: boolean}} config
 */
async function renderSheet(paths, config = {}) {
  const paper = getPaper(config.paperId);
  const preset = getPreset(config.options?.presetId);
  const dpi = config.dpi ?? paper.dpi;
  const gapMm = config.gapMm ?? 3;
  const marginMm = config.marginMm ?? 5;
  const cutMarks = config.cutMarks !== false;

  const paperW = mmToPx(paper.widthMm, dpi);
  const paperH = mmToPx(paper.heightMm, dpi);
  const photoW = mmToPx(preset.widthMm, dpi);
  const photoH = mmToPx(preset.heightMm, dpi);
  const gap = mmToPx(gapMm, dpi);
  const margin = mmToPx(marginMm, dpi);

  const cols = Math.max(1, Math.floor((paperW - 2 * margin + gap) / (photoW + gap)));
  const rows = Math.max(1, Math.floor((paperH - 2 * margin + gap) / (photoH + gap)));
  const capacity = cols * rows;

  const items = [];
  for (let i = 0; i < Math.min(paths.length, capacity); i += 1) {
    const rendered = await renderPhoto(paths[i], config.options ?? {}, { preview: false });
    items.push(await sharp(rendered.buffer).resize(photoW, photoH, { fit: "fill" }).png().toBuffer());
  }

  const marks = [];
  if (cutMarks) {
    const lineColor = { r: 190, g: 190, b: 190 };
    const thickness = Math.max(1, Math.round(dpi / 300));
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x = margin + c * (photoW + gap);
        const y = margin + r * (photoH + gap);
        if (x + photoW > paperW || y + photoH > paperH) continue;
        marks.push({ x: x - gap / 2, y, h: photoH, color: lineColor, thickness });
        marks.push({ x, y: y - gap / 2, w: photoW, color: lineColor, thickness });
      }
    }
  }

  const composites = items.map((input, index) => {
    const c = index % cols;
    const r = Math.floor(index / cols);
    return { input, left: margin + c * (photoW + gap), top: margin + r * (photoH + gap) };
  });

  for (const m of marks) {
    const width = m.w ?? m.thickness;
    const height = m.h ?? m.thickness;
    const svg = Buffer.from(
      `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="${width}" height="${height}" fill="rgb(${m.color.r},${m.color.g},${m.color.b})"/></svg>`,
    );
    composites.push({ input: svg, left: Math.round(m.x), top: Math.round(m.y) });
  }

  const buffer = await sharp({
    create: { width: paperW, height: paperH, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite(composites)
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
    .withMetadata({ density: dpi })
    .toBuffer();

  return {
    buffer,
    width: paperW,
    height: paperH,
    layout: { cols, rows, capacity, count: items.length, gapMm, marginMm },
  };
}

module.exports = { analyzePhoto, renderPhoto, renderSheet, faceMetrics, computeCrop, mmToPx };
