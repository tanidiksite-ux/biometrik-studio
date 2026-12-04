"use strict";

/**
 * Fotograf presetleri: kagit uzerindeki fiziksel olcu (mm), yuz/bas oranlari ve
 * baski cozunurlugu. headRatio = bas yuksekligi / fotograf yuksekligi,
 * eyeLine = goz hattinin ust kenardan uzakligi / fotograf yuksekligi.
 */
const PHOTO_PRESETS = [
  {
    id: "meb-25x32-5",
    label: "MEB 25×32,5 mm · 394×512 · 400 DPI",
    group: "MEB",
    widthMm: 25,
    heightMm: 32.5,
    // MEB şablonu: yüz yüksekliği 17,3–19,5 mm, göz hizası alt kenardan 17,3–19,5 mm.
    // 32,5 mm'ye oranlandığında: yüz 0,532–0,600 · göz hattı üstten 0,400–0,468.
    headRatio: 0.566,
    headRatioRange: [0.532, 0.6],
    eyeLine: 0.434,
    eyeLineRange: [0.4, 0.468],
    dpi: 400,
    background: "#ffffff",
    meb: true,
  },
];

const DEFAULT_OPTIONS = {
  presetId: "meb-25x32-5",
  dpi: 400,
  // "auto": fotoğraf zaten hedef orana yakınsa çerçeveye dokunulmaz,
  //         değilse yüz oranlarına göre yeniden kadrajlanır.
  // "preserve": her durumda çerçeveyi koru. "fit": her durumda yeniden kadrajla.
  framing: "auto",
  headRatio: null, // null => preset varsayilani
  shiftX: 0.5, // 0..1, 0.5 = merkez
  shiftY: 0, // -0.25..0.25 dikey kaydirma (fotograf yuksekligine oranla)
  zoom: 1,
  background: { type: "color", color: "#ffffff" }, // null => preset arka plani
  removeBackground: true,
  meb: {
    enabled: true,
    level: true,
    redEye: true,
    skinTone: true,
    whiten: true,
  },
  retouch: {
    smooth: 0,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    sharpen: 8,
  },
  compliance: true,
};

function getPreset(id) {
  return PHOTO_PRESETS.find((p) => p.id === id) ?? PHOTO_PRESETS[0];
}

function mmToPx(mm, dpi) {
  return Math.round((mm / 25.4) * dpi);
}

module.exports = {
  PHOTO_PRESETS,
  DEFAULT_OPTIONS,
  getPreset,
  mmToPx,
};
