// The covers, drawn on the GPU. Every colour and shape matches the laptop app.
'use strict';
const VERT = `#version 300 es
in vec2 p; uniform vec4 rect; out vec2 uv; out vec2 q;
void main(){ q=p; uv=rect.xy+p*rect.zw; gl_Position=vec4(uv.x*2.-1.,1.-uv.y*2.,0,1); }`;
// uv: place in the whole picture. q: place in the panel. Both have y pointing down.
const HEAD = `#version 300 es
precision highp float; in vec2 uv; in vec2 q; out vec4 o;
uniform sampler2D cam, mask, art, shape, pal; uniform vec2 size, full; uniform float gain, thr, time, tone, hasMask, artAspect; uniform vec3 wb; uniform vec4 head; uniform vec3 dim;
vec3 C(vec2 p){ return texture(cam,p).rgb; }
float L(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
vec3 W(vec2 p){ return min(C(p)*wb,1.); } // camera with the light's colour cast taken off the skin
float Y(vec2 p){ return L(C(p)); }
float M(){ vec2 e=2./full; return (texture(mask,uv).r*2.+texture(mask,uv+e).r+texture(mask,uv-e).r+texture(mask,uv+vec2(e.x,-e.y)).r+texture(mask,uv+vec2(-e.x,e.y)).r)/6.; }
float H(vec2 p){ vec3 a=fract(vec3(p.xyx)*.1031); a+=dot(a,a.yzx+33.33); return fract((a.x+a.y)*a.z); }
float near(float r){ float s=0.; for(int i=0;i<12;i++){ float a=float(i)*2.4, d=r*sqrt((float(i)+.5)/12.); s+=Y(uv+vec2(cos(a),sin(a))*d/full);} return s/12.; }
vec4 over(vec4 a){ return a; }
// How much this point is skin, 0..1. dim = (how blue the light is, cheek brightness, extra exposure for skin).
// In blue light it looks wider to calm the noise, undoes the redness lost in shadow, and helps the neck under the chin.
float skinAt(){ float n=dim.x; vec2 e=(2.+4.*n)/full; vec3 c=(W(uv)+W(uv+e)+W(uv-e)+W(uv+vec2(e.x,-e.y))+W(uv+vec2(-e.x,e.y)))/5.;
  float l=L(c), d=(c.r-l)*181.8*mix(1.,clamp(dim.y/(l+.006),1.,2.2),n), lo=.26, hi=.6;
  if(head.z>0.){ vec2 p=(uv-head.xy)/head.zw; float neck=n*(1.-smoothstep(.4,.75,abs(p.x)))*smoothstep(.5,.8,p.y)*(1.-smoothstep(1.3,1.65,p.y)); lo-=.3*neck; hi-=.3*neck; }
  return smoothstep(tone*(lo-.12*n),tone*(hi-.12*n),d); }
`;
const ramp = (name, stops) => `vec3 ${name}(float v){ v*=255.; vec3 c=vec3(${stops[0][1].map(n => (n / 255).toFixed(4))});
${stops.slice(1).map(([x, c], i) => `c=mix(c,vec3(${c.map(n => (n / 255).toFixed(4))}),clamp((v-${stops[i][0]}.)/${x - stops[i][0]}.,0.,1.));`).join('\n')} return c; }\n`;

const SHADERS = {
  silk: `void main(){ vec2 px=q*size;
    float g=near(3.); g=g*1.5-near(18.)*.5;
    float n=H(floor(px*.9))-.5; g+=sign(n)*-log(max(1.-2.*abs(n),.002))*.0095;
    float paper=(H(px+7.)-.5)*.045;
    vec3 c=g>thr?vec3(196,140,89)/255.+paper:vec3(89,54,48)/255.+paper*.6;
    vec4 a=texture(art,q); o=vec4(mix(c,a.rgb,a.a),1); }`,
  gemini: ramp('red', [[0, [12, 10, 22]], [40, [48, 14, 14]], [85, [142, 32, 20]], [130, [212, 52, 32]], [185, [246, 74, 46]], [230, [255, 100, 68]], [255, [255, 142, 108]]]) +
    ramp('dark', [[0, [16, 10, 13]], [90, [31, 20, 22]], [170, [74, 56, 54]], [255, [182, 160, 152]]]) + `
    void main(){ vec3 bg=mix(vec3(2,98,186),vec3(0,80,166),q.y)/255.+(H(q*size)-.5)*.012;
    float skin=skinAt(), y=min(Y(uv)*gain*mix(1.,dim.z,skin),1.);
    vec3 c=mix(bg,mix(dark(y),red(y),skin),M());
    vec4 s=texture(shape,uv); vec3 k=C(uv);
    vec3 t=k*.52+vec3(L(k))*.26+vec3(24,8,4)/255.;
    t=mix(t,vec3(30,44,52)/255.,s.g);
    float line=smoothstep(.05,.4,s.r)*(1.-smoothstep(.6,.98,s.r));
    c=mix(c,t,s.r); c=mix(c,vec3(128,112,104)/255.,line*.8*(1.-s.b)); c=mix(c,vec3(198,196,198)/255.,s.b);
    o=vec4(c,1); }`,
  never: ramp('body', [[0, [4, 0, 20]], [30, [8, 5, 46]], [55, [16, 18, 90]], [80, [20, 30, 118]], [110, [32, 82, 184]], [150, [62, 142, 230]], [195, [94, 186, 246]], [228, [158, 220, 251]], [255, [240, 252, 255]]]) +
    ramp('back', [[0, [22, 34, 188]], [43, [19, 26, 174]], [61, [18, 9, 116]], [77, [12, 3, 58]], [92, [6, 0, 25]], [255, [4, 0, 20]]]) + `
    void main(){ float g=near(3.)*gain, b=near(26.)*gain;
    g+=max(b-.59,0.)*.32+.024;
    vec3 c=mix(back(q.y),body(min(g,1.)),M());
    o=vec4(c+(H(floor(q*size)+fract(time)*91.)*.05),1); }`,
  image: `void main(){ float r=size.x/size.y/artAspect; vec2 a=(q-.5)*(r>1.?vec2(1.,1./r):vec2(r,1.))+.5;
    float g=clamp(Y(uv)*gain,0.,1.); vec3 c=texture(pal,vec2(g*.996+.002,.5)).rgb;
    float m=M(); vec3 b=texture(art,a).rgb*(1.-.35*smoothstep(0.,.5,m)); o=vec4(mix(b,c,m),1); }`,
};

// Artwork printed over a cover: ART[kind](g, w, h, images) paints a canvas the size of the panel.
// Each c-*.js file adds its own SHADERS[kind], ART[kind] and, if it needs any, IMAGES names.
const ART = {}, IMAGES = ['silk', 'top'];

// Gemini Rights mask, traced from the reference: x in half face widths, y (up) in face heights.
const PTS = {
  left: [-1.226,.272,-1.176,.336,-1.108,.403,-.963,.38,-.794,.373,-.63,.401,-.492,.425,-.399,.409,-.262,.356,-.086,.302,-.156,.245,-.387,.149,-.506,.079,-.52,-.004,-.456,-.087,-.342,-.164,-.219,-.206,-.182,-.196,-.123,-.161,-.027,-.199,.095,-.242,.316,-.356,.089,-.457,-.094,-.538,-.172,-.534,-.194,-.471,-.432,-.429,-.673,-.373,-.866,-.287,-1.009,-.191,-1.085,-.055,-1.107,.092,-1.139,.17],
  right: [.438,.562,.475,.543,.486,.494,.632,.457,.821,.396,.986,.362,1.108,.358,1.197,.377,1.254,.314,1.292,.251,1.243,.143,1.213,.054,1.185,-.054,1.109,-.183,.94,-.303,.788,-.383,.69,-.414,.609,-.41,.331,-.277,.467,-.222,.639,-.141,.721,-.061,.743,.013,.726,.076,.645,.163,.517,.225,.332,.252,.206,.294,.025,.374,.072,.409,.284,.501,.399,.554],
  hornL: [-1.363,.561,-1.29,.501,-1.217,.443,-1.108,.403,-1.176,.336,-1.226,.272,-1.332,.344,-1.402,.422,-1.414,.5],
  hornR: [1.419,.557,1.376,.487,1.312,.428,1.197,.377,1.254,.314,1.292,.251,1.395,.321,1.456,.41,1.456,.498],
  glassL: [-.812,.198,-.735,.233,-.558,.26,-.16,.274,-.155,.24,-.387,.149,-.518,.071,-.637,.092,-.794,.105],
  glassR: [.308,.281,.572,.27,.898,.25,1.147,.225,1.169,.091,.937,.079,.737,.065,.42,.189],
  glint: [-.831,.183,-.759,.221,-.544,.253,-.524,.238,-.679,.207,-.793,.172],
};

class Renderer {
  constructor(canvas, images) {
    this.canvas = canvas; this.images = images;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('This browser has no WebGL 2.');
    this.progs = {};
    for (const k in SHADERS) this.progs[k] = this.program(HEAD + SHADERS[k]);
    this.progs.plain = this.program(HEAD + 'void main(){ o=vec4(C(uv),1); }');
    this.progs.bare = this.program(HEAD + 'void main(){ o=vec4(C(uv),smoothstep(.08,.5,M())); }');
    this.progs.flat = this.program(HEAD + 'void main(){ o=vec4(.314,1.,.235,1); }');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.cam = this.texture(); this.mask = this.texture(); this.shape = this.texture(); this.blank = this.texture();
    this.shapeCv = document.createElement('canvas'); this.shapeCv.width = 640;
    this.gain = 1; this.thr = .4; this.tone = 22; this.wb = [1, 1, 1]; this.head = [0, 0, 0, 0]; this.dim = [0, .4, 1];
  }
  program(frag) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  }
  texture(src) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return t;
  }
  upload(tex, src) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); }

  uploadMask(data, w, h) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.mask); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); }

  // Slow exposure, light/dark split and skin tone, measured on a tiny copy of the frame.
  measure(px, w, h, face) {
    const lum = new Uint32Array(256), n = w * h;
    for (let i = 0; i < n * 4; i += 4) lum[(px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8]++;
    let acc = 0, peak = 255; for (let i = 0; i < 256; i++) { acc += lum[i]; if (acc >= n * .96) { peak = i; break; } }
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * lum[i];
    let wb = 0, sb = 0, best = -1, otsu = 100;
    for (let i = 0; i < 256; i++) { wb += lum[i]; if (!wb || wb === n) continue; sb += i * lum[i]; const d = sb / wb - (sum - sb) / (n - wb), v = wb * (n - wb) * d * d; if (v > best) { best = v; otsu = i; } }
    const ease = (a, b, k) => this.ready ? a + k * (b - a) : b;
    this.gain = ease(this.gain, Math.min(2.2, Math.max(.8, 200 / Math.max(peak, 1))), .08);
    this.thr = ease(this.thr, .85 * Math.min(170, Math.max(45, otsu)) / 255, .07);
    if (face) {
      // Monitors light a face blue. Work out what brings the cheeks back to a skin colour.
      const s = [0, 0, 0, 0];
      for (const i of [50, 280, 205, 425, 4, 195]) { const x = Math.floor(face[i].x * w), y = Math.floor(face[i].y * h); if (x < 0 || y < 0 || x >= w || y >= h) continue; const k = (y * w + x) * 4; s[0] += px[k]; s[1] += px[k + 1]; s[2] += px[k + 2]; s[3]++; }
      if (s[3] > 2 && s[0] + s[1] + s[2] > 24 * s[3]) {
        const [r, g, b] = s.map(q => Math.max(q, 1)), cool = Math.min(1, Math.max(0, (1.55 - r / b) / .25)), l = r * .299 + g * .587 + b * .114;
        const t = [1.23, .95, .76], want = [r, g, b].map((q, i) => 1 + cool * (Math.min(2.2, Math.max(.5, t[i] * l / q)) - 1));
        this.wb = this.wb.map((q, i) => ease(q, want[i], .1));
        const lit = l / s[3] / 255, lift = 1 + cool * (Math.min(2.8, Math.max(1, .52 / (lit * this.gain))) - 1);
        this.dim = this.dim.map((q, i) => ease(q, [cool, lit, lift][i], .1));
      }
      const [a, c, m, n] = [10, 152, 234, 454].map(i => face[i]), H = Math.hypot((a.x - c.x) * this.canvas.width, (a.y - c.y) * this.canvas.height), V = Math.hypot((m.x - n.x) * this.canvas.width, (m.y - n.y) * this.canvas.height);
      const to = [(a.x + c.x) / 2 + .14 * (a.x - c.x), (a.y + c.y) / 2 + .14 * (a.y - c.y), Math.max(V * .68, H * .5) / this.canvas.width, H * .74 / this.canvas.height];
      this.head = this.head[2] ? this.head.map((q, i) => q + .6 * (to[i] - q)) : to;
      const v = [50, 280, 205, 425, 4, 195].map(i => { const x = Math.floor(face[i].x * w), y = Math.floor(face[i].y * h); if (x < 0 || y < 0 || x >= w || y >= h) return null; const k = (y * w + x) * 4, [r, g, b] = [0, 1, 2].map(j => Math.min(255, px[k + j] * this.wb[j])); return (r - (r * .299 + g * .587 + b * .114)) * .713; }).filter(x => x !== null).sort((a, b) => a - b);
      if (v.length > 2) this.tone += .1 * (Math.min(47, Math.max(10 - 6 * this.dim[0], v[v.length >> 1])) - this.tone);
    }
    this.ready = true;
  }

  drawShape(face) {
    const c = this.shapeCv, W = c.width, H = Math.round(W * this.canvas.height / this.canvas.width);
    if (c.height !== H) c.height = H;
    const g = c.getContext('2d'); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (face) {
      const f = i => [face[i].x * W, face[i].y * H], a = f(10), b = f(152), l = f(234), r = f(454);
      const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, ux = a[0] - b[0], uy = a[1] - b[1], h = Math.hypot(ux, uy);
      let rx = r[0] - l[0], ry = r[1] - l[1]; const rn = Math.hypot(rx, ry) || 1; rx /= rn; ry /= rn;
      const lim = d => Math.min(.75 * h, Math.max(.22 * h, d));
      const hl = lim((cx - l[0]) * rx + (cy - l[1]) * ry), hr = lim((r[0] - cx) * rx + (r[1] - cy) * ry);
      const poly = (k, col) => {
        const p = PTS[k]; g.fillStyle = col; g.beginPath();
        for (let i = 0; i < p.length; i += 2) { const s = p[i] * (p[i] < 0 ? hl : hr); g.lineTo(cx + s * rx + p[i + 1] * ux, cy + s * ry + p[i + 1] * uy); }
        g.closePath(); g.fill();
      };
      if (h > 6) {
        poly('left', '#f00'); poly('right', '#f00');
        g.globalCompositeOperation = 'lighter'; // red = see-through piece, green = glasses, blue = horns and glint
        poly('glassL', '#0f0'); poly('glassR', '#0f0'); poly('hornL', '#00f'); poly('hornR', '#00f'); poly('glint', '#00f');
      }
    }
    this.upload(this.shape, c);
  }

  art(panel, w, h) {
    if (panel.art && panel.artW === w && panel.artH === h) return panel.art;
    const kind = panel.cover.kind;
    if (kind === 'image') { panel.artW = w; panel.artH = h; return panel.art = panel.cover.tex ||= this.texture(panel.cover.img); }
    if (kind !== 'silk' && !ART[kind]) return this.blank;
    const c = document.createElement('canvas'), g = c.getContext('2d'), I = this.images; c.width = w; c.height = h;
    if (kind === 'silk') {
      const s = Math.min(w * .77, h), e = Math.max(1, s * .005), k = Math.min(w / 1200, h / 920);
      for (const [inset, thick] of [[.021, .0065], [.034, .004]]) for (const pass of [0, 1]) {
        const at = s * inset, t = Math.max(1, s * thick);
        g.strokeStyle = pass ? '#593630' : '#c48c59'; g.lineWidth = t + (pass ? 0 : e * 2); g.strokeRect(at, at, w - 2 * at, h - 2 * at);
      }
      const tw = w * .2, th = tw * I.top.height / I.top.width, gap = tw / 2 + s * .008;
      g.clearRect(w / 2 - gap, 0, gap * 2, s * .045); g.drawImage(I.top, w / 2 - tw / 2, s * .0275 - th / 2, tw, th);
      // The baked lettering is two blocks: the title hangs from the top, the names sit on the bottom.
      const cut = 460, dw = 1200 * k;
      g.drawImage(I.silk, 0, 0, 1200, cut, (w - dw) / 2, h * .202 - 186 * k, dw, cut * k);
      g.drawImage(I.silk, 0, cut, 1200, 460, (w - dw) / 2, h - cut * k, dw, 460 * k);
    } else ART[kind](g, w, h, I);
    if (panel.art) this.gl.deleteTexture(panel.art);
    panel.artW = w; panel.artH = h; return panel.art = this.texture(c);
  }

  quad(kind, r, panel, t) {
    const gl = this.gl, { p, u } = this.progs[kind], W = this.canvas.width, H = this.canvas.height, w = Math.max(1, Math.round(r.w * W)), h = Math.max(1, Math.round(r.h * H));
    const art = panel ? this.art(panel, w, h) : this.blank, pal = panel?.cover.pal ? (panel.cover.palTex ||= this.texture(panel.cover.pal)) : this.blank;
    gl.useProgram(p);
    [this.cam, this.mask, art, this.shape, pal].forEach((x, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x); });
    ['cam', 'mask', 'art', 'shape', 'pal'].forEach((n, i) => u[n] && gl.uniform1i(u[n], i));
    gl.uniform4f(u.rect, r.x, r.y, r.w, r.h);
    if (u.size) gl.uniform2f(u.size, w, h); if (u.full) gl.uniform2f(u.full, W, H); if (u.wb) gl.uniform3f(u.wb, ...this.wb); if (u.head) gl.uniform4f(u.head, ...this.head); if (u.dim) gl.uniform3f(u.dim, ...this.dim);
    for (const [n, v] of [['gain', this.gain], ['thr', this.thr], ['tone', this.tone], ['time', t], ['artAspect', panel?.cover.aspect || 1]]) if (u[n]) gl.uniform1f(u[n], v);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  draw(panels, box, t) {
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height; gl.viewport(0, 0, W, H);
    this.quad('plain', { x: 0, y: 0, w: 1, h: 1 }, null, t);
    panels.forEach((p, i) => {
      // You only ever wear the newest cover: older ones stay behind you, never on you.
      if (i && i === panels.length - 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); this.quad('bare', { x: 0, y: 0, w: 1, h: 1 }, null, t); gl.disable(gl.BLEND); }
      const r = p.rect; if (!panels.slice(i + 1).some(({ rect: b }) => r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h)) this.quad(p.cover.kind, r, p, t); });
    if (box) { const a = 3 / W, b = 3 / H, { x, y, w, h } = box; for (const r of [{ x, y, w, h: b }, { x, y: y + h - b, w, h: b }, { x, y, w: a, h }, { x: x + w - a, y, w: a, h }]) this.quad('flat', r, null, t); }
  }
  free(panel) { if (panel.art && panel.cover.kind !== 'image') this.gl.deleteTexture(panel.art); }
}

// Any picture becomes a cover: the picture goes behind you and you take on its colours.
function imageCover(bitmap, name) {
  const c = document.createElement('canvas'); c.width = c.height = 48; const g = c.getContext('2d'); g.drawImage(bitmap, 0, 0, 48, 48);
  const d = g.getImageData(0, 0, 48, 48).data, px = []; for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
  const lum = p => p[0] * .299 + p[1] * .587 + p[2] * .114; px.sort((a, b) => lum(a) - lum(b));
  let k = [0, 1, 2, 3, 4].map(i => px[Math.floor((i + .5) * px.length / 5)].slice());
  for (let n = 0; n < 8; n++) { const s = k.map(() => [0, 0, 0, 0]); for (const p of px) { let b = 0, bd = 1e9; k.forEach((q, i) => { const e = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (e < bd) { bd = e; b = i; } }); s[b][0] += p[0]; s[b][1] += p[1]; s[b][2] += p[2]; s[b][3]++; } k = k.map((q, i) => s[i][3] ? s[i].slice(0, 3).map(v => v / s[i][3]) : q); }
  k.sort((a, b) => lum(a) - lum(b));
  // Keep each hue but force dark-to-light, so a face always stays readable.
  const want = [18, 70, 125, 180, 235], cols = k.map((q, i) => { const l = Math.max(lum(q), 1), s = want[i] / l; return q.map(v => { const x = v * s; return Math.round(Math.min(255, x > 255 ? 255 : x + (want[i] > l ? (want[i] - Math.min(want[i], x)) * .3 : 0))); }); });
  const pal = document.createElement('canvas'); pal.width = 256; pal.height = 1; const pg = pal.getContext('2d'), gr = pg.createLinearGradient(0, 0, 256, 0);
  cols.forEach((q, i) => gr.addColorStop([0, .25, .5, .72, 1][i], `rgb(${q})`)); pg.fillStyle = gr; pg.fillRect(0, 0, 256, 1);
  return { kind: 'image', name, img: bitmap, pal, aspect: bitmap.width / bitmap.height };
}
