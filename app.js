// Camera, hand tracking, pinch-to-stamp, touch controls and recording.
'use strict';
const $ = id => document.getElementById(id);
const MIN_BOX = .05, MAX_PANELS = 6, HOLD = 500, FORGET = 1500, GRACE = 600, COOLDOWN = 500, RELEASE = 150;
const covers = [
  { kind: 'silk', name: 'Silk Sonic', css: '#c48c59;color:#593630' }, { kind: 'gemini', name: 'Gemini Rights', css: '#0262ba' },
  { kind: 'never', name: 'Never Enough', css: 'linear-gradient(#1622bc 20%,#060019 60%)' }, { kind: 'red', name: 'Red', css: '#ed3d35' }];
const video = document.createElement('video'); video.muted = true; video.playsInline = true;
const snap = document.createElement('canvas'), sctx = snap.getContext('2d');
const small = document.createElement('canvas'), smctx = small.getContext('2d', { willReadFrequently: true });
const tiny = document.createElement('canvas'), tctx = tiny.getContext('2d', { willReadFrequently: true }); tiny.width = 64; tiny.height = 48;
let gfx, models, stream, mirrored = true, facing = 'user', running = false, oneHand = true;
let panels = [], next = 0, box = null, lastStamp = -1e9, locked = false, openSince = 0, recorder = null, clipBlob = null, tipTimer;
const tracks = { left: {}, right: {} };
const stats = { ms: 0 };

const say = t => { $('msg').textContent = t; };
function tip(t, ms = 3000) { $('tip').textContent = t; $('tip').hidden = false; clearTimeout(tipTimer); tipTimer = setTimeout(() => { $('tip').hidden = true; }, ms); }
const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not load ' + src)); i.src = src; });
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.append(s); });

// The three trackers share global names while starting, so they start one after another.
async function loadModels() {
  if (models) return models;
  const m = {}, results = {};
  const add = async (key, file, cls, options, label) => {
    say(`Loading ${label}…`);
    await loadScript(`v/${key}/${file}`);
    const s = new window[cls]({ locateFile: f => new URL(`v/${key}/${f}`, document.baseURI).href });
    s.setOptions(options); s.onResults(r => { results[key] = r; });
    await s.initialize();
    m[key] = async image => { results[key] = null; await s.send({ image }); return results[key]; };
  };
  await add('h', 'hands.js', 'Hands', { maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: .4, minTrackingConfidence: .4 }, 'hand tracking (1 of 3)');
  await add('s', 'selfie_segmentation.js', 'SelfieSegmentation', { modelSelection: 1 }, 'the background cut-out (2 of 3)');
  await add('f', 'face_mesh.js', 'FaceMesh', { maxNumFaces: 1, refineLandmarks: false, minDetectionConfidence: .5, minTrackingConfidence: .5 }, 'face tracking (3 of 3)');
  return models = m;
}

// Pinch state of one hand. It learns how wide this hand opens, so a clear squeeze counts even if
// the fingertips never quite touch. Letting go must last a moment, so jitter in a held pinch is ignored.
function readPinch(t, ratio, now, isNew) {
  if (isNew) { t.pinched = ratio < .4; t.fresh = false; t.high = t.calm = ratio; t.opening = 0; return; }
  if (t.pinched) {
    t.calm += .35 * (ratio - t.calm);
    if (t.calm <= .5) t.opening = 0;
    else if (!t.opening) t.opening = now;
    else if (now - t.opening >= RELEASE) { t.pinched = false; t.high = ratio; t.opening = 0; }
  } else {
    t.high = Math.max(t.high * .99, ratio);
    if (ratio < .32 || (ratio < .45 && ratio < t.high * .5)) { t.pinched = true; t.fresh = true; t.closed = now; t.calm = ratio; }
  }
}
// A new pinch waits a moment for the other hand, so both need not close on the same frame.
const pinching = (t, now) => t.fresh && (t.pinched || now - t.closed < GRACE);

function readHands(list, now) {
  const W = snap.width, H = snap.height, D = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H, (a.z - b.z) * W * .5);
  let found = (list || []).map(l => {
    // Two palm measures, so a tilted hand does not look smaller than it is.
    const palm = Math.max(D(l[0], l[9]), 1.3 * D(l[5], l[17]), 1);
    return { x: (l[4].x + l[8].x) / 2, y: (l[4].y + l[8].y) / 2, ratio: D(l[4], l[8]) / palm, palm };
  }).sort((a, b) => a.x - b.x);
  const gap = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);
  // The same hand can be reported twice, and now and then a third one appears.
  found = found.filter((f, i) => !found.slice(0, i).some(o => gap(o, f) < .3 * o.palm));
  if (found.length > 2) found = [found[0], found[found.length - 1]];
  const within = (t, ms) => t.seen !== undefined && now - t.seen <= ms;
  let sides = ['left', 'right'];
  if (found.length === 1) {
    const near = sides.filter(s => within(tracks[s], FORGET)).sort((a, b) => gap(found[0], tracks[a]) - gap(found[0], tracks[b]))[0];
    sides = [near && gap(found[0], tracks[near]) < 2 * found[0].palm ? near : found[0].x < .5 ? 'left' : 'right'];
  }
  found.forEach((f, i) => {
    const t = tracks[sides[i]];
    // A hand lost mid-pinch keeps its state for a while, so the pinch still counts when it returns.
    readPinch(t, f.ratio, now, !within(t, FORGET));
    if (!within(t, HOLD)) { t.x = f.x; t.y = f.y; }
    else { const a = Math.min(1, .3 + 4 * gap(f, t) / f.palm); t.x += a * (f.x - t.x); t.y += a * (f.y - t.y); }
    t.seen = now;
  });
  return ['left', 'right'].map(s => tracks[s]).filter(t => within(t, HOLD));
}

function update(hands, now) {
  box = null;
  if (hands.length < 2) return;
  const c = v => Math.min(1, Math.max(0, v)), [a, b] = hands;
  const x0 = c(Math.min(a.x, b.x)), x1 = c(Math.max(a.x, b.x)), y0 = c(Math.min(a.y, b.y)), y1 = c(Math.max(a.y, b.y));
  if (x1 - x0 > MIN_BOX && y1 - y0 > MIN_BOX) box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  // After a stamp nothing more can happen until every hand has let go, so one hold is one cover.
  if (locked) {
    a.fresh = b.fresh = false;
    if (a.pinched || b.pinched) openSince = 0;
    else if (!openSince) openSince = now;
    else if (now - openSince >= RELEASE) locked = false;
    return;
  }
  const p = pinching(a, now), q = pinching(b, now);
  if (box && now - lastStamp > COOLDOWN && (oneHand ? p || q : p && q)) stamp(now);
}
function stamp(now = performance.now()) {
  if (!box) { tip('Hold up both hands first, so the green box shows.'); return; }
  panels.push({ cover: covers[next], rect: { ...box } });
  if (panels.length > MAX_PANELS) gfx.free(panels.shift());
  next = (next + 1) % covers.length; drawCovers();
  lastStamp = now; locked = true; openSince = 0; tracks.left.fresh = tracks.right.fresh = false;
}

function resize() {
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, 1280 / Math.max(vw, vh)), w = Math.round(vw * k / 2) * 2, h = Math.round(vh * k / 2) * 2;
  if (snap.width === w && snap.height === h) return;
  if (recorder) stopRecording();
  snap.width = w; snap.height = h; $('view').width = w; $('view').height = h;
  const s = 480 / Math.max(w, h); small.width = Math.round(w * s); small.height = Math.round(h * s);
}

// One frame: freeze the picture, track it, then draw that same picture, so outlines never lag.
async function step() {
  if (video.readyState < 2 || !video.videoWidth) return;
  const t0 = performance.now(); resize();
  sctx.setTransform(mirrored ? -1 : 1, 0, 0, 1, mirrored ? snap.width : 0, 0); sctx.drawImage(video, 0, 0, snap.width, snap.height);
  smctx.drawImage(snap, 0, 0, small.width, small.height);
  update(readHands((await models.h(small))?.multiHandLandmarks, t0), t0); showDots();
  const used = panels.map(p => p.cover); if (box) used.push(covers[next]);
  let face = null;
  if (used.length) { const r = await models.s(small); if (r) gfx.upload(gfx.mask, r.segmentationMask); }
  if (used.some(c => c.kind === 'gemini')) {
    // On a slow device, look for the face every other frame so pinches are checked more often.
    if (stats.ms < 50 || (stats.n = !stats.n)) { face = (await models.f(small))?.multiFaceLandmarks?.[0] || null; gfx.drawShape(face); }
  }
  tctx.drawImage(small, 0, 0, 64, 48); gfx.measure(tctx.getImageData(0, 0, 64, 48).data, 64, 48, face);
  gfx.upload(gfx.cam, snap); gfx.draw(panels, box, t0 / 1000);
  stats.ms += .1 * (performance.now() - t0 - stats.ms);
}
// A dot on each hand turns solid while it counts as pinched. On screen only, never in recordings.
function showDots() {
  const v = $('view').getBoundingClientRect(), k = Math.min(v.width / snap.width, v.height / snap.height), w = snap.width * k, h = snap.height * k;
  for (const s of ['left', 'right']) {
    const t = tracks[s], d = $('dot-' + s), on = t.seen !== undefined && performance.now() - t.seen < HOLD; d.hidden = !on;
    if (on) { d.style.transform = `translate(${v.left + (v.width - w) / 2 + t.x * w}px,${v.top + (v.height - h) / 2 + t.y * h}px)`; d.className = t.pinched ? 'dot on' : 'dot'; }
  }
}
async function loop() {
  let bad = 0;
  while (running) {
    try { await step(); bad = 0; } catch (e) {
      if (++bad < 10) continue;
      running = false; $('stage').hidden = true; $('start').hidden = false; say('Tracking stopped: ' + (e?.message || e) + ' Reload the page to try again.'); return; }
    await new Promise(r => requestAnimationFrame(r));
  }
}

async function openCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
  mirrored = facing === 'user'; video.srcObject = stream; await video.play();
}
async function begin(open) {
  $('go').disabled = true;
  try {
    await open();
    gfx ||= new Renderer($('view'), Object.fromEntries(await Promise.all(['silk', 'top', 'shift'].map(async n => [n, await loadImage(n + '.png')]))));
    await loadModels();
    $('start').hidden = true; $('stage').hidden = false; drawCovers(); running = true; loop();
    tip('Hold up both hands, one high and one low, then pinch.', 6000);
  } catch (e) {
    say(e?.name === 'NotAllowedError' ? 'The camera is blocked here. Open this page in Safari rather than the Claude app, and allow the camera. If you just allowed it, tap Start camera again.'
      : e?.name === 'NotFoundError' ? 'No camera was found on this device.' : 'Could not start: ' + (e?.message || e));
  } finally { $('go').disabled = false; }
}
function openClip(url) { return begin(async () => { mirrored = false; $('flip').hidden = true; video.srcObject = null; video.src = url; video.loop = true; await video.play(); }); }

function drawCovers() {
  $('covers').replaceChildren(...covers.map((c, i) => {
    const b = document.createElement('button'); b.textContent = c.name; b.setAttribute('aria-pressed', i === next);
    b.style.cssText = 'background:' + (c.css || '#333'); if (c.thumb) { b.style.background = `url(${c.thumb}) center/cover`; b.style.textShadow = '0 0 4px #000,0 0 4px #000'; }
    b.onclick = () => { next = i; drawCovers(); }; return b;
  }));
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
$('clip').onchange = e => { const f = e.target.files[0]; if (f) openClip(URL.createObjectURL(f)); };
$('stamp').onclick = () => stamp();
$('undo').onclick = () => { if (panels.length) { const p = panels.pop(); gfx.free(p); next = covers.indexOf(p.cover); drawCovers(); } };
$('clear').onclick = () => { panels.forEach(p => gfx.free(p)); panels = []; next = 0; drawCovers(); };
$('pinch').onclick = () => { oneHand = !oneHand; $('pinch').textContent = oneHand ? 'Pinch: one hand' : 'Pinch: both hands'; };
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
