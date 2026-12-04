"use strict";

const path = require("node:path");
const fs = require("node:fs");
const ort = require("onnxruntime-node");
const sharp = require("sharp");

const MODEL_SIZE = 640;
const STRIDES = [8, 16, 32];
const SCORE_THRESHOLD = 0.6;
const NMS_THRESHOLD = 0.3;

let sessionPromise = null;

function modelPath(name) {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, "assets", "models", name);
  if (packaged && fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "..", "..", "assets", "models", name);
}

async function getSession() {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(modelPath("face_detection_yunet_2023mar.onnx"), {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    });
  }
  return sessionPromise;
}

function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union <= 0 ? 0 : inter / union;
}

function nms(faces, threshold) {
  const sorted = [...faces].sort((a, b) => b.score - a.score);
  const keep = [];
  for (const face of sorted) {
    if (keep.every((other) => iou(face.box, other.box) < threshold)) keep.push(face);
  }
  return keep;
}

/**
 * YuNet cikti katmanlarini OpenCV FaceDetectorYN ile ayni kurallarla cozer.
 * @param {Record<string, ort.Tensor>} outputs
 */
function decodeOutputs(outputs) {
  const byName = new Map(Object.entries(outputs));
  const faces = [];
  for (let s = 0; s < STRIDES.length; s += 1) {
    const stride = STRIDES[s];
    const cols = MODEL_SIZE / stride;
    const rows = MODEL_SIZE / stride;
    const cls = byName.get(`cls_${stride}`);
    const obj = byName.get(`obj_${stride}`);
    const bbox = byName.get(`bbox_${stride}`);
    const kps = byName.get(`kps_${stride}`);
    if (!cls || !obj || !bbox || !kps) continue;
    const c = cls.data;
    const o = obj.data;
    const b = bbox.data;
    const k = kps.data;
    for (let r = 0; r < rows; r += 1) {
      for (let col = 0; col < cols; col += 1) {
        const idx = r * cols + col;
        const clsScore = Math.min(Math.max(c[idx], 0), 1);
        const objScore = Math.min(Math.max(o[idx], 0), 1);
        const score = Math.sqrt(clsScore * objScore);
        if (score < SCORE_THRESHOLD) continue;
        const cx = (col + b[idx * 4]) * stride;
        const cy = (r + b[idx * 4 + 1]) * stride;
        const w = Math.exp(b[idx * 4 + 2]) * stride;
        const h = Math.exp(b[idx * 4 + 3]) * stride;
        faces.push({
          score,
          box: { x: cx - w / 2, y: cy - h / 2, w, h },
          landmarks: {
            rightEye: { x: (k[idx * 10] + col) * stride, y: (k[idx * 10 + 1] + r) * stride },
            leftEye: { x: (k[idx * 10 + 2] + col) * stride, y: (k[idx * 10 + 3] + r) * stride },
            nose: { x: (k[idx * 10 + 4] + col) * stride, y: (k[idx * 10 + 5] + r) * stride },
            rightMouth: { x: (k[idx * 10 + 6] + col) * stride, y: (k[idx * 10 + 7] + r) * stride },
            leftMouth: { x: (k[idx * 10 + 8] + col) * stride, y: (k[idx * 10 + 9] + r) * stride },
          },
        });
      }
    }
  }
  return nms(faces, NMS_THRESHOLD);
}

/**
 * Goruntu icinde yuz arar. Donen koordinatlar kaynak goruntu pikselidir.
 * @param {Buffer} inputBuffer  sharp ile okunabilen goruntu tamponu
 * @param {number} width
 * @param {number} height
 */
async function detectFaces(inputBuffer, width, height) {
  const session = await getSession();
  const scale = Math.min(MODEL_SIZE / width, MODEL_SIZE / height);
  const rw = Math.max(1, Math.round(width * scale));
  const rh = Math.max(1, Math.round(height * scale));
  const { data } = await sharp(inputBuffer)
    .resize(rw, rh, { fit: "fill" })
    .extend({ top: 0, left: 0, right: MODEL_SIZE - rw, bottom: MODEL_SIZE - rh, background: { r: 0, g: 0, b: 0 } })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Model BGR ve 0..255 araligi bekler.
  const tensorData = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE);
  const plane = MODEL_SIZE * MODEL_SIZE;
  for (let i = 0; i < plane; i += 1) {
    tensorData[i] = data[i * 3 + 2];
    tensorData[plane + i] = data[i * 3 + 1];
    tensorData[2 * plane + i] = data[i * 3];
  }
  const tensor = new ort.Tensor("float32", tensorData, [1, 3, MODEL_SIZE, MODEL_SIZE]);
  const inputName = session.inputNames[0];
  const outputs = await session.run({ [inputName]: tensor });
  const faces = decodeOutputs(outputs);

  const unscale = (p) => ({ x: p.x / scale, y: p.y / scale });
  return faces
    .map((face) => ({
      score: face.score,
      box: { x: face.box.x / scale, y: face.box.y / scale, w: face.box.w / scale, h: face.box.h / scale },
      landmarks: Object.fromEntries(Object.entries(face.landmarks).map(([k, v]) => [k, unscale(v)])),
    }))
    .filter((face) => face.box.w > 12 && face.box.h > 12)
    .slice(0, 8);
}

module.exports = { detectFaces };
