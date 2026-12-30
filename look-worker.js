// Cuts the person out of the picture and finds the face, away from the page so neither can slow it down.
import { FilesetResolver, ImageSegmenter, FaceLandmarker } from './t/vision.js';
const MASK_WIDTH = 320;
const canvas = (w, h, o) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', o)]; };
const [pic, pctx] = canvas(2, 2, { willReadFrequently: true }), [small, sctx] = canvas(2, 2), [tiny, tctx] = canvas(64, 48, { willReadFrequently: true });
const light = { lo: 0, hi: 255, gamma: 1, lut: new Uint8ClampedArray(256), first: true };
let files, segmenter, facer, gpu = false, clock = 0, bad = 0, queue = Promise.resolve();
const tick = () => (clock = Math.max(clock + 1, Math.round(performance.now()))); // the trackers need times that only go up
const fit = (c, w, h) => { if (c.width !== w) c.width = w; if (c.height !== h) c.height = h; };

// Dark rooms: lift this hidden copy. The picture on screen stays dark.
function brighten() {
  tctx.drawImage(pic, 0, 0, 64, 48);
  const d = tctx.getImageData(0, 0, 64, 48).data, h = new Uint32Array(256), n = 64 * 48; let sum = 0;
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; h[y]++; sum += y; }
  const at = q => { let a = 0; for (let i = 0; i < 256; i++) if ((a += h[i]) >= n * q) return i; return 255; };
  const dark = sum / n < 105, lo = dark ? Math.min(at(.02), 40) : 0, hi = dark ? Math.max(at(.985), lo + 60) : 255;
  const mean = Math.min(.95, Math.max(.03, (sum / n - lo) / (hi - lo))), gamma = dark ? Math.min(1, Math.max(.45, Math.log(.43) / Math.log(mean))) : 1;
  const k = light.first ? 1 : .1; light.first = false; light.lo += k * (lo - light.lo); light.hi += k * (hi - light.hi); light.gamma += k * (gamma - light.gamma);
  if (light.gamma > .97 && light.hi > 245) return;
  for (let i = 0; i < 256; i++) light.lut[i] = 255 * Math.min(1, Math.max(0, (i - light.lo) / (light.hi - light.lo))) ** light.gamma;
  const im = pctx.getImageData(0, 0, pic.width, pic.height), p = im.data, L = light.lut;
  for (let i = 0; i < p.length; i += 4) { p[i] = L[p[i]]; p[i + 1] = L[p[i + 1]]; p[i + 2] = L[p[i + 2]]; }
  pctx.putImageData(im, 0, 0);
}

function cut() {
  const r = segmenter.segmentForVideo(small, tick());
  try {
    const m = r.confidenceMasks[0], f = m.getAsFloat32Array(), w = m.width, h = m.height, mask = new Uint8Array(w * h);
    if (!f.length || f.length < w * h) throw new Error('empty cut-out');
    for (let i = 0; i < mask.length; i++) { const v = f[i]; if (!(v >= -.01 && v <= 1.01)) throw new Error('broken cut-out'); mask[i] = v * 255 + .5; }
    return { mask, w, h };
  } finally { r.close(); }
}

// The loader script hands itself over once and is then remembered by the browser, so each tracker loads it under a new address.
let loads = 0;
const fresh = () => ({ ...files, wasmLoaderPath: files.wasmLoaderPath + '?' + ++loads });

async function build(delegate) {
  segmenter?.close(); facer?.close(); segmenter = facer = null;
  segmenter = await ImageSegmenter.createFromOptions(fresh(), { baseOptions: { modelAssetPath: new URL('t/selfie.tflite', import.meta.url).href, delegate }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
  facer = await FaceLandmarker.createFromOptions(fresh(), { baseOptions: { modelAssetPath: new URL('t/face.task', import.meta.url).href, delegate }, runningMode: 'VIDEO', numFaces: 1, minFaceDetectionConfidence: .5, minFacePresenceConfidence: .5, minTrackingConfidence: .5 });
  // Warm up, so the first real frame is not slow, and make sure this delegate really works here.
  fit(pic, 640, 360); fit(small, MASK_WIDTH, 180);
  for (const [c, g] of [[pic, pctx], [small, sctx]]) { g.fillStyle = '#665'; g.fillRect(0, 0, c.width, c.height); }
  cut(); facer.detectForVideo(pic, tick()); gpu = delegate === 'GPU';
}

async function start(m) {
  files = await FilesetResolver.forVisionTasks(new URL('t', import.meta.url).href, true);
  if (!m.cpu) try { return await build('GPU'); } catch (e) { console.warn('GPU tracking is not available here:', e?.message || e); }
  await build('CPU');
}

async function look({ id, bmp, face }) {
  const t0 = performance.now();
  try {
    try {
      fit(pic, bmp.width, bmp.height); fit(small, MASK_WIDTH, Math.max(1, Math.round(MASK_WIDTH * bmp.height / bmp.width)));
      pctx.drawImage(bmp, 0, 0);
    } finally { bmp.close(); }
    brighten(); sctx.drawImage(pic, 0, 0, small.width, small.height);
    const r = cut(), found = face ? facer.detectForVideo(pic, tick()).faceLandmarks?.[0] : null;
    bad = 0;
    postMessage({ id, ...r, face: found ? found.map(({ x, y, z }) => ({ x, y, z })) : null, ms: performance.now() - t0 }, [r.mask.buffer]);
  } catch (e) {
    postMessage({ id, error: String(e?.message || e) });
    if (++bad === 3 && gpu) await build('CPU').catch(() => {}); // the graphics chip gave up: carry on without it
  }
}

onmessage = ({ data }) => {
  queue = queue.then(() => data.init
    ? start(data).then(() => postMessage({ ready: true, gpu }), e => postMessage({ error: String(e?.message || e) }))
    : look(data));
};
