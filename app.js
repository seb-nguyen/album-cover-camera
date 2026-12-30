// Camera, hand tracking, pinch-to-stamp, touch controls and recording.
'use strict';
const $ = id => document.getElementById(id);
const MIN_BOX = .05, MAX_PANELS = 6, HOLD = 300, FORGET = 1500, LEFT = 120, BLINK = 700, SETTLE = 250, WAIT = 250, STALE = 300, GRACE = 600, COOLDOWN = 320, RELEASE = 150;
const covers = [ // in the order they stamp
  { kind: 'newjeans', name: 'New Jeans', css: '#263488' }, { kind: 'saturation', name: 'Saturation II', css: '#f4f4f1;color:#0b4fa8' },
  { kind: 'casestudy', name: 'Case Study 01', css: 'linear-gradient(#5d87a8,#e6d8dc);color:#0a0a0c' }, { kind: 'never', name: 'Never Enough', css: 'linear-gradient(#1622bc 20%,#060019 60%)' },
  { kind: 'gemini', name: 'Gemini Rights', css: '#0262ba' }, { kind: 'silk', name: 'Silk Sonic', css: '#c48c59;color:#593630' },
  { kind: 'nightin', name: 'Night In', css: '#3b1838;color:#ffd9a0' }];
// Which covers are in the pool, and their order, as this person last left them.
const POOL = 'album-pool', standard = covers.map(c => c.kind);
try {
  const kept = JSON.parse(localStorage.getItem(POOL)) || [], at = c => { const i = kept.findIndex(k => k.kind === c.kind); return i < 0 ? 99 : i; };
  covers.sort((a, b) => at(a) - at(b)); covers.forEach(c => { c.off = !!kept.find(k => k.kind === c.kind)?.off; });
  if (covers.every(c => c.off)) covers.forEach(c => { c.off = false; });
} catch {}
const video = document.createElement('video'); video.muted = true; video.playsInline = true;
const snap = document.createElement('canvas'), sctx = snap.getContext('2d');
const small = document.createElement('canvas'), smctx = small.getContext('2d'); // what the cut-out and face trackers see
const eye = document.createElement('canvas'), ectx = eye.getContext('2d'); // what the hand tracker sees. Both stay on the graphics chip: only the older trackers read them back
const tiny = document.createElement('canvas'), tctx = tiny.getContext('2d', { willReadFrequently: true }); tiny.width = 64; tiny.height = 48;
let gfx, models, stream, mirrored = true, facing = 'user', running = false, oneHand = true;
let paused = false, panels = [], next = Math.max(0, covers.findIndex(c => !c.off)), box = null, lastStamp = -1e9, recorder = null, clipBlob = null, tipTimer;
let tune = null, tuning = null; // this person's own pinch levels, and the samples while measuring them
try { tune = JSON.parse(localStorage.getItem('pinch-levels-4')); } catch {}
const tracks = { left: {}, right: {} };
const stats = { ms: 0, frames: 0, hands: 0, drawn: 0, hz: 0, fps: 0 };
const light = { lo: 0, hi: 255, gamma: 1, lut: new Uint8ClampedArray(256) };

const say = t => { $('msg').textContent = t; };
function tip(t, ms = 3000) { $('tip').textContent = t; $('tip').hidden = false; clearTimeout(tipTimer); tipTimer = setTimeout(() => { $('tip').hidden = true; }, ms); }
const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not load ' + src)); i.src = src; });
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.append(s); });

// Current trackers: hands on one thread, cut-out and face on another. Nothing waits for anything else.
function helper(file, label) {
  say(`Loading ${label}…`);
  return new Promise((ok, no) => {
    const w = new Worker(file, { type: 'module' }), jobs = new Map(); let id = 0;
    const fail = e => { w.terminate(); no(new Error(e)); }, late = setTimeout(() => fail('too slow to load'), 90000);
    w.onerror = e => fail(e.message || 'worker failed');
    w.onmessage = ({ data }) => {
      if (data.ready) { clearTimeout(late); w.onerror = e => { for (const j of jobs.values()) j.no(new Error(e.message)); jobs.clear(); }; ok(async (canvas, extra) => { const bmp = await createImageBitmap(canvas); return new Promise((ok, no) => { jobs.set(++id, { ok, no }); w.postMessage({ id, bmp, ...extra }, [bmp]); }); }); return; }
      if (data.picked) { stats.picked = data; return; }
      const j = jobs.get(data.id); if (!j) { if (data.error) { clearTimeout(late); fail(data.error); } return; }
      jobs.delete(data.id); data.error ? j.no(new Error(data.error)) : j.ok(data);
    };
    w.postMessage({ init: true });
  });
}
let loading; // starts as soon as the page opens, so it is ready sooner after the tap
const loadModels = () => loading ||= load().catch(e => { loading = null; throw e; });
async function load() {
  try {
    const hands = await helper('hands-worker.js?15' + location.search.replace('?', '&'), 'hand tracking (1 of 2)'), look = await helper('look-worker.js?15', 'the background cut-out (2 of 2)');
    say('Ready. Your camera picture stays on this device.'); return models = { hands: c => hands(c), look: (c, face) => look(c, { face }) };
  } catch (e) { console.warn('Using the older trackers:', e); stats.old = String(e?.message || e); return models = await loadOld(); }
}
// Older browsers: the previous trackers, one at a time on the main thread.
async function loadOld() {
  const m = {}, results = {};
  const add = async (key, file, cls, options, label) => {
    say(`Loading ${label}…`);
    await loadScript(`v/${key}/${file}`);
    const s = new window[cls]({ locateFile: f => new URL(`v/${key}/${f}`, document.baseURI).href });
    s.setOptions(options); s.onResults(r => { results[key] = r; });
    await s.initialize();
    m[key] = async image => { results[key] = null; await s.send({ image }); return results[key]; };
  };
  await add('h', 'hands.js', 'Hands', { maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: .5, minTrackingConfidence: .5 }, 'hand tracking (1 of 3)');
  await add('s', 'selfie_segmentation.js', 'SelfieSegmentation', { modelSelection: 1 }, 'the background cut-out (2 of 3)');
  await add('f', 'face_mesh.js', 'FaceMesh', { maxNumFaces: 1, refineLandmarks: false, minDetectionConfidence: .5, minTrackingConfidence: .5 }, 'face tracking (3 of 3)');
  let line = Promise.resolve(); const turn = f => (line = line.then(f, f));
  return {
    hands: c => turn(async () => { brighten(c); const r = await m.h(c); return { hands: r?.multiHandLandmarks || [], scores: (r?.multiHandedness || []).map(h => h.score) }; }),
    look: (c, face) => turn(async () => { brighten(c); const s = await m.s(c); return { image: s?.segmentationMask, face: face ? (await m.f(c))?.multiFaceLandmarks?.[0] || null : null }; }),
  };
}

// Pinch state of one hand. Only a real touch counts: near is not enough. The fingers must also have been
// clearly apart since the last pinch, so a curled hand hovering near the limit cannot set it off.
function readPinch(t, ratio, now, isNew) {
  t.last = t.now ?? now; t.now = now; t.gap = isNew || !t.gap ? now - t.last : t.gap + .2 * (Math.min(200, now - t.last) - t.gap); // usual time between looks
  const shut = tune?.shut ?? .28, open = tune?.open ?? .37; // measured: a touch reads .08 to .22, nearly touching .32 and up, open .47 and up
  if (isNew) { t.pinched = ratio < open; t.fresh = false; t.calm = t.low = ratio; t.dip = 9; t.opening = t.closing = 0; return; }
  if (t.pinched) {
    t.calm += (1 - Math.exp((t.last - now) / 77)) * (ratio - t.calm); // by time, so a slow picture reacts as fast
    t.low = Math.min(t.low, t.calm);
    // Let go means clearly wider than this pinch was, so nobody has to spread their fingers between pinches.
    if (t.calm <= Math.min(open, Math.max(shut + .02, t.low + .18))) t.opening = 0;
    else if (!t.opening) t.opening = now;
    else if (now - t.opening >= RELEASE) { t.pinched = false; t.opening = 0; }
    // Fingers thrown wide open are let go at once: two looks agree, no need to wait for the smoothing.
    t.wide = ratio > open + .06 ? (t.wide || 0) + 1 : 0; if (t.wide >= 2) { t.pinched = false; t.opening = t.wide = 0; }
  } else {
    if (ratio < t.dip) t.dip = ratio; else if (ratio > t.dip + .12) { if (t.dip < shut + .08) note('near', t.dip); t.dip = 9; }
    // One stray look is not a pinch. After a clear touch the next look only has to be near it, so a quick
    // pinch that is already letting go still counts; after a borderline one it has to be a touch as well.
    // On a slow device a whole pinch can fit between two looks, so there a clear touch counts at once.
    if (!t.closing && !(ratio < shut * .8 && t.gap > 65)) t.closing = ratio < shut * .8 ? 2 : ratio < shut ? 1 : 0;
    else if (t.closing && ratio >= (t.closing === 2 ? open + .06 : shut)) t.closing = 0;
    else { t.pinched = true; t.closing = 0; t.fresh = true; t.closed = now; t.calm = t.low = ratio; t.dip = 9; t.why = ''; }
  }
}
// A new pinch waits a moment, so the other hand may blink out or close a little later.
const pinching = (t, now) => t.fresh && (t.pinched || now - t.closed < (oneHand ? WAIT : GRACE));

// Pinch score from many joints at once, fitted on tilted hands. Under .28 touching, .32 and up apart.
const pinchScore=(()=>{function feat(l,W,H){
  const d=(a,b,k)=>Math.hypot((l[a].x-l[b].x)*W,(l[a].y-l[b].y)*H,(l[a].z-l[b].z)*W*k);
  const palm=k=>Math.max(d(0,9,k),1.3*d(5,17,k),1),A=palm(.5),B=palm(1),F=Math.max(d(5,6,1)+d(6,7,1)+d(7,8,1),1),z=(a,b)=>Math.abs(l[a].z-l[b].z)*W/A;
  const bend=(a,b,c)=>d(a,c,1)/Math.max(d(a,b,1)+d(b,c,1),1);
  return[d(4,8,.5)/A,d(3,7,.5)/A,d(4,8,0)/A,d(3,7,0)/A,d(4,8,1)/B,d(3,7,1)/B,d(4,7,.5)/A,d(3,8,.5)/A,d(2,6,.5)/A,d(4,8,1)/F,z(4,8),z(3,7),d(0,9,0)/A,d(5,17,0)/A,bend(5,6,7),bend(6,7,8),bend(2,3,4),d(8,5,.5)/A];
}
const mu=[0.401,0.522,0.377,0.494,0.421,0.547,0.379,0.568,0.657,0.545,0.187,0.248,0.857,0.664,0.924,0.933,0.941,0.602],sd=[0.255,0.164,0.259,0.178,0.248,0.15,0.183,0.23,0.123,0.297,0.178,0.187,0.183,0.127,0.079,0.064,0.059,0.195],A=[[0.28,-0.081,-0.046,0.16,0.209,-0.186,-0.09,-0.001,-0.118,0.225,0.072,-0.137,0.183,0.097,0.109,0.078,0.037,-0.079,0.462],
[0.271,-0.064,0.237,0.242,0.602,0.248,-0.122,-0.287,-0.096,0.024,-0.166,0.067,-0.121,0.145,-0.057,-0.104,0.035,0.128,0.506],
[-0.118,0.127,0.352,-0.131,0.228,-0.08,-0.401,0.013,-0.186,0.074,0.1,-0.028,0.068,0.134,0.056,-0.026,0.1,0.392,0.117],
[-0.018,0.066,0.133,0.214,0.104,0.383,-0.234,0.021,0.056,-0.184,0.2,0.399,-0.34,0.114,-0.111,-0.126,-0.021,0.222,-0.429],
[-0.257,0.06,-0.344,-0.187,0.191,-0.04,-0.144,0.185,-0.232,0.083,-0.153,0.172,0.104,0.143,0.236,-0.039,0.09,-0.1,0.393],
[-0.206,0.102,0.049,-0.171,-0.204,-0.273,0.33,0.168,-0.264,-0.052,0.096,0.207,0.005,-0.567,-0.254,-0.205,0.149,0.164,-0.103],
[0.075,0.158,-0.162,-0.117,0.024,0.256,0.037,0.258,-0.125,0.396,0.021,0.159,-0.051,-0.32,-0.049,-0.024,0.014,-0.184,0.317],
[0.006,-0.261,0.192,0.013,0.32,-0.091,-0.243,-0.618,-0.433,0.002,0.217,0.003,0.023,0.037,0.217,-0.134,0.11,-0.043,0.087],
[-0.062,0.232,-0.094,-0.217,-0.631,-0.224,0.12,0.12,0.088,-0.017,-0.461,-0.154,-0.041,0.011,-0.173,-0.045,-0.068,0.184,-0.279],
[-0.068,0.032,0.018,0.108,-0.123,0.022,-0.03,-0.154,-0.247,-0.164,-0.045,-0.18,0.114,0.078,0.235,-0.238,-0.149,0.382,0.193],
[-0.314,-0.16,-0.095,0.107,0.208,-0.082,0.209,0.236,0.069,-0.086,0.026,0.322,0.113,0.057,-0.013,-0.064,0.202,0.088,-0.179],
[-0.098,0.036,-0.06,0.096,-0.498,-0.262,-0.12,0.236,0.003,-0.142,-0.158,0.221,0.011,0.174,0.215,-0.034,-0.107,-0.154,0.15],
[0.161,0.226,-0.091,-0.121,0.243,-0.065,-0.161,-0.079,0.126,-0.345,0.213,0.052,-0.198,0.101,-0.055,0.011,-0.057,-0.08,0.362],
[-0.239,0.199,-0.231,-0.165,-0.173,0.007,-0.096,0.113,-0.103,0.415,0.221,-0.104,0.146,-0.19,0.026,-0.108,0.171,-0.088,0.062]],B=[0.101,0.119,-0.053,-0.058,0.071,0.034,0.079,-0.044,-0.066,0.03,0.036,-0.098,0.075,-0.052,0.264];
return (l,W,H)=>{const x=feat(l,W,H).map((v,i)=>Math.max(-4,Math.min(4,(v-mu[i])/sd[i])));let o=B[14];A.forEach((w,k)=>{let s=w[18];x.forEach((v,j)=>s+=w[j]*v);o+=B[k]*Math.tanh(s)});return Math.max(0,o*.875)}})();

function readHands(list, now, sure) {
  const W = snap.width, H = snap.height, D = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H, (a.z - b.z) * W * .5);
  // A hand sliding out of the picture is guesswork for the tracker, and so is one it can barely tell left from right.
  const inside = (p, m) => p.x > m && p.x < 1 - m && p.y > m && p.y < 1 - m;
  // A hand turned sideways to pinch is hard to tell left from right too, so one already being followed is let through.
  const known = l => ['left', 'right'].some(s => { const t = tracks[s]; return t.seen !== undefined && now - t.seen < 300 && Math.hypot((l[4].x + l[8].x) / 2 - t.x, (l[4].y + l[8].y) / 2 - t.y) < .12; });
  let found = (list || []).filter((l, i) => inside(l[4], .015) && inside(l[8], .015) && inside(l[5], -.06) && l.filter(p => inside(p, 0)).length >= (known(l) ? 10 : 16) && (!(sure?.[i] < .7) || known(l))).map(l => {
    // Two palm measures, so a tilted hand does not look smaller than it is.
    const palm = Math.max(D(l[0], l[9]), 1.3 * D(l[5], l[17]), 1);
    return { x: (l[4].x + l[8].x) / 2, y: (l[4].y + l[8].y) / 2, ratio: pinchScore(l, W, H), palm, edge: ![4, 8, 5].every(i => inside(l[i], .1)) };
  }).sort((a, b) => a.x - b.x);
  const gap = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);
  // The same hand can be reported twice, and now and then a third one appears.
  found = found.filter((f, i) => !found.slice(0, i).some(o => gap(o, f) < .3 * o.palm));
  if (found.length > 2) found = [found[0], found[found.length - 1]];
  // Your two hands are about the same size. A tiny or giant second one is not a hand.
  if (found.length === 2) { const [a, b] = found; if (Math.max(a.palm, b.palm) > 2.6 * Math.min(a.palm, b.palm)) found = [a.palm > b.palm ? a : b]; }
  // Lost near the edge means the hand left, so it is dropped at once. Lost mid-picture is only the tracker blinking.
  const within = (t, ms) => t.seen !== undefined && now - t.seen <= (t.edge ? LEFT : ms);
  let sides = ['left', 'right'];
  if (found.length === 1) {
    const near = sides.filter(s => within(tracks[s], FORGET)).sort((a, b) => gap(found[0], tracks[a]) - gap(found[0], tracks[b]))[0];
    sides = [near && gap(found[0], tracks[near]) < 2 * found[0].palm ? near : found[0].x < .5 ? 'left' : 'right'];
  }
  found.forEach((f, i) => {
    const t = tracks[sides[i]];
    // A hand lost mid-pinch keeps its state for a while, so the pinch still counts when it returns.
    tuning?.push(f.ratio);
    // Back in the same place within a moment was a blink, even at the edge: carry on where it left off.
    const blink = t.seen !== undefined && now - t.seen <= BLINK && gap(f, t) < 1.2 * f.palm;
    readPinch(t, f.ratio, now, !blink && !within(t, FORGET));
    if (!blink && !within(t, HOLD)) { t.x = f.x; t.y = f.y; t.since = now; }
    else { const a = Math.min(1, .3 + 4 * gap(f, t) / f.palm); t.x += a * (f.x - t.x); t.y += a * (f.y - t.y); }
    t.seen = now; t.edge = f.edge;
  });
  return ['left', 'right'].map(s => tracks[s]).filter(t => within(t, HOLD));
}

let lastHand = null; // the one that stamped last
function update(hands, now) {
  box = null;
  const both = [tracks.left, tracks.right], drop = () => both.forEach(t => { t.fresh = false; });
  if (tuning || paused) drop();
  // A pinch that could not be used is dropped, and the person is told why.
  for (const t of both) if (t.fresh && (now - t.closed > STALE || !(t.pinched || now - t.closed < (oneHand ? WAIT : GRACE)))) { t.fresh = false; note('blocked', t.why); }
  const wait = why => both.forEach(t => { if (t.fresh) t.why = why; });
  if (hands.length < 2) return wait('I can only see one hand');
  const c = v => Math.min(1, Math.max(0, v)), [a, b] = hands;
  const x0 = c(Math.min(a.x, b.x)), x1 = c(Math.max(a.x, b.x)), y0 = c(Math.min(a.y, b.y)), y1 = c(Math.max(a.y, b.y));
  if (x1 - x0 > MIN_BOX && y1 - y0 > MIN_BOX) box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (tuning || paused) return;
  // Straight after a stamp, the other hand closing or a shaky hold is part of the same pinch.
  // After that each hand counts for itself: it has to let go and close again, whatever the other one does.
  // The hand that stamped may go again as soon as it has let go.
  if (now - lastStamp <= COOLDOWN) { both.forEach(t => { if (t !== lastHand || !oneHand) t.fresh = false; }); if (!lastHand?.fresh) return; }
  if (!box) return wait('The box is too small. Move your hands further apart');
  if (now - a.since < SETTLE || now - b.since < SETTLE) return wait('A hand had only just come into view');
  const p = pinching(a, now), q = pinching(b, now);
  if (oneHand ? p || q : p && q) { lastHand = p ? a : b; stamp(now); } else if (p || q) wait('Pinch is set to both hands');
}
function stamp(now = performance.now()) {
  if (!box) { tip('Hold up both hands first, so the green box shows.'); return; }
  panels.push({ cover: covers[next], rect: { ...box } });
  if (panels.length > MAX_PANELS) gfx.free(panels.shift());
  next = inPool(next + 1); drawCovers();
  lastStamp = now; tracks.left.fresh = tracks.right.fresh = false; note('stamp');
}

// What happened to each pinch: shown at once when one did not count, and kept as numbers for the report.
const diary = []; let toldAt = -1e9;
function note(what, more) {
  const now = performance.now(); diary.push(`${(now / 1000).toFixed(1)}s ${what}${more ? ' ' + (more.toFixed ? more.toFixed(2) : more) : ''} (${Math.round(stats.hz)}/s)`); if (diary.length > 60) diary.shift();
  if (what === 'stamp' || now - toldAt < 1500) return;
  toldAt = now; tip(what === 'near' ? 'Almost. Touch your fingertips together.' : more + '.', 1600);
}
async function report() {
  const n = w => diary.filter(d => d.includes('s ' + w)).length;
  const text = [`Pinch report v15: ${n('stamp')} stamped, ${n('near')} almost, ${n('blocked')} blocked`, `Hands ${Math.round(stats.hz)}/s, picture ${Math.round(stats.fps)}/s, ${stats.old ? 'old tracker: ' + stats.old : stats.picked?.picked}`, `Limits ${tune ? 'tuned ' + tune.shut.toFixed(2) + '/' + tune.open.toFixed(2) : 'standard'}, ${oneHand ? 'one hand' : 'both hands'}, ${snap.width}x${snap.height}`, ...diary.slice(-25)].join('\n');
  $('reporttext').textContent = text; $('report').hidden = false; paused = true;
}

function resize() {
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, 1280 / Math.max(vw, vh)), w = Math.round(vw * k / 2) * 2, h = Math.round(vh * k / 2) * 2;
  if (snap.width === w && snap.height === h) return;
  if (recorder) stopRecording();
  snap.width = w; snap.height = h; $('view').width = w; $('view').height = h;
  const s = Math.min(1, 640 / Math.max(w, h)); small.width = Math.round(w * s); small.height = Math.round(h * s); eye.width = small.width; eye.height = small.height;
}

// Dark rooms: lift the hidden copy the trackers look at. The picture on screen and in recordings stays dark.
function brighten(canvas) {
  const ctx = canvas === eye ? ectx : smctx; tctx.drawImage(canvas, 0, 0, 64, 48);
  const d = tctx.getImageData(0, 0, 64, 48).data, h = new Uint32Array(256), n = 64 * 48; let sum = 0;
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; h[y]++; sum += y; }
  const at = q => { let a = 0; for (let i = 0; i < 256; i++) if ((a += h[i]) >= n * q) return i; return 255; };
  const dark = sum / n < 105, lo = dark ? Math.min(at(.02), 40) : 0, hi = dark ? Math.max(at(.985), lo + 60) : 255;
  const mean = Math.min(.95, Math.max(.03, (sum / n - lo) / (hi - lo))), gamma = dark ? Math.min(1, Math.max(.45, Math.log(.43) / Math.log(mean))) : 1;
  const k = stats.frames ? .1 : 1; light.lo += k * (lo - light.lo); light.hi += k * (hi - light.hi); light.gamma += k * (gamma - light.gamma);
  if (light.gamma > .97 && light.hi > 245) return;
  for (let i = 0; i < 256; i++) light.lut[i] = 255 * Math.min(1, Math.max(0, (i - light.lo) / (light.hi - light.lo))) ** light.gamma;
  const im = ctx.getImageData(0, 0, canvas.width, canvas.height), p = im.data, L = light.lut;
  for (let i = 0; i < p.length; i += 4) { p[i] = L[p[i]]; p[i + 1] = L[p[i + 1]]; p[i + 2] = L[p[i + 2]]; }
  ctx.putImageData(im, 0, 0);
}

// Measure this hand, in this light, open and pinched, and set the limits between the two.
async function tunePinch() {
  if (tuning) return;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const take = async text => { tip(text, 5000); await wait(2000); tuning.length = 0; await wait(2200); const v = tuning.slice().sort((a, b) => a - b); return v.length < 6 ? null : v; };
  tuning = [];
  try {
    const o = await take('Hold up one hand, fingers open like you are framing.'); if (!o) return tip('I could not see your hand. Move it closer, palm facing the camera, and try again.', 5000);
    const p = await take('Now touch thumb and index finger together and keep holding.'); if (!p) return tip('I lost your hand while pinching. Turn your palm to the camera and try again.', 5000);
    // Compare the least open reading with the least shut one, ignoring stray frames.
    const lo = p[Math.floor(p.length * .8)], hi = o[Math.floor(o.length * .2)];
    if (hi - lo < .12) return tip('Open and pinched looked too alike. Open your fingers wider and try again.', 5000);
    // Never looser than a near touch, however wide this hand opens.
    const shut = Math.min(.29, Math.max(.24, lo + (hi - lo) * .15)); tune = { shut, open: Math.min(shut + .1, (shut + hi) / 2) };
    try { localStorage.setItem('pinch-levels-4', JSON.stringify(tune)); } catch {}
    tip(`Done. Touching ${lo.toFixed(2)}, open ${hi.toFixed(2)}, limit ${shut.toFixed(2)}, ${Math.round(stats.hz)} looks a second.`, 12000);
  } finally { tuning = null; }
}

const capture = (ctx, c) => { ctx.setTransform(mirrored ? -1 : 1, 0, 0, 1, mirrored ? c.width : 0, 0); ctx.drawImage(video, 0, 0, c.width, c.height); ctx.setTransform(1, 0, 0, 1, 0, 0); };
// Wakes both loops the moment the camera delivers a frame, so none is looked at twice or waited for longer than needed.
let shot = 0, lastTime = -1, waiting = [];
const arrived = () => { shot++; const w = waiting; waiting = []; w.forEach(f => f()); };
function watch() { if (video.requestVideoFrameCallback) { const f = () => { arrived(); if (running) video.requestVideoFrameCallback(f); }; video.requestVideoFrameCallback(f); } }
async function fresh(seen) {
  while (running) {
    if (video.readyState >= 2 && video.videoWidth) {
      if (video.requestVideoFrameCallback) { if (shot === seen) await new Promise(r => { waiting.push(r); setTimeout(r, 100); }); return shot; }
      if (video.currentTime !== lastTime) { lastTime = video.currentTime; return ++shot; }
    }
    await new Promise(r => setTimeout(r, 4));
  }
  return seen;
}
// Hands: every camera frame the tracker can take, whatever the picture is doing.
async function handStep() {
  resize(); capture(ectx, eye); const t = performance.now(), r = await models.hands(eye); stats.look = r.ms;
  update(readHands(r.hands, t, r.scores), t); showDots(); stats.hands++;
}
// Picture: freeze a frame, cut you out of it, then draw that same frame, so outlines never lag.
async function drawStep() {
  const t0 = performance.now(); resize(); capture(sctx, snap); tctx.drawImage(snap, 0, 0, 64, 48); const px = tctx.getImageData(0, 0, 64, 48).data;
  const used = panels.map(p => p.cover); if (box) used.push(covers[next]);
  let face = null;
  if (used.length) {
    // Slow device: look for the face on every other frame only.
    const want = used.some(c => ['gemini', 'saturation', 'nightin'].includes(c.kind)), now = want && (stats.ms < 50 || (stats.odd = !stats.odd));
    smctx.drawImage(snap, 0, 0, small.width, small.height); const r = await models.look(small, now);
    if (r.mask) gfx.uploadMask(r.mask, r.w, r.h); else if (r.image) gfx.upload(gfx.mask, r.image);
    if (now) { face = r.face; gfx.drawShape(face); }
  }
  gfx.measure(px, 64, 48, face); gfx.upload(gfx.cam, snap); gfx.draw(panels, box, t0 / 1000);
  stats.ms += .1 * (performance.now() - t0 - stats.ms); stats.frames++; stats.drawn++;
}
// A dot on each hand turns solid while it counts as pinched. On screen only, never in recordings.
function showDots() {
  const v = $('view').getBoundingClientRect(), k = Math.min(v.width / snap.width, v.height / snap.height), w = snap.width * k, h = snap.height * k;
  for (const s of ['left', 'right']) {
    const t = tracks[s], d = $('dot-' + s), on = t.seen !== undefined && performance.now() - t.seen < (t.edge ? LEFT : HOLD); d.hidden = !on;
    if (on) { d.style.transform = `translate(${v.left + (v.width - w) / 2 + t.x * w}px,${v.top + (v.height - h) / 2 + t.y * h}px)`; d.className = t.pinched ? 'dot on' : 'dot'; }
  }
}
async function loop(step) {
  let bad = 0, seen = -1;
  while (running) {
    seen = await fresh(seen); if (!running) return;
    // Hands come first: on a slow device the picture leaves the graphics chip some room.
    if (step === drawStep && stats.look > 40) await new Promise(r => setTimeout(r, Math.min(20, stats.look - 30)));
    try { await step(); bad = 0; } catch (e) {
      if (++bad < 10) { await new Promise(r => setTimeout(r, 30)); continue; }
      running = false; $('stage').hidden = true; $('start').hidden = false; say('Tracking stopped: ' + (e?.message || e) + ' Reload the page to try again.'); return; }
  }
}
// Live speed in the corner. Never in recordings.
function clockSpeed() {
  let h = stats.hands, d = stats.drawn, t = performance.now();
  const id = setInterval(() => {
    if (!running) return clearInterval(id);
    const now = performance.now(), s = (now - t) / 1000; stats.hz = (stats.hands - h) / s; stats.fps = (stats.drawn - d) / s; h = stats.hands; d = stats.drawn; t = now;
    $('speed').textContent = `Hands ${Math.round(stats.hz)}/s · Picture ${Math.round(stats.fps)}/s${stats.old ? ' · old tracker' : stats.picked ? ' · ' + stats.picked.picked : ''}`;
  }, 1000);
}

async function openCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: +new URLSearchParams(location.search).get('fps') || 30 } } }); // ?fps=60 tries a shorter exposure
  mirrored = facing === 'user'; video.srcObject = stream; await video.play();
}
async function begin(open) {
  $('go').disabled = true;
  try {
    await open();
    gfx ||= new Renderer($('view'), Object.fromEntries(await Promise.all(IMAGES.map(async n => [n, await loadImage(n + '.png')]))));
    await loadModels();
    $('start').hidden = true; $('stage').hidden = false; drawCovers(); running = true; watch(); loop(handStep); loop(drawStep); clockSpeed();
    tip('Hold up both hands, one high and one low, then pinch.', 6000);
  } catch (e) {
    say(e?.name === 'NotAllowedError' ? 'The camera is blocked here. Open this page in Safari rather than the Claude app, and allow the camera. If you just allowed it, tap Start camera again.'
      : e?.name === 'NotFoundError' ? 'No camera was found on this device.' : 'Could not start: ' + (e?.message || e));
  } finally { $('go').disabled = false; }
}
function openClip(url) { return begin(async () => { mirrored = false; $('flip').hidden = true; video.srcObject = null; video.src = url; video.loop = true; await video.play(); }); }

// The first cover in the pool from here on, wrapping round. At least one is always in it.
function inPool(i) { for (let k = 0; k < covers.length; k++) { const j = (i + k) % covers.length; if (!covers[j].off) return j; } return 0; }
const paint = (el, c) => { el.style.cssText = 'background:' + (c.css || '#333'); if (c.thumb) el.style.background = `url(${c.thumb}) center/cover`; };
function keepPool() { try { localStorage.setItem(POOL, JSON.stringify(covers.filter(c => !c.thumb).map(c => ({ kind: c.kind, off: !!c.off })))); } catch {} }
// Change the list, then carry on from the same cover if it is still in the pool.
function changePool(change) { const was = covers[next]; change(); next = inPool(Math.max(0, covers.indexOf(was))); keepPool(); drawCovers(); drawAlbums(); }
function move(c, to) { if (to < 0 || to >= covers.length) return; changePool(() => { covers.splice(covers.indexOf(c), 1); covers.splice(to, 0, c); }); }
function drawAlbums() {
  let n = 0;
  $('list').replaceChildren(...covers.map((c, i) => {
    const li = document.createElement('li'), add = (tag, cls, text, label) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; if (label) e.setAttribute('aria-label', label); li.append(e); return e; };
    li.className = c.off ? 'off' : ''; li.cover = c;
    add('span', 'grip', '\u2261').onpointerdown = e => drag(e, c);
    add('span', 'num', c.off ? '' : ++n); paint(add('span', 'chip', ''), c); add('span', 'name', c.name);
    const up = add('button', 'arrow', '\u2191', `Move ${c.name} up`), down = add('button', 'arrow', '\u2193', `Move ${c.name} down`);
    up.disabled = !i; down.disabled = i === covers.length - 1; up.onclick = () => move(c, i - 1); down.onclick = () => move(c, i + 1);
    const on = add('button', 'switch', c.off ? 'Off' : 'On', `${c.name} in the pool`); on.setAttribute('aria-pressed', !c.off);
    on.onclick = () => { if (!c.off && covers.filter(x => !x.off).length < 2) { $('poolmsg').textContent = 'Keep at least one album on.'; return; } $('poolmsg').textContent = ''; changePool(() => { c.off = !c.off; }); };
    return li;
  }));
}
// Drag a row by its handle. The other rows move around the held one, which never leaves the page:
// Safari can lose track of a finger whose element is taken out.
function drag(e, c) {
  e.preventDefault(); const li = [...$('list').children].find(r => r.cover === c), mid = r => { const b = r.getBoundingClientRect(); return (b.top + b.bottom) / 2; }; li.classList.add('held');
  const go = m => {
    m.preventDefault(); let r;
    while ((r = li.previousElementSibling) && m.clientY <= mid(r) + 1) li.after(r);
    while ((r = li.nextElementSibling) && m.clientY >= mid(r) - 1) li.before(r);
  };
  const end = () => {
    removeEventListener('pointermove', go); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    const order = [...$('list').children].map(r => r.cover); changePool(() => { covers.splice(0, covers.length, ...order); });
  };
  addEventListener('pointermove', go, { passive: false }); addEventListener('pointerup', end); addEventListener('pointercancel', end);
}
function showAlbums(on) { paused = on; $('albums').hidden = !on; $('poolmsg').textContent = ''; if (on) { drawAlbums(); $('close').focus(); } else $('pool').focus(); }

function drawCovers() {
  $('covers').replaceChildren(...covers.map((c, i) => {
    if (c.off) return null;
    const b = document.createElement('button'); b.textContent = c.name; b.setAttribute('aria-pressed', i === next);
    b.style.cssText = 'background:' + (c.css || '#333'); if (c.thumb) { b.style.background = `url(${c.thumb}) center/cover`; b.style.textShadow = '0 0 4px #000,0 0 4px #000'; }
    b.onclick = () => { next = i; drawCovers(); }; return b;
  }).filter(Boolean));
}

function startRecording() {
  const type = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder?.isTypeSupported(t));
  if (!type) { tip('This browser cannot record. Use the iPad screen recording instead.', 5000); return; }
  const parts = [], s = $('view').captureStream(30), r = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: 10e6 });
  r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  r.onerror = () => tip('Recording failed.');
  r.onstop = () => {
    s.getTracks().forEach(t => t.stop()); clearInterval(r.clock);
    if (!parts.length) { tip('Nothing was recorded.'); return; }
    clipBlob = new Blob(parts, { type: type.split(';')[0] }); $('play').src = URL.createObjectURL(clipBlob); $('saved').textContent = ''; $('done').hidden = false; $('play').play().catch(() => {});
  };
  r.start(1000); recorder = r; const t0 = Date.now(); $('rec').classList.add('on'); $('rec').textContent = 'Stop 0s';
  r.clock = setInterval(() => { $('rec').textContent = `Stop ${Math.round((Date.now() - t0) / 1000)}s`; }, 500);
}
function stopRecording() { const r = recorder; recorder = null; $('rec').classList.remove('on'); $('rec').textContent = 'Record'; if (r && r.state !== 'inactive') r.stop(); }
const downloads = window.claude?.use ? window.claude.use('downloads').catch(() => null) : Promise.resolve(null);
async function saveClip() {
  const name = 'album-cover-' + new Date().toISOString().slice(0, 19).replace(/\D/g, '') + (clipBlob.type.includes('mp4') ? '.mp4' : '.webm');
  try {
    if (window.claude?.use) {
      const d = await downloads; if (!d) throw new Error('saving is not available here');
      await d.save({ filename: name, data: clipBlob });
    } else { const a = document.createElement('a'); a.href = $('play').src; a.download = name; a.click(); }
    $('saved').textContent = 'Saved. On iPad, look in the Files app under Downloads.';
  } catch (e) { $('saved').textContent = 'Not saved: ' + (e?.message || e) + '. You can use the iPad screen recording instead.'; }
}

$('go').onclick = () => begin(openCamera);
loadModels().catch(() => {}); // a real failure is reported after the tap
$('clip').onchange = e => { const f = e.target.files[0]; if (f) openClip(URL.createObjectURL(f)); };
$('stamp').onclick = () => stamp();
$('undo').onclick = () => { if (panels.length) { const p = panels.pop(); gfx.free(p); next = inPool(Math.max(0, covers.indexOf(p.cover))); drawCovers(); } };
$('clear').onclick = () => { panels.forEach(p => gfx.free(p)); panels = []; next = inPool(0); drawCovers(); };
$('pinch').onclick = () => { oneHand = !oneHand; $('pinch').textContent = oneHand ? 'Pinch: one hand' : 'Pinch: both hands'; };
$('tune').onclick = tunePinch;
$('why').onclick = report; $('reportclose').onclick = () => { $('report').hidden = true; paused = false; };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('reporttext').textContent); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Take a screenshot instead'; } setTimeout(() => { $('copy').textContent = 'Copy'; }, 2500); };
$('pool').onclick = () => showAlbums(true); $('close').onclick = () => showAlbums(false);
$('albums').onclick = e => { if (e.target === $('albums')) showAlbums(false); };
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('albums').hidden) showAlbums(false); });
$('reset').onclick = () => { $('poolmsg').textContent = ''; changePool(() => { const at = c => { const i = c.thumb ? -1 : standard.indexOf(c.kind); return i < 0 ? 99 : i; }; covers.sort((a, b) => at(a) - at(b)); covers.forEach(c => { c.off = false; }); }); };
$('flip').onclick = async () => { facing = facing === 'user' ? 'environment' : 'user'; try { await openCamera(); } catch (e) { facing = facing === 'user' ? 'environment' : 'user'; tip('That camera is not available.'); openCamera().catch(() => {}); } };
$('rec').onclick = () => recorder ? stopRecording() : startRecording();
$('save').onclick = saveClip;
$('drop').onclick = () => { $('done').hidden = true; $('play').pause(); URL.revokeObjectURL($('play').src); $('play').removeAttribute('src'); clipBlob = null; };
$('add').onchange = async e => {
  for (const f of e.target.files) {
    try {
      const url = URL.createObjectURL(f), img = await loadImage(url), k = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      covers.push({ ...imageCover(c, f.name.replace(/\.\w+$/, '')), thumb: url }); next = covers.length - 1;
    } catch { tip('That picture could not be read.'); }
  }
  e.target.value = ''; drawCovers();
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && running) video.play().catch(() => {}); });
