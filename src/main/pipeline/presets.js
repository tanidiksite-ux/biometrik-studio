"use strict";

/**
 * Fotograf presetleri: kagit uzerindeki fiziksel olcu (mm), yuz/bas oranlari ve
 * baski cozunurlugu. headRatio = bas yuksekligi / fotograf yuksekligi,
 * eyeLine = goz hattinin ust kenardan uzakligi / fotograf yuksekligi.
 */
const PHOTO_PRESETS = [
  {
    id: "meb-25x32-5",
    label: "MEB 25×32,5 mm · 394×512",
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
  {
    id: "tr-vesikalik-50x60",
    label: "Vesikalik 50x60 mm",
    group: "Turkiye",
    widthMm: 50,
    heightMm: 60,
    headRatio: 0.75,
    headRatioRange: [0.7, 0.8],
    eyeLine: 0.42,
    eyeLineRange: [0.36, 0.46],
    dpi: 300,
    background: "#ffffff",
  },
  {
    id: "tr-biyometrik-40x60",
    label: "Biyometrik 40x60 mm",
    group: "Turkiye",
    widthMm: 40,
    heightMm: 60,
    headRatio: 0.76,
    headRatioRange: [0.7, 0.82],
    eyeLine: 0.42,
    eyeLineRange: [0.36, 0.46],
    dpi: 300,
    background: "#ffffff",
  },
  {
    id: "sc-35x45",
    label: "Schengen 35x45 mm",
    group: "Uluslararasi",
    widthMm: 35,
    heightMm: 45,
    headRatio: 0.72,
    headRatioRange: [0.66, 0.78],
    eyeLine: 0.43,
    eyeLineRange: [0.37, 0.47],
    dpi: 300,
    background: "#ffffff",
  },
  {
    id: "us-2x2",
    label: "ABD pasaport 51x51 mm",
    group: "Uluslararasi",
    widthMm: 51,
    heightMm: 51,
    headRatio: 0.66,
    headRatioRange: [0.6, 0.72],
    eyeLine: 0.42,
    eyeLineRange: [0.36, 0.48],
    dpi: 300,
    background: "#ffffff",
  },
  {
    id: "tr-30x40",
    label: "Kucuk vesikalik 30x40 mm",
    group: "Turkiye",
    widthMm: 30,
    heightMm: 40,
    headRatio: 0.75,
    headRatioRange: [0.68, 0.8],
    eyeLine: 0.42,
    eyeLineRange: [0.36, 0.46],
    dpi: 300,
    background: "#ffffff",
  },
  {
    id: "tr-25x35",
    label: "Mini 25x35 mm",
    group: "Turkiye",
    widthMm: 25,
    heightMm: 35,
    headRatio: 0.74,
    headRatioRange: [0.66, 0.8],
    eyeLine: 0.42,
    eyeLineRange: [0.36, 0.46],
    dpi: 300,
    background: "#ffffff",
  },
];

/** Baskiya verilecek kagit olculeri (mm). */
const PAPER_PRESETS = [
  { id: "paper-10x15", label: "10x15 cm fotograf kagidi", widthMm: 100, heightMm: 150, dpi: 300 },
  { id: "paper-a4", label: "A4 (210x297 mm)", widthMm: 210, heightMm: 297, dpi: 300 },
  { id: "paper-a5", label: "A5 (148x210 mm)", widthMm: 148, heightMm: 210, dpi: 300 },
];

const BACKGROUNDS = [
  { id: "white", label: "Beyaz", color: "#ffffff" },
  { id: "offwhite", label: "Kirik beyaz", color: "#f2f2f2" },
  { id: "gray", label: "Acik gri", color: "#d9dadb" },
  { id: "blue", label: "Mavi", color: "#2f6fb8" },
  { id: "navy", label: "Lacivert", color: "#1d3557" },
  { id: "red", label: "Kirmizi", color: "#c8102e" },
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

function getPaper(id) {
  return PAPER_PRESETS.find((p) => p.id === id) ?? PAPER_PRESETS[0];
}

function mmToPx(mm, dpi) {
  return Math.round((mm / 25.4) * dpi);
}

module.exports = {
  PHOTO_PRESETS,
  PAPER_PRESETS,
  BACKGROUNDS,
  DEFAULT_OPTIONS,
  getPreset,
  getPaper,
  mmToPx,
};
