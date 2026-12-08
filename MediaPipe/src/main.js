import './style.css';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const $ = (id) => document.getElementById(id);

const setupView = $('setupView');
const calibrationView = $('calibrationView');
const trackingView = $('trackingView');
const cameraPreview = $('cameraPreview');
const trackingPreview = $('trackingPreview');
const startButton = $('startButton');
const setupStatus = $('setupStatus');
const calibrationTarget = $('calibrationTarget');
const calibrationMessage = $('calibrationMessage');
const calibrationProgress = $('calibrationProgress');
const gazeCursor = $('gazeCursor');
const trackingStatus = $('trackingStatus');
const faceState = $('faceState');
const sampleState = $('sampleState');
const validationState = $('validationState');
const validationOverlay = $('validationOverlay');
const validationTarget = $('validationTarget');
const validationText = $('validationText');

// A 4x4 calibration grid covers the usable screen area without putting targets on the bezel.
const GRID = [0.10, 0.367, 0.633, 0.90];
const CALIBRATION_POINTS = GRID.flatMap((y) => GRID.map((x) => [x, y]));
const VALIDATION_POINTS = [
  [0.25, 0.25], [0.75, 0.25], [0.50, 0.50],
  [0.25, 0.75], [0.75, 0.75], [0.50, 0.12],
];
const SETTLE_MS = 700;
const COLLECT_MS = 1350;
const MIN_SAMPLES = 12;
const RIDGE_LAMBDA = 0.035;

let stream = null;
let faceLandmarker = null;
let landmarkerReady = false;
let lastVideoTime = -1;
let latestFeatures = null;
let latestFeatureSequence = 0;
let latestFace = false;
let calibrationModel = null;
let validSampleCount = 0;
let lostSampleCount = 0;
let animationId = 0;
let isValidating = false;
let isStarted = false;
let gazeFilterX = null;
let gazeFilterY = null;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const setSetupStatus = (message, type = '') => {
  setupStatus.textContent = message;
  setupStatus.className = `status ${type}`;
};

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Iris positions are normalized to each eye's local axes. These are custom model inputs,
// not gaze coordinates returned by MediaPipe.
function eyeFeatures(landmarks, outer, inner, upper, lower, irisCenter) {
  const a = landmarks[outer];
  const b = landmarks[inner];
  const top = landmarks[upper];
  const bottom = landmarks[lower];
  const iris = landmarks[irisCenter];
  if (![a, b, top, bottom, iris].every(Boolean)) return null;

  const axisX = b.x - a.x;
  const axisY = b.y - a.y;
  const widthSquared = axisX * axisX + axisY * axisY;
  const width = Math.sqrt(widthSquared);
  const opening = distance(top, bottom);
  if (width < 0.015 || opening / width < 0.075) return null;

  const horizontal = ((iris.x - a.x) * axisX + (iris.y - a.y) * axisY) / widthSquared;
  const verticalX = bottom.x - top.x;
  const verticalY = bottom.y - top.y;
  const verticalSquared = verticalX * verticalX + verticalY * verticalY;
  if (verticalSquared < 1e-8) return null;
  const vertical = ((iris.x - top.x) * verticalX + (iris.y - top.y) * verticalY) / verticalSquared;
  return [horizontal, vertical];
}

function extractFeatures(landmarks) {
  if (!landmarks || landmarks.length < 478) return null;
  const right = eyeFeatures(landmarks, 33, 133, 159, 145, 468);
  const left = eyeFeatures(landmarks, 263, 362, 386, 374, 473);
  if (!right || !left) return null;

  // Lightweight head-pose proxies: yaw, pitch and roll estimated from stable face landmarks.
  const rightEye = landmarks[33];
  const leftEye = landmarks[263];
  const eyeMidX = (rightEye.x + leftEye.x) / 2;
  const eyeMidY = (rightEye.y + leftEye.y) / 2;
  const eyeDistance = Math.max(0.001, distance(rightEye, leftEye));
  const nose = landmarks[1];
  const forehead = landmarks[10];
  const chin = landmarks[152];
  const faceHeight = Math.max(0.001, Math.abs(chin.y - forehead.y));
  const yawProxy = (nose.x - eyeMidX) / eyeDistance;
  const pitchProxy = (nose.y - eyeMidY) / faceHeight;
  const rollProxy = (leftEye.y - rightEye.y) / eyeDistance;
  const features = [...right, ...left, yawProxy, pitchProxy, rollProxy];
  return features.every(Number.isFinite) ? features : null;
}

function solveLinearSystem(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-11) {
      throw new Error('הכיול לא יציב מספיק. נסו שוב כשהראש מול המסך ובתאורה טובה.');
    }
    [a[column], a[pivot]] = [a[pivot], a[column]];
    const divisor = a[column][column];
    for (let j = column; j <= n; j += 1) a[column][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = a[row][column];
      for (let j = column; j <= n; j += 1) a[row][j] -= factor * a[column][j];
    }
  }
  return a.map((row) => row[n]);
}

// Quadratic terms model non-linear eye movement; linear pose terms help compensate
// for small head shifts without making the model excessively large.
function makeDesignVector(normalized) {
  const [a, b, c, d, yaw, pitch, roll] = normalized;
  return [
    1, a, b, c, d,
    a * a, b * b, c * c, d * d,
    a * b, a * c, a * d, b * c, b * d, c * d,
    yaw, pitch, roll,
  ];
}

function fitCalibration(samples) {
  if (samples.length < 16) throw new Error('נאספו מעט מדי דגימות לכיול.');
  const featureCount = samples[0].features.length;
  const means = Array.from({ length: featureCount }, (_, i) => samples.reduce((sum, s) => sum + s.features[i], 0) / samples.length);
  const scales = Array.from({ length: featureCount }, (_, i) => {
    const variance = samples.reduce((sum, s) => sum + (s.features[i] - means[i]) ** 2, 0) / samples.length;
    return Math.max(Math.sqrt(variance), 0.0001);
  });
  const rows = samples.map((sample) => makeDesignVector(sample.features.map((v, i) => (v - means[i]) / scales[i])));
  const dimensions = rows[0].length;
  const xtx = Array.from({ length: dimensions }, () => Array(dimensions).fill(0));
  const xtxX = Array(dimensions).fill(0);
  const xtxY = Array(dimensions).fill(0);
  samples.forEach((sample, sampleIndex) => {
    const row = rows[sampleIndex];
    for (let i = 0; i < dimensions; i += 1) {
      xtxX[i] += row[i] * sample.x;
      xtxY[i] += row[i] * sample.y;
      for (let j = 0; j < dimensions; j += 1) xtx[i][j] += row[i] * row[j];
    }
  });
  for (let i = 1; i < dimensions; i += 1) xtx[i][i] += RIDGE_LAMBDA * samples.length;
  return {
    means,
    scales,
    x: solveLinearSystem(xtx, xtxX),
    y: solveLinearSystem(xtx, xtxY),
  };
}

function predict(features) {
  if (!calibrationModel || !features) return null;
  const normalized = features.map((v, i) => (v - calibrationModel.means[i]) / calibrationModel.scales[i]);
  const row = makeDesignVector(normalized);
  const dot = (weights) => weights.reduce((sum, weight, index) => sum + weight * row[index], 0);
  return {
    x: Math.max(0, Math.min(1, dot(calibrationModel.x))),
    y: Math.max(0, Math.min(1, dot(calibrationModel.y))),
  };
}

// Median/MAD rejection removes blink transitions and occasional bad landmark frames.
function robustSamples(samples) {
  if (!samples.length) return [];
  const count = samples[0].length;
  const centers = Array.from({ length: count }, (_, i) => median(samples.map((s) => s[i])));
  const mads = Array.from({ length: count }, (_, i) => median(samples.map((s) => Math.abs(s[i] - centers[i]))));
  return samples.filter((sample) => sample.every((value, i) => Math.abs(value - centers[i]) <= Math.max(3.5 * 1.4826 * mads[i], 0.0025)));
}

function collectWindow(durationMs) {
  return new Promise((resolve, reject) => {
    const samples = [];
    const start = performance.now();
    const collect = () => {
      if (latestFeatures && latestFeatureSequence !== collect.lastSequence) {
        samples.push([...latestFeatures]);
        collect.lastSequence = latestFeatureSequence;
      }
      if (performance.now() - start >= durationMs) {
        const filtered = robustSamples(samples);
        if (filtered.length < MIN_SAMPLES) {
          reject(new Error(`לא התקבלו מספיק דגימות יציבות (${filtered.length}). שמרו את הפנים והעיניים מול המצלמה.`));
          return;
        }
        resolve(filtered);
        return;
      }
      requestAnimationFrame(collect);
    };
    collect.lastSequence = latestFeatureSequence;
    requestAnimationFrame(collect);
  });
}

function placeTarget(element, point) {
  element.style.left = `${point[0] * 100}%`;
  element.style.top = `${point[1] * 100}%`;
}

class OneEuroFilter {
  constructor({ minCutoff = 1.15, beta = 0.025, derivativeCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.derivativeCutoff = derivativeCutoff;
    this.value = null;
    this.derivative = 0;
    this.lastTime = null;
  }
  alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(value, timeMs) {
    if (this.value === null || this.lastTime === null) {
      this.value = value;
      this.lastTime = timeMs;
      return value;
    }
    const dt = Math.max(1 / 120, Math.min(0.1, (timeMs - this.lastTime) / 1000));
    const rawDerivative = (value - this.value) / dt;
    const derivativeAlpha = this.alpha(this.derivativeCutoff, dt);
    this.derivative += derivativeAlpha * (rawDerivative - this.derivative);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.derivative);
    const valueAlpha = this.alpha(cutoff, dt);
    this.value += valueAlpha * (value - this.value);
    this.lastTime = timeMs;
    return this.value;
  }
  reset() { this.value = null; this.derivative = 0; this.lastTime = null; }
}

function resetGazeFilters() {
  gazeFilterX = new OneEuroFilter();
  gazeFilterY = new OneEuroFilter();
}

async function runCalibration() {
  calibrationModel = null;
  resetGazeFilters();
  setupView.classList.add('hidden');
  trackingView.classList.add('hidden');
  calibrationView.classList.remove('hidden');
  calibrationMessage.textContent = 'הביטו בנקודה האדומה. המתינו שתתייצב; אין צורך ללחוץ.';
  const trainingSamples = [];

  try {
    for (let index = 0; index < CALIBRATION_POINTS.length; index += 1) {
      const point = CALIBRATION_POINTS[index];
      placeTarget(calibrationTarget, point);
      calibrationProgress.textContent = `${index + 1} / ${CALIBRATION_POINTS.length}`;
      await wait(SETTLE_MS);
      const pointSamples = await collectWindow(COLLECT_MS);
      for (const features of pointSamples) trainingSamples.push({ features, x: point[0], y: point[1] });
      calibrationMessage.textContent = `נקודה ${index + 1}: נאספו ${pointSamples.length} דגימות יציבות`;
    }

    calibrationModel = fitCalibration(trainingSamples);
    resetGazeFilters();
    calibrationView.classList.add('hidden');
    trackingView.classList.remove('hidden');
    trackingStatus.textContent = `הכיול הושלם: ${trainingSamples.length} דגימות מ־${CALIBRATION_POINTS.length} נקודות.`;
    validationState.textContent = 'אימות: טרם בוצע';
    gazeCursor.style.display = 'block';
  } catch (error) {
    calibrationView.classList.add('hidden');
    setupView.classList.remove('hidden');
    setSetupStatus(error.message || String(error), 'bad');
  }
}

async function runValidation() {
  if (!calibrationModel || isValidating) return;
  isValidating = true;
  validationOverlay.classList.remove('hidden');
  const errors = [];
  try {
    for (let index = 0; index < VALIDATION_POINTS.length; index += 1) {
      const point = VALIDATION_POINTS[index];
      placeTarget(validationTarget, point);
      validationText.textContent = `בדיקת אימות ${index + 1} מתוך ${VALIDATION_POINTS.length} — הביטו בנקודה האדומה`;
      await wait(SETTLE_MS);
      const featureSamples = await collectWindow(COLLECT_MS);
      const estimates = featureSamples.map(predict).filter(Boolean);
      const estimate = {
        x: median(estimates.map((p) => p.x)),
        y: median(estimates.map((p) => p.y)),
      };
      errors.push(Math.hypot((estimate.x - point[0]) * window.innerWidth, (estimate.y - point[1]) * window.innerHeight));
    }
    const mean = errors.reduce((sum, value) => sum + value, 0) / errors.length;
    validationState.textContent = `אימות: ממוצע ${mean.toFixed(0)}px · מקסימום ${Math.max(...errors).toFixed(0)}px`;
    validationText.textContent = `האימות הסתיים · שגיאה ממוצעת: ${mean.toFixed(0)} פיקסלים · שגיאה מרבית: ${Math.max(...errors).toFixed(0)} פיקסלים`;
    await wait(3000);
  } catch (error) {
    validationText.textContent = error.message || String(error);
    await wait(2500);
  } finally {
    validationOverlay.classList.add('hidden');
    isValidating = false;
  }
}

function processLandmarks(landmarks, timestamp) {
  latestFace = Boolean(landmarks);
  latestFeatures = landmarks ? extractFeatures(landmarks) : null;
  if (latestFeatures) {
    latestFeatureSequence += 1;
    validSampleCount += 1;
    faceState.textContent = 'פנים ועיניים: זוהו';
    sampleState.textContent = `דגימות תקינות: ${validSampleCount}`;
    if (calibrationModel && !isValidating) {
      const estimate = predict(latestFeatures);
      if (estimate) {
        const x = gazeFilterX.filter(estimate.x, timestamp);
        const y = gazeFilterY.filter(estimate.y, timestamp);
        gazeCursor.style.left = `${x * 100}%`;
        gazeCursor.style.top = `${y * 100}%`;
      }
    }
  } else {
    lostSampleCount += 1;
    faceState.textContent = latestFace ? 'פנים זוהו · עיניים לא זמינות' : 'פנים: לא זוהו';
    if (lostSampleCount % 5 === 0) sampleState.textContent = `דגימות שאבדו: ${lostSampleCount}`;
  }
  if (!calibrationModel) {
    trackingStatus.textContent = latestFeatures ? 'המצלמה מזהה עיניים — אפשר לכייל.' : 'ממתין לזיהוי פנים ועיניים…';
  }
}

function startFrameLoop() {
  const tick = () => {
    if (landmarkerReady && faceLandmarker && stream && cameraPreview.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && cameraPreview.currentTime !== lastVideoTime) {
      lastVideoTime = cameraPreview.currentTime;
      try {
        const now = performance.now();
        const result = faceLandmarker.detectForVideo(cameraPreview, now);
        processLandmarks(result.faceLandmarks?.[0] || null, now);
      } catch (error) {
        console.error('Face Landmarker frame error:', error);
        trackingStatus.textContent = `שגיאה בעיבוד תמונה: ${error.message || error}`;
      }
    }
    animationId = requestAnimationFrame(tick);
  };
  cancelAnimationFrame(animationId);
  animationId = requestAnimationFrame(tick);
}

async function start() {
  if (isStarted) {
    document.documentElement.requestFullscreen?.().catch(() => {});
    await runCalibration();
    return;
  }
  startButton.disabled = true;
  setSetupStatus('מבקש הרשאת מצלמה…');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    cameraPreview.srcObject = stream;
    trackingPreview.srcObject = stream;
    await cameraPreview.play();
    $('cameraPlaceholder').classList.add('hidden');

    setSetupStatus('טוען את MediaPipe Face Landmarker…');
    const vision = await FilesetResolver.forVisionTasks(WASM_URL);
    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      minFaceDetectionConfidence: 0.55,
      minFacePresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    });
    landmarkerReady = true;
    isStarted = true;
    startFrameLoop();
    setSetupStatus('המצלמה והמודל מוכנים. אפשר להתחיל בכיול.', 'good');
    startButton.textContent = 'התחל כיול במסך מלא';
    startButton.disabled = false;
  } catch (error) {
    console.error('Could not start MediaPipe:', error);
    setSetupStatus(`לא ניתן להתחיל: ${error.message || error}`, 'bad');
    startButton.disabled = false;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    faceLandmarker?.close?.();
    faceLandmarker = null;
    landmarkerReady = false;
    isStarted = false;
  }
}

startButton.addEventListener('click', start);
$('validateButton').addEventListener('click', runValidation);
$('recalibrateButton').addEventListener('click', () => {
  document.documentElement.requestFullscreen?.().catch(() => {});
  runCalibration();
});
$('exitButton').addEventListener('click', async () => {
  calibrationModel = null;
  trackingView.classList.add('hidden');
  setupView.classList.remove('hidden');
  gazeCursor.style.display = 'none';
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
});

window.addEventListener('beforeunload', () => {
  cancelAnimationFrame(animationId);
  stream?.getTracks().forEach((track) => track.stop());
  faceLandmarker?.close?.();
});
