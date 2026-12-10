/**
 * Offline On-Device MT5 / Chart OCR Engine powered by locally bundled Tesseract.js LSTM assets (`public/ocr/`).
 * - Zero external CDN calls (works 100% offline in both Web browser and Capacitor Android APK).
 * - Chromatic channel-max preprocessing preserves thin red '-' minus signs and blue profit digits in Dark Mode.
 * - Coordinate-aware Y-band reconstruction keeps split left/right MT5 columns aligned on the same row.
 */

import type { Worker, Word } from 'tesseract.js';
import { Capacitor } from '@capacitor/core';
import { getAppBuildIdentity, AppBuildIdentity } from '../config/appVersion';

export interface OfflineOcrWordBox {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  centerY: number;
  centerX: number;
  confidence?: number;
}

export interface OfflineOcrLine {
  text: string;
  centerY: number;
  minX: number;
  maxX: number;
}

export interface OfflineOcrResult {
  fullText: string;
  lines: OfflineOcrLine[];
  words: OfflineOcrWordBox[];
  confidence: number;
  telemetry?: {
    workerInitMs: number;
    workerReused: boolean;
    recognizeMs: number;
    psm: string;
    inputType: string;
    resolvedAssets: {
      workerPath: string;
      corePath: string;
      langPath: string;
      gzip: boolean;
    };
  };
}

export interface OcrPreprocessTelemetry {
  mode: PrecisionOcrVariantMode;
  sourceWidth: number;
  sourceHeight: number;
  outputWidth: number;
  outputHeight: number;
  scaleApplied: number;
  paddingPx: number;
  detectedBackground: 'dark' | 'light' | 'unknown';
  backgroundLuma: number;
  encoding: string;
  preprocessMs: number;
  stepsExecuted: string[];
}

export interface OcrPassDiagnostic {
  passIndex: number;
  variantMode: PrecisionOcrVariantMode;
  psm: '3' | '6' | '7' | '11';
  preprocess: OcrPreprocessTelemetry | null;
  workerInitMs: number;
  workerReused: boolean;
  recognizeMs: number;
  confidence: number;
  wordBoxCount: number;
  lineCount: number;
  parsedRowsCount: number;
  score: number;
  rawText: string;
  sampleBoxes: Array<{ text: string; left: number; top: number; width: number; height: number }>;
  error?: string;
}

export interface Mt5OcrScanDiagnostic {
  id: string;
  timestampIso: string;
  build: AppBuildIdentity;
  platform: {
    isNativeCapacitor: boolean;
    capacitorPlatform: string;
    origin: string;
    navigatorOnline: boolean;
    hasServiceWorkerController: boolean;
    userAgent: string;
  };
  requestedMode: 'auto' | 'offline';
  resolvedEngine: 'gemini' | 'offline-ocr' | 'cache' | 'error';
  invokedFallback: boolean;
  fallbackReason?: string;
  imageIndex: number;
  inputDimensions: { width: number; height: number } | null;
  totalDurationMs: number;
  passes: OcrPassDiagnostic[];
  finalRawText: string;
  finalConfidence: number;
  finalWordBoxCount: number;
  parserOutputSummary: Array<{
    instrument: string;
    position: string;
    lotSize: number;
    entryPrice: number;
    exitPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    netProfit: number;
    closeType: string;
    closeDateTime: string | null;
    ocrSignRecovered?: boolean;
  }>;
  validationFailures: string[];
  error?: string;
}

export interface OfflineOcrRuntimeProbe {
  build: AppBuildIdentity;
  isNativeCapacitor: boolean;
  capacitorPlatform: string;
  origin: string;
  href: string;
  hasServiceWorkerController: boolean;
  serviceWorkerCount: number;
  cacheBucketNames: string[];
  resolvedUrls: {
    workerPath: string;
    corePath: string;
    langPath: string;
    trainedDataUrl: string;
  };
  assetChecks: Array<{
    name: string;
    url: string;
    ok: boolean;
    status: number;
    bytes: number | null;
    contentType: string;
    error?: string;
  }>;
}

const MAX_DIAGNOSTIC_HISTORY = 10;
const recentMt5OcrDiagnostics: Mt5OcrScanDiagnostic[] = [];

export function recordMt5OcrScanDiagnostic(entry: Mt5OcrScanDiagnostic): void {
  recentMt5OcrDiagnostics.unshift(entry);
  if (recentMt5OcrDiagnostics.length > MAX_DIAGNOSTIC_HISTORY) {
    recentMt5OcrDiagnostics.length = MAX_DIAGNOSTIC_HISTORY;
  }
}

export function getRecentMt5OcrScanDiagnostics(): Mt5OcrScanDiagnostic[] {
  return [...recentMt5OcrDiagnostics];
}

export function clearMt5OcrScanDiagnostics(): void {
  recentMt5OcrDiagnostics.length = 0;
}

export function getRuntimePlatformSnapshot() {
  let isNative = false;
  let capPlatform = 'web';
  try {
    isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
    capPlatform = typeof Capacitor !== 'undefined' ? Capacitor.getPlatform() : 'web';
  } catch {
    isNative = false;
    capPlatform = 'web';
  }
  return {
    isNativeCapacitor: isNative,
    capacitorPlatform: capPlatform,
    origin: typeof window !== 'undefined' ? window.location.origin : 'node',
    navigatorOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    hasServiceWorkerController:
      typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
  };
}

let cachedWorkerPromise: Promise<Worker> | null = null;
let workerQueuePromise: Promise<void> = Promise.resolve();
let lastWorkerParamsKey: string | null = null;
let lastWorkerInitMs = 0;
let lastResolvedAssets = {
  workerPath: '',
  corePath: '',
  langPath: '',
  gzip: false,
};

function isBrowserLikeEnv(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function resolveBrowserAssetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '');
  try {
    const base =
      typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
        ? `${window.location.origin}/`
        : window.location.href;
    return new URL(clean, base).href;
  } catch {
    return `/${clean}`;
  }
}

export async function probeOfflineOcrRuntimeEnvironment(): Promise<OfflineOcrRuntimeProbe> {
  const snap = getRuntimePlatformSnapshot();
  const build = getAppBuildIdentity();
  const workerPath = isBrowserLikeEnv() ? resolveBrowserAssetUrl('ocr/worker.min.js') : 'public/ocr/worker.min.js';
  const corePath = isBrowserLikeEnv() ? resolveBrowserAssetUrl('ocr') : 'public/ocr';
  const langPath = isBrowserLikeEnv() ? resolveBrowserAssetUrl('ocr') : 'public/ocr';
  const trainedDataUrl = isBrowserLikeEnv()
    ? resolveBrowserAssetUrl('ocr/eng.traineddata')
    : 'public/ocr/eng.traineddata';

  let serviceWorkerCount = 0;
  let cacheBucketNames: string[] = [];
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      serviceWorkerCount = regs.length;
    } catch {}
  }
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      cacheBucketNames = await window.caches.keys();
    } catch {}
  }

  const assetsToProbe = [
    { name: 'worker.min.js', url: workerPath },
    { name: 'eng.traineddata', url: trainedDataUrl },
    { name: 'tesseract-core-simd-lstm.wasm.js', url: resolveBrowserAssetUrl('ocr/tesseract-core-simd-lstm.wasm.js') },
    {
      name: 'tesseract-core-relaxedsimd-lstm.wasm.js',
      url: resolveBrowserAssetUrl('ocr/tesseract-core-relaxedsimd-lstm.wasm.js'),
    },
    { name: 'tesseract-core-lstm.wasm.js', url: resolveBrowserAssetUrl('ocr/tesseract-core-lstm.wasm.js') },
  ];

  const assetChecks = await Promise.all(
    assetsToProbe.map(async (asset) => {
      if (!isBrowserLikeEnv() || typeof fetch !== 'function') {
        return {
          name: asset.name,
          url: asset.url,
          ok: false,
          status: 0,
          bytes: null,
          contentType: '',
          error: 'Non-browser environment',
        };
      }
      try {
        const res = await fetch(asset.url, { cache: 'no-store' });
        const buf = res.ok ? await res.arrayBuffer() : null;
        return {
          name: asset.name,
          url: asset.url,
          ok: res.ok && (buf ? buf.byteLength > 0 : false),
          status: res.status,
          bytes: buf ? buf.byteLength : null,
          contentType: res.headers.get('content-type') || '',
        };
      } catch (err: any) {
        return {
          name: asset.name,
          url: asset.url,
          ok: false,
          status: 0,
          bytes: null,
          contentType: '',
          error: String(err?.message || err || 'Fetch failed'),
        };
      }
    })
  );

  return {
    build,
    isNativeCapacitor: snap.isNativeCapacitor,
    capacitorPlatform: snap.capacitorPlatform,
    origin: snap.origin,
    href: typeof window !== 'undefined' ? window.location.href : 'node',
    hasServiceWorkerController: snap.hasServiceWorkerController,
    serviceWorkerCount,
    cacheBucketNames,
    resolvedUrls: {
      workerPath,
      corePath,
      langPath,
      trainedDataUrl,
    },
    assetChecks,
  };
}

async function createOfflineTesseractWorker(): Promise<Worker> {
  const initStart = Date.now();
  const tesseractMod = await import('tesseract.js');
  const { createWorker, OEM, PSM } = tesseractMod;
  lastWorkerParamsKey = null;

  const isBrowser = isBrowserLikeEnv();
  const resolvedWorkerPath = isBrowser ? resolveBrowserAssetUrl('ocr/worker.min.js') : 'node-default';
  const resolvedCorePath = isBrowser ? resolveBrowserAssetUrl('ocr') : 'node-default';
  const resolvedLangPath = isBrowser
    ? resolveBrowserAssetUrl('ocr')
    : `${(
        typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : '.'
      ).replace(/[\\/]+$/, '')}/public/ocr`;

  lastResolvedAssets = {
    workerPath: resolvedWorkerPath,
    corePath: resolvedCorePath,
    langPath: resolvedLangPath,
    gzip: false,
  };

  const baseOptions: Record<string, any> = isBrowser
    ? {
        workerPath: resolvedWorkerPath,
        corePath: resolvedCorePath,
        langPath: resolvedLangPath,
        workerBlobURL: false,
        cacheMethod: 'none',
        // Android Gradle AAPT2 auto-decompresses *.gz assets and strips the .gz suffix inside APKs,
        // so we bundle uncompressed `public/ocr/eng.traineddata` with `gzip: false` for 100% parity.
        gzip: false,
      }
    : {
        langPath: resolvedLangPath,
        cacheMethod: 'none',
        gzip: false,
      };

  // tesseract.js swallows loadLanguage/initialize rejections inside `.catch(() => {})` without
  // rejecting the createWorker Promise. Passing `errorHandler` + an init timeout guarantees fast,
  // deterministic failure instead of infinite loading if any worker step fails.
  const worker = await new Promise<Worker>((resolve, reject) => {
    let settled = false;
    const finishResolve = (w: Worker) => {
      if (settled) return;
      settled = true;
      clearTimeout(initTimer);
      resolve(w);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(initTimer);
      reject(err instanceof Error ? err : new Error(String(err || 'Tesseract worker init failed')));
    };

    const initTimer = setTimeout(() => {
      finishReject(new Error('Inisialisasi mesin OCR offline timeout (20s).'));
    }, 20_000);

    createWorker('eng', OEM.LSTM_ONLY, {
      ...baseOptions,
      errorHandler: (err: unknown) => {
        finishReject(err);
      },
    })
      .then(finishResolve)
      .catch(finishReject);
  });

  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
    tessedit_char_whitelist: '',
  });
  lastWorkerParamsKey = `${String(PSM.SINGLE_BLOCK)}||0`;
  lastWorkerInitMs = Date.now() - initStart;
  return worker;
}

async function getOfflineWorker(): Promise<{ worker: Worker; reused: boolean; initMs: number }> {
  const wasCached = Boolean(cachedWorkerPromise);
  if (!cachedWorkerPromise) {
    cachedWorkerPromise = createOfflineTesseractWorker().catch((err) => {
      cachedWorkerPromise = null;
      lastWorkerParamsKey = null;
      throw err;
    });
  }
  const start = Date.now();
  const worker = await cachedWorkerPromise;
  return {
    worker,
    reused: wasCached,
    initMs: wasCached ? Date.now() - start : lastWorkerInitMs,
  };
}

/**
 * Starts initializing the local WASM + LSTM eng.traineddata worker in the background
 * so offline OCR starts immediately when a screenshot is chosen.
 */
export function prewarmOfflineTesseractWorker(): void {
  if (!isBrowserLikeEnv()) return;
  void getOfflineWorker().catch(() => {
    // Ignore warmup failures; actual scan handles errors cleanly
  });
}

export async function terminateOfflineTesseractWorker(): Promise<void> {
  const existing = cachedWorkerPromise;
  cachedWorkerPromise = null;
  lastWorkerParamsKey = null;
  if (existing) {
    try {
      const worker = await existing;
      await worker.terminate();
    } catch {
      // ignore termination failure
    }
  }
}

/**
 * Reconstructs clean horizontal rows from word bounding boxes so left-column labels/prices
 * and right-column timestamps/profits remain paired even when MT5 renders wide whitespace gaps.
 */
export function reconstructStructuredLinesFromWords(
  words: OfflineOcrWordBox[]
): OfflineOcrLine[] {
  if (!Array.isArray(words) || words.length === 0) return [];

  const heights = words
    .map((w) => w.height)
    .filter((h) => Number.isFinite(h) && h >= 8)
    .sort((a, b) => a - b);
  const fallbackHeights = words
    .map((w) => w.height)
    .filter((h) => Number.isFinite(h) && h > 0)
    .sort((a, b) => a - b);
  const activeHeights = heights.length > 0 ? heights : fallbackHeights;
  const medianH =
    activeHeights.length > 0 ? activeHeights[Math.floor(activeHeights.length / 2)] : 18;
  const rowTolerance = Math.max(9, medianH * 0.68);

  const sortedByY = [...words].sort((a, b) => a.centerY - b.centerY || a.left - b.left);
  const bands: Array<{ meanY: number; items: OfflineOcrWordBox[] }> = [];

  for (const w of sortedByY) {
    let targetBand: { meanY: number; items: OfflineOcrWordBox[] } | null = null;
    let bestDist = Infinity;
    for (const band of bands) {
      const dist = Math.abs(w.centerY - band.meanY);
      if (dist <= rowTolerance && dist < bestDist) {
        bestDist = dist;
        targetBand = band;
      }
    }
    if (targetBand) {
      targetBand.items.push(w);
      targetBand.meanY =
        targetBand.items.reduce((acc, item) => acc + item.centerY, 0) /
        targetBand.items.length;
    } else {
      bands.push({ meanY: w.centerY, items: [w] });
    }
  }

  bands.sort((a, b) => a.meanY - b.meanY);

  const lines: OfflineOcrLine[] = [];
  for (const band of bands) {
    band.items.sort((a, b) => a.left - b.left);
    let lineText = '';
    let prevRight = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;

    for (const item of band.items) {
      const cleanToken = item.text.trim();
      if (!cleanToken) continue;
      if (item.left < minX) minX = item.left;
      const itemRight = item.left + item.width;
      if (itemRight > maxX) maxX = itemRight;

      if (!lineText) {
        lineText = cleanToken;
      } else {
        const gap = item.left - prevRight;
        lineText += gap > medianH * 1.35 ? `   ${cleanToken}` : ` ${cleanToken}`;
      }
      prevRight = itemRight;
    }

    if (lineText) {
      lines.push({
        text: lineText,
        centerY: band.meanY,
        minX: Number.isFinite(minX) ? minX : 0,
        maxX: Number.isFinite(maxX) ? maxX : 0,
      });
    }
  }

  return lines;
}

/**
 * Generates high-precision Black-on-White OCR image variants from a Data URL in the browser:
 * - Variant 0 (Primary): Upscaled + 24px white padding + Chromatic Contrast Extraction
 *   (uses max RGB channel delta from background so red '-' losses, blue profits, and muted grey S/L & T/P labels become crisp black).
 * - Variant 1 (Soft Fallback): Upscaled soft grayscale inversion with boosted contrast for tricky anti-aliased screens.
 */
export type PrecisionOcrVariantMode = 'chromatic_sharp' | 'soft_luma';

function renderCanvasOcrVariantWithTelemetry(
  img: HTMLImageElement,
  mode: PrecisionOcrVariantMode,
  fallbackUrl: string
): { dataUrl: string; telemetry: OcrPreprocessTelemetry } {
  const startMs = Date.now();
  const srcW = img.width;
  const srcH = img.height;
  const stepsExecuted: string[] = [];
  if (!srcW || !srcH) {
    return {
      dataUrl: fallbackUrl,
      telemetry: {
        mode,
        sourceWidth: srcW,
        sourceHeight: srcH,
        outputWidth: srcW,
        outputHeight: srcH,
        scaleApplied: 1,
        paddingPx: 0,
        detectedBackground: 'unknown',
        backgroundLuma: 0,
        encoding: 'passthrough',
        preprocessMs: Date.now() - startMs,
        stepsExecuted: ['invalid-source-passthrough'],
      },
    };
  }

  // Keep full 1080px+ native portrait screenshots at 1:1 (avoiding 0.75-0.92x blur on 1080x2400 screens)
  // and upscale compact crops so thin strokes ('1' top serif vs '7' bar, '-', '.') keep ~28-40px glyph height.
  const maxOcrWidth = 1440;
  let scale =
    srcW < 920
      ? Math.min(2.2, 1320 / srcW)
      : srcW > maxOcrWidth
      ? maxOcrWidth / srcW
      : 1;
  const maxPixelBudget = 4_200_000;
  if (srcW * scale * (srcH * scale) > maxPixelBudget) {
    scale = Math.max(0.65, Math.sqrt(maxPixelBudget / (srcW * srcH)));
  }
  const innerW = Math.round(srcW * scale);
  const innerH = Math.round(srcH * scale);
  const pad = 20;
  const outW = innerW + pad * 2;
  const outH = innerH + pad * 2;
  stepsExecuted.push(
    `resize(${srcW}x${srcH}->${innerW}x${innerH},scale=${scale.toFixed(2)},pad=${pad}px)`
  );

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      dataUrl: fallbackUrl,
      telemetry: {
        mode,
        sourceWidth: srcW,
        sourceHeight: srcH,
        outputWidth: srcW,
        outputHeight: srcH,
        scaleApplied: 1,
        paddingPx: 0,
        detectedBackground: 'unknown',
        backgroundLuma: 0,
        encoding: 'passthrough-no-ctx',
        preprocessMs: Date.now() - startMs,
        stepsExecuted: ['canvas-2d-unavailable'],
      },
    };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  const isNearNativeScale = Math.abs(scale - 1) < 0.015;
  ctx.imageSmoothingEnabled = !isNearNativeScale;
  if (!isNearNativeScale) {
    ctx.imageSmoothingQuality = 'high';
  }
  ctx.drawImage(img, pad, pad, innerW, innerH);

  const imgData = ctx.getImageData(pad, pad, innerW, innerH);
  const pixels = imgData.data;

  // Estimate background RGB median from sparse grid
  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];
  const step = Math.max(16, Math.floor(pixels.length / 3000) * 4);
  for (let i = 0; i < pixels.length; i += step) {
    rSamples.push(pixels[i]);
    gSamples.push(pixels[i + 1]);
    bSamples.push(pixels[i + 2]);
  }
  rSamples.sort((a, b) => a - b);
  gSamples.sort((a, b) => a - b);
  bSamples.sort((a, b) => a - b);
  const mid = Math.floor(rSamples.length / 2);
  const bgR = rSamples[mid] ?? 18;
  const bgG = gSamples[mid] ?? 22;
  const bgB = bSamples[mid] ?? 28;
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const isDarkBg = bgLum < 128;
  stepsExecuted.push(
    `bg-median-detect(${isDarkBg ? 'dark' : 'light'},luma=${Math.round(bgLum)})`
  );

  // Measure adaptive 98th-percentile ink contrast so thin anti-aliased strokes (like '1' serif)
  // are never over-darkened into horizontal '7' bars.
  if (mode === 'chromatic_sharp') {
    const inkSamples: number[] = [];
    for (let i = 0; i < pixels.length; i += step) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const dR = isDarkBg ? r - bgR : bgR - r;
      const dG = isDarkBg ? g - bgG : bgG - g;
      const dB = isDarkBg ? b - bgB : bgB - b;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const dLum = isDarkBg ? lum - bgLum : bgLum - lum;
      inkSamples.push(Math.max(0, dR, dG, dB, dLum));
    }
    inkSamples.sort((a, b) => a - b);
    const p98 = inkSamples[Math.min(inkSamples.length - 1, Math.floor(inkSamples.length * 0.98))] ?? 175;
    const fgSpan = Math.max(125, Math.min(205, Math.round(p98 * 0.85)));
    const noiseFloor = 13;

    const lut = new Uint8ClampedArray(256);
    for (let s = 0; s < 256; s++) {
      if (s <= noiseFloor) {
        lut[s] = 255;
      } else {
        const normalized = Math.min(1, (s - noiseFloor) / fgSpan);
        lut[s] = Math.round(255 * (1 - Math.pow(normalized, 1.02)));
      }
    }
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const deltaR = isDarkBg ? r - bgR : bgR - r;
      const deltaG = isDarkBg ? g - bgG : bgG - g;
      const deltaB = isDarkBg ? b - bgB : bgB - b;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const deltaLuma = isDarkBg ? luma - bgLum : bgLum - luma;
      const inkStrength = Math.max(0, deltaR, deltaG, deltaB, deltaLuma) | 0;
      const v = lut[inkStrength > 255 ? 255 : inkStrength];
      pixels[i] = v;
      pixels[i + 1] = v;
      pixels[i + 2] = v;
      pixels[i + 3] = 255;
    }
    stepsExecuted.push(`chromatic-channel-max-lut(gamma=1.02,span=${fgSpan})`);
  } else {
    for (let i = 0; i < pixels.length; i += 4) {
      let lum = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
      if (isDarkBg) lum = 255 - lum;
      const stretched = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.42 + 128)));
      pixels[i] = stretched;
      pixels[i + 1] = stretched;
      pixels[i + 2] = stretched;
      pixels[i + 3] = 255;
    }
    stepsExecuted.push('soft-luma-contrast-stretch(1.42x)');
  }

  ctx.putImageData(imgData, pad, pad);
  // Encode preprocessed Black-on-White text as lossless PNG so thin 1px '-' minus signs and '.' decimals
  // never suffer lossy WebP mosquito artifacts.
  const url = canvas.toDataURL('image/png');
  stepsExecuted.push('encode-lossless-png');
  canvas.width = 0;
  canvas.height = 0;

  return {
    dataUrl: url,
    telemetry: {
      mode,
      sourceWidth: srcW,
      sourceHeight: srcH,
      outputWidth: outW,
      outputHeight: outH,
      scaleApplied: Number(scale.toFixed(3)),
      paddingPx: pad,
      detectedBackground: isDarkBg ? 'dark' : 'light',
      backgroundLuma: Math.round(bgLum),
      encoding: 'image/png',
      preprocessMs: Date.now() - startMs,
      stepsExecuted,
    },
  };
}

/**
 * Generates a single Black-on-White OCR image variant on demand along with full preprocessing telemetry.
 */
export async function preparePrecisionOcrVariantWithTelemetry(
  dataUrl: string,
  mode: PrecisionOcrVariantMode = 'chromatic_sharp'
): Promise<{ dataUrl: string; telemetry: OcrPreprocessTelemetry | null }> {
  if (!isBrowserLikeEnv() || typeof Image === 'undefined') {
    return { dataUrl, telemetry: null };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve({ dataUrl, telemetry: null });
    img.onload = () => {
      try {
        resolve(renderCanvasOcrVariantWithTelemetry(img, mode, dataUrl));
      } catch {
        resolve({ dataUrl, telemetry: null });
      }
    };
    img.src = dataUrl;
  });
}

/**
 * Generates a single Black-on-White OCR image variant on demand (avoids wasting CPU encoding unused variants).
 */
export async function preparePrecisionOcrVariant(
  dataUrl: string,
  mode: PrecisionOcrVariantMode = 'chromatic_sharp'
): Promise<string> {
  const { dataUrl: out } = await preparePrecisionOcrVariantWithTelemetry(dataUrl, mode);
  return out;
}

/**
 * Generates high-precision Black-on-White OCR image variants from a Data URL in the browser.
 */
export async function preparePrecisionOcrVariants(dataUrl: string): Promise<string[]> {
  if (!isBrowserLikeEnv() || typeof Image === 'undefined') {
    return [dataUrl];
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve([dataUrl]);
    img.onload = () => {
      try {
        const primary = renderCanvasOcrVariantWithTelemetry(img, 'chromatic_sharp', dataUrl).dataUrl;
        const soft = renderCanvasOcrVariantWithTelemetry(img, 'soft_luma', dataUrl).dataUrl;
        resolve(primary === soft ? [primary] : [primary, soft]);
      } catch {
        resolve([dataUrl]);
      }
    };
    img.src = dataUrl;
  });
}

function collectWordsFromTesseractData(data: any): OfflineOcrWordBox[] {
  const words: OfflineOcrWordBox[] = [];
  if (!data || !Array.isArray(data.blocks)) return words;

  for (const block of data.blocks) {
    const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
    for (const para of paragraphs) {
      const lines = Array.isArray(para?.lines) ? para.lines : [];
      for (const line of lines) {
        const lineWords: Word[] = Array.isArray(line?.words) ? line.words : [];
        for (const w of lineWords) {
          const text = String(w?.text || '').trim();
          if (!text || !w?.bbox) continue;
          const x0 = Number(w.bbox.x0) || 0;
          const y0 = Number(w.bbox.y0) || 0;
          const x1 = Number(w.bbox.x1) || x0;
          const y1 = Number(w.bbox.y1) || y0;
          const width = Math.max(1, x1 - x0);
          const height = Math.max(1, y1 - y0);
          words.push({
            text,
            left: x0,
            top: y0,
            width,
            height,
            centerX: x0 + width / 2,
            centerY: y0 + height / 2,
            confidence: Number.isFinite(Number(w?.confidence)) ? Number(w.confidence) : undefined,
          });
        }
      }
    }
  }
  return words;
}

function fastDataUrlToRecognizeInput(input: string | Buffer): string | Buffer | Blob {
  if (
    typeof input !== 'string' ||
    !input.startsWith('data:image/') ||
    !isBrowserLikeEnv() ||
    typeof Blob === 'undefined' ||
    typeof atob !== 'function'
  ) {
    return input;
  }
  try {
    const commaIdx = input.indexOf(',');
    if (commaIdx === -1) return input;
    const header = input.slice(0, commaIdx);
    const mimeMatch = header.match(/^data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : 'image/webp';
    const binStr = atob(input.slice(commaIdx + 1));
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return input;
  }
}

/**
 * Runs 100% offline on-device OCR on an image Data URL / Buffer / image source.
 * Serialized through `workerQueuePromise` so concurrent callers safely share one lightweight WASM worker.
 */
export async function runOfflineTesseractOcr(
  imageInput: string | Buffer | Blob,
  options?: {
    psm?: '3' | '4' | '6' | '7' | '8' | '11' | '13';
    charWhitelist?: string;
    disableDictionary?: boolean;
  }
): Promise<OfflineOcrResult> {
  let resultResolve!: (val: OfflineOcrResult) => void;
  let resultReject!: (err: unknown) => void;
  const outPromise = new Promise<OfflineOcrResult>((res, rej) => {
    resultResolve = res;
    resultReject = rej;
  });

  workerQueuePromise = workerQueuePromise.then(async () => {
    try {
      const { PSM } = await import('tesseract.js');
      const { worker, reused, initMs } = await getOfflineWorker();
      const targetPsm = options?.psm
        ? (options.psm as unknown as typeof PSM.SINGLE_BLOCK)
        : PSM.SINGLE_BLOCK;
      const whitelist = options?.charWhitelist ?? '';
      const nextParamsKey = `${String(targetPsm)}|${whitelist}`;
      if (lastWorkerParamsKey !== nextParamsKey) {
        await worker.setParameters({
          tessedit_pageseg_mode: targetPsm,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
          tessedit_char_whitelist: whitelist,
        });
        lastWorkerParamsKey = nextParamsKey;
      }

      const recognizeTarget =
        typeof Blob !== 'undefined' && imageInput instanceof Blob
          ? imageInput
          : fastDataUrlToRecognizeInput(imageInput as string | Buffer);
      const inputType =
        typeof Blob !== 'undefined' && recognizeTarget instanceof Blob
          ? `Blob(${recognizeTarget.type || 'bin'},${recognizeTarget.size}B)`
          : typeof Buffer !== 'undefined' && Buffer.isBuffer(recognizeTarget)
          ? `Buffer(${recognizeTarget.length}B)`
          : 'string';

      const recognizeStart = Date.now();
      let recognizeTimer: ReturnType<typeof setTimeout> | null = null;
      const recognized = await Promise.race([
        worker.recognize(recognizeTarget as any, {}, { text: true, blocks: true }),
        new Promise<never>((_, reject) => {
          recognizeTimer = setTimeout(() => {
            reject(new Error('Proses OCR offline melebihi batas waktu (25s).'));
          }, 25_000);
        }),
      ]).finally(() => {
        if (recognizeTimer !== null) clearTimeout(recognizeTimer);
      });
      const recognizeMs = Date.now() - recognizeStart;
      const words = collectWordsFromTesseractData(recognized?.data);
      const reconstructed = reconstructStructuredLinesFromWords(words);
      const rawText = String(recognized?.data?.text || '');
      const structuredText =
        reconstructed.length > 0
          ? reconstructed.map((l) => l.text).join('\n')
          : rawText;

      resultResolve({
        fullText: structuredText,
        lines: reconstructed,
        words,
        confidence: Number(recognized?.data?.confidence || 0),
        telemetry: {
          workerInitMs: initMs,
          workerReused: reused,
          recognizeMs,
          psm: String(targetPsm),
          inputType,
          resolvedAssets: { ...lastResolvedAssets },
        },
      });
    } catch (err) {
      // Terminate & reset cached worker if WASM threw or timed out so subsequent offline scans recover cleanly
      await terminateOfflineTesseractWorker().catch(() => {});
      resultReject(err);
    }
  });

  return outPromise;
}

function loadHtmlImage(dataUrl: string): Promise<HTMLImageElement | null> {
  if (!isBrowserLikeEnv() || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function renderNormalizedCropBlob(
  sourceImg: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetMinHeight = 76
): Promise<Blob | null> {
  if (!isBrowserLikeEnv() || sw < 2 || sh < 2) return Promise.resolve(null);
  const scale = Math.max(2.0, Math.min(3.6, targetMinHeight / Math.max(10, sh)));
  const innerW = Math.max(8, Math.round(sw * scale));
  const innerH = Math.max(8, Math.round(sh * scale));
  const pad = 18;
  const canvas = document.createElement('canvas');
  canvas.width = innerW + pad * 2;
  canvas.height = innerH + pad * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return Promise.resolve(null);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceImg, sx, sy, sw, sh, pad, pad, innerW, innerH);

  const imgData = ctx.getImageData(pad, pad, innerW, innerH);
  const pixels = imgData.data;

  // Estimate local background from crop perimeter pixels (top/bottom edges avoid center digits)
  const rEdge: number[] = [];
  const gEdge: number[] = [];
  const bEdge: number[] = [];
  for (let x = 0; x < innerW; x += Math.max(1, Math.floor(innerW / 32))) {
    for (const y of [0, innerH - 1]) {
      const idx = (y * innerW + x) * 4;
      rEdge.push(pixels[idx]);
      gEdge.push(pixels[idx + 1]);
      bEdge.push(pixels[idx + 2]);
    }
  }
  rEdge.sort((a, b) => a - b);
  gEdge.sort((a, b) => a - b);
  bEdge.sort((a, b) => a - b);
  const mid = Math.floor(rEdge.length / 2);
  const bgR = rEdge[mid] ?? 20;
  const bgG = gEdge[mid] ?? 24;
  const bgB = bEdge[mid] ?? 30;
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const isDarkBg = bgLum < 128;

  // Find peak ink inside this numeric box so even muted colors reach clean contrast without serif inflation
  let peakInk = 110;
  for (let i = 0; i < pixels.length; i += 16) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const ink = Math.max(
      0,
      isDarkBg ? r - bgR : bgR - r,
      isDarkBg ? g - bgG : bgG - g,
      isDarkBg ? b - bgB : bgB - b,
      isDarkBg ? lum - bgLum : bgLum - lum
    );
    if (ink > peakInk) peakInk = ink;
  }
  const span = Math.max(85, Math.min(200, Math.round(peakInk * 0.82)));
  const noiseFloor = 12;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const ink = Math.max(
      0,
      isDarkBg ? r - bgR : bgR - r,
      isDarkBg ? g - bgG : bgG - g,
      isDarkBg ? b - bgB : bgB - b,
      isDarkBg ? lum - bgLum : bgLum - lum
    );
    let v = 255;
    if (ink > noiseFloor) {
      const normalized = Math.min(1, (ink - noiseFloor) / span);
      v = Math.round(255 * (1 - Math.pow(normalized, 1.04)));
    }
    pixels[i] = v;
    pixels[i + 1] = v;
    pixels[i + 2] = v;
    pixels[i + 3] = 255;
  }

  ctx.putImageData(imgData, pad, pad);
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        canvas.width = 0;
        canvas.height = 0;
        resolve(blob);
      },
      'image/png'
    );
  });
}

/**
 * Targeted digit-only re-recognition for MT5 Profit, Lot, and Price boxes:
 * Crops ambiguous numeric word boxes (especially containing 1/7/3/8/5/6/9/0 or OCR letter-noise)
 * at 3x resolution directly from the original crisp screenshot and runs Tesseract PSM.SINGLE_LINE
 * with strict digit whitelist (`0123456789.,+-`) + disabled language ngram bias.
 */
export async function refineMt5OcrNumericWordsFromImage(
  originalDataUrl: string,
  ocrResult: OfflineOcrResult,
  preprocess: OcrPreprocessTelemetry | null
): Promise<OfflineOcrResult> {
  if (
    !isBrowserLikeEnv() ||
    !originalDataUrl.startsWith('data:image/') ||
    !ocrResult.words.length ||
    !preprocess ||
    preprocess.scaleApplied <= 0
  ) {
    return ocrResult;
  }

  const img = await loadHtmlImage(originalDataUrl);
  if (!img || !img.width || !img.height) return ocrResult;

  const scale = preprocess.scaleApplied;
  const pad = preprocess.paddingPx;

  let pageMinX = Infinity;
  let pageMaxX = -Infinity;
  for (const w of ocrResult.words) {
    if (w.left < pageMinX) pageMinX = w.left;
    const right = w.left + w.width;
    if (right > pageMaxX) pageMaxX = right;
  }
  const rightColMinX =
    Number.isFinite(pageMinX) && Number.isFinite(pageMaxX) && pageMaxX > pageMinX + 40
      ? pageMinX + (pageMaxX - pageMinX) * 0.58
      : Infinity;

  const candidateIndices: number[] = [];
  for (let i = 0; i < ocrResult.words.length; i++) {
    const w = ocrResult.words[i];
    const t = w.text.trim();
    if (!t || w.height < 6 || w.width < 4) continue;
    // Skip timestamps / dates & clearly alphabetic pair/status words
    if (/^\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}$/.test(t) || /^\d{1,2}:\d{2}(?::\d{2})?$/.test(t)) {
      continue;
    }
    if (/[A-Za-z]{2,}/.test(t) && !/^[OoIl|SZQDB0-9.,+\-−]+$/.test(t)) {
      continue;
    }
    const isNumericCandidate =
      /^[+\-−~_()]?[0-9OoIl|SZQDB][0-9OoIl|SZQDB.,\s]*$/.test(t) &&
      (/[0-9]/.test(t) || (/[OoIl|]/.test(t) && /[.,]/.test(t)));
    if (!isNumericCandidate) continue;

    const isRightCol = w.centerX >= rightColMinX;
    const hasRiskyDigitOrNoise = /[17385690OoIl|SZQDB]/.test(t);
    const lowConf = w.confidence !== undefined && w.confidence < 89;
    if (isRightCol || hasRiskyDigitOrNoise || lowConf) {
      candidateIndices.push(i);
    }
  }

  // Prioritize right-column P/L and low-confidence numbers first, capped at 28 crops (~350ms total)
  candidateIndices.sort((ia, ib) => {
    const a = ocrResult.words[ia];
    const b = ocrResult.words[ib];
    const aRight = a.centerX >= rightColMinX ? 1 : 0;
    const bRight = b.centerX >= rightColMinX ? 1 : 0;
    if (aRight !== bRight) return bRight - aRight;
    return (a.confidence ?? 80) - (b.confidence ?? 80);
  });
  const selectedIndices = candidateIndices.slice(0, 28);
  if (selectedIndices.length === 0) return ocrResult;

  const updatedWords = ocrResult.words.map((w) => ({ ...w }));
  let anyChanged = false;

  for (const idx of selectedIndices) {
    const w = ocrResult.words[idx];
    // Find horizontal neighbors on the same row so left-padding catches detached '-' minus signs
    // without touching adjacent price/arrow tokens.
    let leftLimitPre = 0;
    let rightLimitPre = preprocess.outputWidth;
    for (let j = 0; j < ocrResult.words.length; j++) {
      if (j === idx) continue;
      const other = ocrResult.words[j];
      if (Math.abs(other.centerY - w.centerY) > Math.max(10, w.height * 0.75)) continue;
      const otherRight = other.left + other.width;
      if (otherRight <= w.left + 2 && otherRight > leftLimitPre) {
        leftLimitPre = otherRight + 1;
      }
      if (other.left >= w.left + w.width - 2 && other.left < rightLimitPre) {
        rightLimitPre = other.left - 1;
      }
    }

    const extraLeftPre = Math.min(Math.max(14, Math.round(w.height * 1.15)), Math.max(4, w.left - leftLimitPre));
    const extraRightPre = Math.min(Math.max(8, Math.round(w.height * 0.45)), Math.max(4, rightLimitPre - (w.left + w.width)));
    const extraYPre = Math.max(4, Math.round(w.height * 0.35));

    const preLeft = Math.max(pad, w.left - extraLeftPre);
    const preTop = Math.max(pad, w.top - extraYPre);
    const preRight = Math.min(preprocess.outputWidth - pad, w.left + w.width + extraRightPre);
    const preBottom = Math.min(preprocess.outputHeight - pad, w.top + w.height + extraYPre);

    const sx = Math.max(0, Math.floor((preLeft - pad) / scale));
    const sy = Math.max(0, Math.floor((preTop - pad) / scale));
    const ex = Math.min(img.width, Math.ceil((preRight - pad) / scale));
    const ey = Math.min(img.height, Math.ceil((preBottom - pad) / scale));
    const sw = ex - sx;
    const sh = ey - sy;
    if (sw < 4 || sh < 4) continue;

    const cropBlob = await renderNormalizedCropBlob(img, sx, sy, sw, sh, 78);
    if (!cropBlob) continue;

    try {
      const cropRes = await runOfflineTesseractOcr(cropBlob, {
        psm: '7',
        charWhitelist: '0123456789.,+-',
        disableDictionary: true,
      });
      const candidateText = cropRes.fullText.replace(/\s+/g, '').trim();
      if (!candidateText || !/\d/.test(candidateText)) continue;

      const origClean = w.text.trim();
      // Sanity: length shouldn't explode wildly (prevent accidentally swallowing unrelated tokens)
      if (candidateText.length > origClean.length + 3 || candidateText.length + 2 < origClean.length) {
        continue;
      }

      const cropConf = Number.isFinite(cropRes.confidence) ? cropRes.confidence : 0;
      const origConf = w.confidence ?? 75;
      const origHadNonDigitNoise = /[A-Za-z|]/.test(origClean);
      const recoveredSign =
        (candidateText.startsWith('-') || candidateText.startsWith('+')) &&
        !/^[+-]/.test(origClean) &&
        candidateText.slice(1) === origClean;
      const digitsOnlyOrig = origClean.replace(/[^0-9]/g, '');
      const digitsOnlyCrop = candidateText.replace(/[^0-9]/g, '');
      const changedDigits = digitsOnlyOrig !== digitsOnlyCrop;

      if (candidateText !== origClean) {
        const shouldAdopt =
          origHadNonDigitNoise ||
          recoveredSign ||
          (changedDigits && cropConf >= Math.max(66, origConf - 4)) ||
          (!changedDigits && cropConf >= origConf - 2);

        if (shouldAdopt && cropConf >= 52) {
          updatedWords[idx].text = candidateText;
          updatedWords[idx].confidence = Math.max(origConf, cropConf);
          anyChanged = true;
        }
      }
    } catch {
      // Ignore individual crop OCR failures; keep original pass word
    }
  }

  if (!anyChanged) return ocrResult;

  const rebuiltLines = reconstructStructuredLinesFromWords(updatedWords);
  return {
    ...ocrResult,
    words: updatedWords,
    lines: rebuiltLines,
    fullText: rebuiltLines.length > 0 ? rebuiltLines.map((l) => l.text).join('\n') : ocrResult.fullText,
  };
}

/**
 * Extracts sharp Y-axis right-edge price tags from Chart / TradingView screenshots
 * using a zoomed digit-only strip (eliminating 1<->7, 3<->8, and 5<->S confusion on small axis labels).
 */
export async function extractRightAxisDigitStripOcr(dataUrl: string): Promise<OfflineOcrResult | null> {
  if (!isBrowserLikeEnv() || !dataUrl.startsWith('data:image/')) return null;
  const img = await loadHtmlImage(dataUrl);
  if (!img || img.width < 120 || img.height < 120) return null;

  const stripX = Math.floor(img.width * 0.72);
  const stripW = img.width - stripX;
  const targetH = Math.min(2200, Math.round(img.height * 1.8));
  const scale = Math.max(2.0, Math.min(3.6, targetH / Math.max(10, img.height)));
  const pad = 18;
  const stripBlob = await renderNormalizedCropBlob(img, stripX, 0, stripW, img.height, targetH);
  if (!stripBlob) return null;

  try {
    const res = await runOfflineTesseractOcr(stripBlob, {
      psm: '11',
      charWhitelist: '0123456789.,+-',
      disableDictionary: true,
    });
    const mappedWords: OfflineOcrWordBox[] = res.words.map((w) => {
      const left = stripX + (w.left - pad) / scale;
      const top = (w.top - pad) / scale;
      const width = w.width / scale;
      const height = w.height / scale;
      return {
        ...w,
        left,
        top,
        width,
        height,
        centerX: left + width / 2,
        centerY: top + height / 2,
      };
    });
    const mappedLines = reconstructStructuredLinesFromWords(mappedWords);
    return {
      ...res,
      words: mappedWords,
      lines: mappedLines,
      fullText: mappedLines.length > 0 ? mappedLines.map((l) => l.text).join('\n') : res.fullText,
    };
  } catch {
    return null;
  }
}

