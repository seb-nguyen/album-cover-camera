// Finds hands, and nothing else, on its own thread, so drawing covers can never slow it down.
import { FilesetResolver, HandLandmarker } from './t/vision.js';
let clock = 0, cv, g, view, light = null;

async function create(files, delegate) {
  self.ModuleFactory ||= (await import(files.wasmLoaderPath)).default; // the library uses this up on every start
  const h = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: new URL('t/hand.task', import.meta.url).href, delegate }, runningMode: 'VIDEO', numHands: 2,
    minHandDetectionConfidence: .4, minHandPresenceConfidence: .4, minTrackingConfidence: .4 });
  const blank = new OffscreenCanvas(64, 64); blank.getContext('2d').fillRect(0, 0, 64, 64); h.detectForVideo(blank, ++clock); return h; // a dry run, so a broken one fails here
}
let files, hand, kind, seen = 0, frames = 0, broken = 0, times = [], settled = false;
async function init() {
  files = await FilesetResolver.forVisionTasks(new URL('t', import.meta.url).href, true); let why;
  const only = new URL(self.location).searchParams.get('only'); // ?only=CPU or GPU, for testing
  for (const d of only ? [only] : ['GPU', 'CPU']) try { hand = await create(files, d); kind = d; break; } catch (e) { why = e; }
  if (!hand) throw why;
  settled = only || kind === 'CPU'; postMessage({ ready: true }); postMessage({ picked: kind });
}

// Dark rooms: lift the copy the tracker looks at. It never leaves this worker, so nothing on screen gets brighter.
// Done by layering the picture over itself, which the graphics chip does; reading pixels back would be slow.
const tiny = new OffscreenCanvas(48, 36), tg = tiny.getContext('2d', { willReadFrequently: true });
let shots = 0;
// Reading pixels back makes the graphics chip stop and wait, and room light changes slowly, so look only now and then.
function meter(bmp) {
  tg.drawImage(bmp, 0, 0, 48, 36); const p = tg.getImageData(0, 0, 48, 36).data, ys = new Uint8Array(48 * 36); let sum = 0;
  for (let i = 0; i < ys.length; i++) sum += ys[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 150 + p[i * 4 + 2] * 29) >> 8;
  ys.sort(); const mean = sum / ys.length, dark = mean < 105, gain = dark ? Math.min(4, 255 / Math.max(ys[Math.floor(ys.length * .985)], 60)) : 1;
  const up = Math.min(.95, mean * gain / 255), lift = dark ? Math.min(1, Math.max(0, (.43 - up) / Math.max(.01, up * (1 - up)))) : 0;
  light ||= { gain, lift }; light.gain += .5 * (gain - light.gain); light.lift += .5 * (lift - light.lift);
}
function prepare(bmp) {
  if (!light || shots++ % 8 === 0) meter(bmp);
  if (light.gain < 1.08 && light.lift < .05) return bmp;
  if (!cv || cv.width !== bmp.width || cv.height !== bmp.height) { cv = new OffscreenCanvas(bmp.width, bmp.height); g = cv.getContext('2d'); }
  g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(bmp, 0, 0);
  g.globalCompositeOperation = 'lighter'; for (let more = light.gain - 1; more > .02; more--) { g.globalAlpha = Math.min(1, more); g.drawImage(bmp, 0, 0); }
  if (light.lift > .02) { g.globalCompositeOperation = 'screen'; g.globalAlpha = light.lift; g.drawImage(cv, 0, 0); }
  return cv;
}
const look = h => { const t = performance.now(); clock = Math.max(clock + 1, Math.round(t)); const r = h.detectForVideo(view, clock); return { hands: r.landmarks, scores: (r.handedness || []).map(h => h[0]?.score ?? 1), ms: performance.now() - t }; };
// The graphics chip is nearly always faster. Leave it only if here it breaks, sees nothing, or is slower than the processor.
const whole = l => l.every(p => Number.isFinite(p.x + p.y + p.z)) && Math.hypot(l[0].x - l[9].x, l[0].y - l[9].y) > .015;
async function check(r) {
  frames++; if (r.hands.length) { seen++; times.push(r.ms); }
  const blind = !seen && (frames === 90 || frames === 240), slow = times.length === 30 && times.slice(10).sort((a, b) => a - b)[10] > 70;
  if (seen > 40 && !broken && !slow) { settled = true; return; }
  if (broken < 5 && !blind && !slow) return;
  let other; try { other = await create(files, 'CPU'); } catch { settled = true; return; }
  let best = { hands: [], ms: 1e9 }; for (let i = 0; i < 5; i++) { const o = look(other); if (o.ms < best.ms || !best.hands.length) best = o; }
  if (broken >= 5 || (blind && best.hands.length) || (slow && best.ms < 50)) { hand.close(); hand = other; kind = 'CPU'; settled = true; postMessage({ picked: kind }); }
  else { other.close(); if (slow) settled = true; }
}
let line = Promise.resolve();
onmessage = e => { line = line.then(() => work(e)); };
async function work({ data }) {
  if (data.init) { try { await init(); } catch (e) { postMessage({ error: String(e?.message || e) }); } return; }
  const { id, bmp } = data;
  try {
    view = prepare(bmp);
    const r = look(hand); r.hands = r.hands.filter(whole).length === r.hands.length ? r.hands : (broken++, r.hands.filter(whole)); postMessage({ id, ...r }); if (!settled) await check(r);
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); } finally { bmp.close(); }
}
