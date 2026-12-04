"use strict";

/**
 * MEB biyometrik fotoğraf kuralları.
 *
 * Ölçü: 2,5 x 3,25 cm · 400 DPI · 394 x 512 piksel
 * Kurallar:
 *   1. Açık ton arka plan (beyaz)
 *   2. Tanımlanabilir yüz
 *   3. Birden fazla yüz olmamalı
 *   4. Geçerli ten rengi
 *   5. Kırmızı göz olmamalı
 *   6. Yüz ortalanmış olmalı
 *
 * Bu modül, MEB denetleyicisinin yaptığı ölçümleri taklit eder ve fotoğrafı
 * bu ölçümlere göre onarır.
 */

const RULES = {
  background: "Açık ton arka plan olmalıdır",
  facePresent: "Resimde tanımlanabilir yüz bulunmalıdır",
  singleFace: "Resimde birden fazla yüz olmamalıdır",
  skinTone: "Geçerli ten rengi olmalıdır",
  redEye: "Kırmızı göz olmamalı",
  centered: "Yüz ortalanmış olmalıdır",
  headSize: "Yüz yüksekliği 17,3–19,5 mm olmalıdır",
  eyeLine: "Göz hizası 17,3–19,5 mm olmalıdır",
  eyeLevel: "Gözler aynı seviyede olmalıdır",
};

/* ------------------------------------------------------------------ renk */

function rgbToYCbCr(r, g, b) {
  return {
    y: 0.299 * r + 0.587 * g + 0.114 * b,
    cb: 128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
    cr: 128 + 0.5 * r - 0.418688 * g - 0.081312 * b,
  };
}

function yCbCrToRgb(y, cb, cr) {
  return [
    y + 1.402 * (cr - 128),
    y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128),
    y + 1.772 * (cb - 128),
  ];
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/**
 * Yüz bölgesinin ortalama ten rengini ölçer.
 * @param {Buffer|Uint8Array} rgb 3 kanallı ham veri
 */
function measureSkin(rgb, width, height, faceBox) {
  const inset = 0.22;
  const x0 = Math.max(0, Math.round(faceBox.x + faceBox.w * inset));
  const x1 = Math.min(width, Math.round(faceBox.x + faceBox.w * (1 - inset)));
  const y0 = Math.max(0, Math.round(faceBox.y + faceBox.h * inset));
  const y1 = Math.min(height, Math.round(faceBox.y + faceBox.h * (1 - inset)));
  let sumCb = 0;
  let sumCr = 0;
  let sumY = 0;
  let sumSat = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 40));
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * width + x) * 3;
      const r = rgb[i];
      const g = rgb[i + 1];
      const b = rgb[i + 2];
      const { y: Y, cb, cr } = rgbToYCbCr(r, g, b);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      sumCb += cb;
      sumCr += cr;
      sumY += Y;
      sumSat += max === 0 ? 0 : (max - min) / max;
      count += 1;
    }
  }
  if (count === 0) return null;
  return {
    cb: sumCb / count,
    cr: sumCr / count,
    luma: sumY / count,
    saturation: sumSat / count,
    samples: count,
  };
}

// Yetişkin ten rengi için kabul aralıkları (8 bit YCbCr).
const SKIN_TARGET = { cb: 109, cr: 149 };
const SKIN_RANGE = { cb: [94, 126], cr: [132, 165], saturation: [0.07, 0.68], luma: [55, 232] };

/**
 * Fotoğrafın genel renk dengesini yüz tenine göre düzeltir.
 * Sadece aralık dışına çıkmış görüntülere dokunur.
 */
function normalizeSkinTone(rgb, width, height, faceBox, strength = 0.65) {
  const skin = measureSkin(rgb, width, height, faceBox);
  if (!skin) return { changed: false, before: null, after: null };

  const inRange =
    skin.cb >= SKIN_RANGE.cb[0] &&
    skin.cb <= SKIN_RANGE.cb[1] &&
    skin.cr >= SKIN_RANGE.cr[0] &&
    skin.cr <= SKIN_RANGE.cr[1] &&
    skin.saturation >= SKIN_RANGE.saturation[0] &&
    skin.saturation <= SKIN_RANGE.saturation[1];
  if (inRange) return { changed: false, before: skin, after: skin };

  // Hedefe doğru sınırlı kaydırma; aşırı düzeltmeden kaçınmak için ±26 ile sınırlı.
  const shiftCb = Math.max(-26, Math.min(26, (SKIN_TARGET.cb - skin.cb) * strength));
  const shiftCr = Math.max(-26, Math.min(26, (SKIN_TARGET.cr - skin.cr) * strength));

  for (let i = 0; i < rgb.length; i += 3) {
    const { y, cb, cr } = rgbToYCbCr(rgb[i], rgb[i + 1], rgb[i + 2]);
    const [r, g, b] = yCbCrToRgb(y, cb + shiftCb, cr + shiftCr);
    rgb[i] = clamp255(Math.round(r));
    rgb[i + 1] = clamp255(Math.round(g));
    rgb[i + 2] = clamp255(Math.round(b));
  }

  return { changed: true, before: skin, after: measureSkin(rgb, width, height, faceBox), shift: { cb: shiftCb, cr: shiftCr } };
}

/* --------------------------------------------------------------- kırmızı göz */

/**
 * Gerçek kırmızı göz pikseli: kırmızı kanal baskın, yeşil/mavi düşük ve piksel
 * karanlık. Bu koşullar cildi (G yüksek) ve göz akını (parlak) dışarıda bırakır.
 */
function isRedEyePixel(r, g, b, { redness = 95, maxChannel = 95, maxLuma = 125, minRed = 140 } = {}) {
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return r - Math.max(g, b) > redness && r > minRed && g < maxChannel && b < maxChannel && luma < maxLuma;
}

function redPixelCount(rgb, width, height, eyes, radius) {
  let count = 0;
  let total = 0;
  for (const eye of eyes) {
    const cx = Math.round(eye.x);
    const cy = Math.round(eye.y);
    for (let y = cy - radius; y <= cy + radius; y += 1) {
      if (y < 0 || y >= height) continue;
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        if (x < 0 || x >= width) continue;
        const i = (y * width + x) * 3;
        total += 1;
        if (isRedEyePixel(rgb[i], rgb[i + 1], rgb[i + 2])) count += 1;
      }
    }
  }
  return { count, total, ratio: total === 0 ? 0 : count / total };
}

/**
 * Göz bölgesindeki kırmızı baskın pikselleri nötrleştirir (pupil karartma).
 * @returns {{fixed:number, before:object, after:object}}
 */
function removeRedEye(rgb, width, height, eyes, eyeDistance) {
  const radius = Math.max(3, Math.round(eyeDistance * 0.15));
  const before = redPixelCount(rgb, width, height, eyes, radius);
  let fixed = 0;

  for (const eye of eyes) {
    const cx = Math.round(eye.x);
    const cy = Math.round(eye.y);
    for (let y = cy - radius; y <= cy + radius; y += 1) {
      if (y < 0 || y >= height) continue;
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        if (x < 0 || x >= width) continue;
        const dx = (x - cx) / radius;
        const dy = (y - cy) / radius;
        if (dx * dx + dy * dy > 1) continue;
        const i = (y * width + x) * 3;
        const r = rgb[i];
        const g = rgb[i + 1];
        const b = rgb[i + 2];
        if (isRedEyePixel(r, g, b, { redness: 90, maxChannel: 105, maxLuma: 135, minRed: 135 })) {
          // Kırmızıyı at, parlaklığı koru: pupil doğal koyuluğunda kalır.
          const neutral = Math.round((g + b) / 2);
          rgb[i] = neutral;
          rgb[i + 1] = neutral;
          rgb[i + 2] = neutral;
          fixed += 1;
        }
      }
    }
  }

  return { fixed, before, after: redPixelCount(rgb, width, height, eyes, radius), radius };
}

/* -------------------------------------------------------------- arka plan */

/**
 * Arka planı, başın çevresindeki gerçek zemin bölgesinden ölçer.
 *
 * Fotoğrafın alt kısmı omuz/giysi ile dolu olduğu için tüm kenar halkası
 * yanıltıcı olur. MEB denetleyicisi de arka planı yüzün etrafından örnekler;
 * bu yüzden üst bölgede, baş+saç elipsinin dışında kalan pikseller ölçülür.
 */
function measureBackground(rgb, width, height, faceBox = null) {
  let light = 0;
  let total = 0;
  let sum = 0;
  let worst = 255;

  const sample = (x, y) => {
    const i = (y * width + x) * 3;
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    total += 1;
    sum += luma;
    if (min > 232 && max - min < 14) light += 1;
    if (luma < worst) worst = luma;
  };

  // Yüz kutusu kareyi dolduruyorsa elips neredeyse her yeri kaplar ve hiç
  // örnek kalmaz; bu durumda köşe yamalarına düşülür.
  const boxArea = faceBox ? (faceBox.w * faceBox.h) / (width * height) : 0;
  if (faceBox && boxArea < 0.5) {
    const cx = faceBox.x + faceBox.w / 2;
    const cy = faceBox.y + faceBox.h * 0.52;
    const rx = Math.max(8, faceBox.w * 1.08);
    const ry = Math.max(8, faceBox.h * 1.22);
    const limitY = Math.min(height, Math.round(faceBox.y + faceBox.h * 1.15));
    for (let y = 0; y < limitY; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy < 1) continue; // baş ve saç bölgesi
        sample(x, y);
      }
    }
  } else {
    // Yüz yoksa köşe yamaları.
    const pw = Math.max(4, Math.round(width * 0.16));
    const ph = Math.max(4, Math.round(height * 0.12));
    for (let y = 0; y < ph; y += 2) {
      for (let x = 0; x < pw; x += 2) {
        sample(x, y);
        sample(width - 1 - x, y);
      }
    }
  }

  if (total < 40) {
    // Yeterli örnek yok: köşe yamalarını kullan.
    total = 0;
    light = 0;
    sum = 0;
    const pw = Math.max(4, Math.round(width * 0.16));
    const ph = Math.max(4, Math.round(height * 0.12));
    for (let y = 0; y < ph; y += 2) {
      for (let x = 0; x < pw; x += 2) {
        sample(x, y);
        sample(width - 1 - x, y);
      }
    }
  }

  return {
    lightRatio: total === 0 ? 0 : light / total,
    meanLuma: total === 0 ? 0 : sum / total,
    minLuma: worst,
    samples: total,
  };
}

/**
 * Maskenin dışında kalan her pikseli tam beyaza çeker; yarı saydam kenarlarda
 * oluşan gri halkayı yok eder.
 */
function whitenBackground(rgb, width, height, mask) {
  let changed = 0;
  for (let i = 0; i < width * height; i += 1) {
    const a = mask ? mask[i] : 0;
    if (a > 0.55) continue;
    const j = i * 3;
    const r = rgb[j];
    const g = rgb[j + 1];
    const b = rgb[j + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    // Zaten beyazsa dokunma; grimsi kenarları beyaza taşı.
    if (r >= 250 && g >= 250 && b >= 250) continue;
    const k = 1 - a / 0.55; // maskeden uzaklaştıkça tam beyaz
    rgb[j] = clamp255(Math.round(r + (255 - r) * k));
    rgb[j + 1] = clamp255(Math.round(g + (255 - g) * k));
    rgb[j + 2] = clamp255(Math.round(b + (255 - b) * k));
    if (luma < 250) changed += 1;
  }
  return changed;
}

/* --------------------------------------------------------------- doğrulama */

function rule(id, ok, detail, value, advisory = false) {
  return { id, label: RULES[id], ok, detail, value, advisory };
}

/**
 * Son görüntüyü MEB kurallarına göre denetler.
 * @param {object} input
 * @param {{width:number,height:number,rgb:Buffer|Uint8Array,faces:Array,skin:object,eyeDistance:number,eyePoints:Array,background:object}} input
 */
function validateMeb({ width, height, faces, skin, eyeDistance, eyePoints, background, rgb, metrics, crownY = null }) {
  const rules = [];

  rules.push(
    rule(
      "background",
      background.lightRatio >= 0.9 && background.meanLuma >= 0.94,
      `açık ton %${(background.lightRatio * 100).toFixed(1)} · ort. parlaklık ${Math.round(background.meanLuma)}`,
      background,
    ),
  );

  const best = faces.length ? faces.reduce((a, b) => (a.box.w * a.box.h >= b.box.w * b.box.h ? a : b)) : null;
  rules.push(
    rule(
      "facePresent",
      Boolean(best) && best.score >= 0.55 && best.box.h >= height * 0.18,
      best ? `güven ${(best.score * 100).toFixed(0)}% · yüz yüksekliği ${Math.round(best.box.h)} px` : "yüz bulunamadı",
      best ? { score: best.score, heightPx: Math.round(best.box.h) } : null,
    ),
  );

  rules.push(
    rule("singleFace", faces.length === 1, `${faces.length} yüz algılandı`, { count: faces.length }),
  );

  const skinOk =
    skin &&
    skin.cr >= SKIN_RANGE.cr[0] &&
    skin.cr <= SKIN_RANGE.cr[1] &&
    skin.cb >= SKIN_RANGE.cb[0] &&
    skin.cb <= SKIN_RANGE.cb[1] &&
    skin.saturation >= SKIN_RANGE.saturation[0] &&
    skin.saturation <= SKIN_RANGE.saturation[1];
  rules.push(
    rule(
      "skinTone",
      Boolean(skinOk),
      skin ? `Cr ${skin.cr.toFixed(0)} · Cb ${skin.cb.toFixed(0)} · doygunluk %${(skin.saturation * 100).toFixed(0)}` : "ölçülemedi",
      skin,
    ),
  );

  const red = eyePoints.length ? redPixelCount(rgb, width, height, eyePoints, Math.max(3, Math.round(eyeDistance * 0.15))) : { ratio: 0 };
  rules.push(
    rule("redEye", red.ratio < 0.004, `kırmızı piksel %${(red.ratio * 100).toFixed(2)}`, red),
  );

  let centeredOk = false;
  let centeredDetail = "yüz bulunamadı";
  if (best) {
    // MEB orta çizgiyi buruna göre denetler. Kutu ortası %50 olsa da burun solda kalabilir.
    const noseX = best.landmarks?.nose?.x;
    const cx = (Number.isFinite(noseX) ? noseX : best.box.x + best.box.w / 2) / width;
    const cy = (best.box.y + best.box.h / 2) / height;
    const horizontalOk = Math.abs(cx - 0.5) <= 0.015;
    const verticalOk = cy >= 0.34 && cy <= 0.68;
    centeredOk = horizontalOk && verticalOk;
    centeredDetail = `burun yatay ${(cx * 100).toFixed(1)}%`;
    if (!verticalOk) centeredDetail += ` · yüz dikey ${(cy * 100).toFixed(1)}%`;
  }
  rules.push(rule("centered", centeredOk, centeredDetail, { faces: faces.length }));

  // Sablon kurallari (ICAO/MEB olculeri) bilgilendirme amacli; gecisi engellemez.
  if (metrics) {
    const chin = metrics.box
      ? Math.min(metrics.chinY, metrics.box.y + metrics.box.h)
      : metrics.chinY;
    const crown = crownY ?? metrics.headTopY;
    const headPct = (Math.max(1, chin - crown) / height) * 100;
    rules.push(
      rule(
        "headSize",
        headPct >= 53.2 && headPct <= 60,
        "yüz yüksekliği %" + headPct.toFixed(1) + " (şablon %53,2–60)",
        { percent: headPct },
        true,
      ),
    );
    const eyePct = (metrics.eyeCenter.y / height) * 100;
    rules.push(
      rule(
        "eyeLine",
        eyePct >= 40 && eyePct <= 46.8,
        "göz hizası %" + eyePct.toFixed(1) + " (şablon %40–46,8)",
        { percent: eyePct },
        true,
      ),
    );
    const levelPct = metrics.eyeTilt * 100;
    rules.push(
      rule("eyeLevel", metrics.eyeTilt <= 0.03, "göz seviye farkı %" + levelPct.toFixed(1), { percent: levelPct }, true),
    );
  }

  const blocking = rules.filter((entry) => !entry.advisory);
  return {
    rules,
    pass: blocking.every((entry) => entry.ok),
    failures: blocking.filter((entry) => !entry.ok).map((entry) => entry.id),
    advisories: rules.filter((entry) => entry.advisory && !entry.ok).map((entry) => entry.id),
  };
}


/**
 * Kenardan bağlantılı zemini beyaza çeker.
 *
 * Maske bazı fotoğraflarda tüm kareyi "ön plan" sayar (kişi kareyi dolduruyorsa);
 * bu durumda maskeyle beyazlatma hiçbir şey yapmaz ve gri duvar kalır. Burada
 * kenar rengine benzeyen, kenardan erişilebilen pikseller taşınır.
 */
function whitenConnectedBackground(rgb, width, height, tolerance = 46) {
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let count = 0;
  const ring = 3;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= ring && x < width - ring && y >= ring && y < height - ring) continue;
      const i = (y * width + x) * 3;
      sr += rgb[i];
      sg += rgb[i + 1];
      sb += rgb[i + 2];
      count += 1;
    }
  }
  if (count === 0) return 0;
  const br = sr / count;
  const bg = sg / count;
  const bb = sb / count;

  const limit = tolerance * tolerance;
  const visited = new Uint8Array(width * height);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (visited[index]) return;
    const i = index * 3;
    const dr = rgb[i] - br;
    const dg = rgb[i + 1] - bg;
    const db = rgb[i + 2] - bb;
    if (dr * dr + dg * dg + db * db > limit) return;
    visited[index] = 1;
    stack.push(index);
  };

  for (let x = 0; x < width; x += 1) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    push(0, y);
    push(width - 1, y);
  }

  let whitened = 0;
  while (stack.length > 0) {
    const index = stack.pop();
    const i = index * 3;
    rgb[i] = 255;
    rgb[i + 1] = 255;
    rgb[i + 2] = 255;
    whitened += 1;
    const x = index % width;
    const y = (index - x) / width;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  return whitened;
}


/**
 * Açık ve nötr zeminli fotoğraflarda arka planı, kişiye hiç dokunmadan beyaza çeker.
 *
 * Yapay zekâ maskesi bu tür karelerde boyun/çene altını yanlışlıkla "arka plan"
 * sayabiliyor. Burada maske kullanılmaz: kenardaki açık-nötr renkli bölgelerden
 * başlayıp, tohum rengine yakın komşuları takip ederek yalnızca gerçek zemini
 * beyazlatır. Ten ve giysi renk farkı nedeniyle bu yayılıma girmez.
 */
function whitenLightBackground(rgb, width, height, tolerance = 40) {
  const lumaAt = (i) => 0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2];
  const visited = new Uint8Array(width * height);
  let whitened = 0;

  const isLightNeutral = (i) => {
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    return lumaAt(i) > 150 && max - min < 34;
  };

  const seeds = [];
  for (let x = 0; x < width; x += 1) {
    seeds.push(x, 0, x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    seeds.push(0, y, width - 1, y);
  }

  const limit = tolerance * tolerance;
  for (let s = 0; s < seeds.length; s += 2) {
    const sx = seeds[s];
    const sy = seeds[s + 1];
    const start = sy * width + sx;
    if (visited[start]) continue;
    visited[start] = 1;
    const si = start * 3;
    if (!isLightNeutral(si)) continue;
    const sr = rgb[si];
    const sg = rgb[si + 1];
    const sb = rgb[si + 2];
    const queue = [start];
    while (queue.length > 0) {
      const index = queue.pop();
      const i = index * 3;
      const dr = rgb[i] - sr;
      const dg = rgb[i + 1] - sg;
      const db = rgb[i + 2] - sb;
      if (dr * dr + dg * dg + db * db > limit || lumaAt(i) < 120) continue;
      rgb[i] = 255;
      rgb[i + 1] = 255;
      rgb[i + 2] = 255;
      whitened += 1;
      const x = index % width;
      const y = (index - x) / width;
      const neighbours = [index + 1, index - 1, index + width, index - width];
      for (let n = 0; n < 4; n += 1) {
        const next = neighbours[n];
        if (next < 0 || next >= width * height) continue;
        if (n === 1 && x === 0) continue;
        if (n === 0 && x === width - 1) continue;
        if (visited[next]) continue;
        visited[next] = 1;
        queue.push(next);
      }
    }
  }
  return whitened;
}

/** Kenar halkası açık ve nötr mü? Zemin zaten beyazsa maskeye gerek yok. */
function borderIsLight(rgb, width, height) {
  let light = 0;
  let total = 0;
  const add = (x, y) => {
    const i = (y * width + x) * 3;
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    total += 1;
    if (luma > 150 && max - min < 34) light += 1;
  };
  // Alt kenar genelde giysiyle dolu olur; zemin kararı üst bölgeden verilir.
  // En dış piksel satırı taramalarda koyu çerçeve olabiliyor; birkaç piksel
  // içeriden örnekliyoruz ki zemin rengi doğru okunsun.
  const upper = Math.max(8, Math.round(height * 0.6));
  const insetX = Math.max(3, Math.round(width * 0.05));
  const insetY = Math.max(3, Math.round(height * 0.05));
  for (let x = insetX; x < width - insetX; x += 2) {
    add(x, insetY);
    add(x, insetY + 1);
  }
  for (let y = insetY; y < upper; y += 2) {
    add(insetX, y);
    add(width - 1 - insetX, y);
  }
  return total > 0 && light / total > 0.5;
}

module.exports = {
  RULES,
  SKIN_RANGE,
  SKIN_TARGET,
  measureSkin,
  measureBackground,
  normalizeSkinTone,
  removeRedEye,
  redPixelCount,
  whitenBackground,
  whitenConnectedBackground,
  whitenLightBackground,
  borderIsLight,
  validateMeb,
};
