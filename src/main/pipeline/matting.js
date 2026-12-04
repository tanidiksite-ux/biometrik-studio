"use strict";

const path = require("node:path");
const fs = require("node:fs");
const ort = require("onnxruntime-node");
const sharp = require("sharp");

const MODEL_SIZE = 320;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

let sessionPromise = null;

function modelPath(name) {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, "assets", "models", name);
  if (packaged && fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "..", "..", "assets", "models", name);
}

async function getSession() {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(modelPath("u2netp.onnx"), {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    });
  }
  return sessionPromise;
}

/**
 * u2netp ile on plan maskesi uretir. Donen maske 0..1 araliginda, kaynak
 * goruntu boyutunda tek kanalli Float32Array'dir.
 * @param {Buffer} inputBuffer
 * @param {number} width
 * @param {number} height
 */
async function segmentForeground(inputBuffer, width, height) {
  const session = await getSession();
  const { data } = await sharp(inputBuffer)
    .resize(MODEL_SIZE, MODEL_SIZE, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const plane = MODEL_SIZE * MODEL_SIZE;
  const tensorData = new Float32Array(3 * plane);
  let max = 1;
  for (let i = 0; i < data.length; i += 1) if (data[i] > max) max = data[i];
  for (let i = 0; i < plane; i += 1) {
    const r = data[i * 3] / max;
    const g = data[i * 3 + 1] / max;
    const b = data[i * 3 + 2] / max;
    tensorData[i] = (r - MEAN[0]) / STD[0];
    tensorData[plane + i] = (g - MEAN[1]) / STD[1];
    tensorData[2 * plane + i] = (b - MEAN[2]) / STD[2];
  }

  const tensor = new ort.Tensor("float32", tensorData, [1, 3, MODEL_SIZE, MODEL_SIZE]);
  const inputName = session.inputNames[0];
  const outputs = await session.run({ [inputName]: tensor });
  const outputName = session.outputNames[0];
  const raw = outputs[outputName].data;

  let min = Infinity;
  let maxOut = -Infinity;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] < min) min = raw[i];
    if (raw[i] > maxOut) maxOut = raw[i];
  }
  const span = maxOut - min || 1;
  const small = Buffer.alloc(plane);
  for (let i = 0; i < plane; i += 1) {
    small[i] = Math.round(((raw[i] - min) / span) * 255);
  }

  // blur/resize bazi sharp surumlerinde tek kanalli goruntuyu 3 kanala cevirebilir;
  // gercek kanal sayisini kullanarak adimi hesapliyoruz.
  const scaled = await sharp(small, { raw: { width: MODEL_SIZE, height: MODEL_SIZE, channels: 1 } })
    .resize(width, height, { fit: "fill" })
    .blur(1.2)
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const stride = scaled.info.channels;

  const alpha = new Float32Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = scaled.data[i * stride] / 255;
  return alpha;
}

/**
 * Maskeyi keskinlestirir ve gecis bolgesini yumusatir.
 * @param {Float32Array} alpha
 * @param {number} strength 0..1
 */
function refineMask(alpha, strength = 0.35) {
  const out = new Float32Array(alpha.length);
  const lo = 0.35 + strength * 0.2;
  const hi = 0.65 - strength * 0.2;
  for (let i = 0; i < alpha.length; i += 1) {
    const v = (alpha[i] - lo) / (hi - lo);
    out[i] = Math.min(1, Math.max(0, v));
  }
  return out;
}

module.exports = { segmentForeground, refineMask };
