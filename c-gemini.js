// Gemini Rights: the paper cut-out arrows, horns and sunglasses. Replaces the first version in covers.js.
'use strict';
{
  // Traced on a 500 px copy of the cover, then moved into face space: x in half face widths, y (up) in
  // face heights. A third value of 1 marks a corner that stays sharp; everything else is rounded.
  const LEFT = [[291,183,1],[300,207],[318,232],[335,245],[358,251],[380,248],[400,236],[416,232],[425,237,1],[479,284,1],[473,293,1],[460,297],[440,312],[424,335],[414,364],[413,395],[419,425],[432,449],[446,464],[459,472,1],[462,456,1],[470,450,1],[478,459,1],[541,516,1],[539,526,1],[483,580,1],[471,591,1],[462,587,1],[464,562,1],[440,550],[405,528],[375,498],[352,460],[338,420],[331,375],[332,335],[327,311],[308,289],[294,250],[288,215]];
  const RIGHT = [[737,183,1],[741,210],[736,245],[722,283],[700,308],[692,335],[694,372],[692,410],[683,450],[668,490],[640,522],[612,541],[599,539,1],[549,488,1],[553,481,1],[576,466],[597,442],[611,412],[616,380],[613,350],[602,325],[588,309],[575,301,1],[567,304,1],[563,318,1],[553,315,1],[488,251,1],[490,240,1],[553,182,1],[565,179,1],[567,190,1],[565,202,1],[585,218],[610,235],[640,248],[672,250],[700,238],[722,214]];
  const HORN_L = [[291,183,1],[300,207],[318,232],[338,247,1],[329,313,1],[308,289],[294,250],[288,215]];
  const HORN_R = [[737,183,1],[741,210],[736,245],[722,283],[700,308,1],[693,243,1],[708,231],[722,214]];
  const LENS_L = [[368,300],[378,283],[410,277],[450,277],[492,284],[500,310],[480,350],[455,382],[425,394],[395,386],[372,364],[366,330]];
  const LENS_R = [[510,284],[552,273],[600,271],[640,277],[662,287],[670,308],[668,345],[655,372],[632,386],[604,386],[570,368],[535,330]];
  // Reflections: soft vertical bars near the outer ends and a faint sheen under the top rim.
  const SHINE = [[[376,318],[375,336],[381,358]], [[651,310],[652,332],[645,354]]], SHEEN = [[[392,290],[425,285],[462,287]], [[545,285],[590,281],[635,287]]];
  const place = ([x, y]) => [(x - 517) / 172, (387 - y) / 395];
  const round = pts => { // corner cutting, twice
    let p = pts.map(q => [...place(q), q[2]]);
    for (let n = 0; n < 2; n++) p = p.flatMap((c, i) => {
      if (c[2]) return [c]; const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length];
      return [[c[0] * .75 + a[0] * .25, c[1] * .75 + a[1] * .25], [c[0] * .75 + b[0] * .25, c[1] * .75 + b[1] * .25]];
    });
    return p;
  };
  const S = { left: round(LEFT), right: round(RIGHT), hornL: round(HORN_L), hornR: round(HORN_R), lensL: round(LENS_L), lensR: round(LENS_R) };
  const lines = a => a.map(l => l.map(place)), shine = lines(SHINE), sheen = lines(SHEEN);

  // Shape picture: red = paper (brighter on its cut edge), green = lens (brighter on its rim), blue = horn, or reflection on a lens.
  const at = SHADERS.gemini.indexOf('vec4 s=texture(shape,uv)');
  SHADERS.gemini = SHADERS.gemini.slice(0, at) + `vec4 s=texture(shape,uv); vec3 k=C(uv);
    float paper=smoothstep(.2,.55,s.r), edge=smoothstep(.73,.9,s.r), grain=H(floor(q*size*.8)+3.)-.5;
    float lens=smoothstep(.2,.6,s.g), rim=smoothstep(.85,.98,s.g);
    vec3 t=mix(vec3(L(k)),k,.72)*clamp(gain,.8,1.7)*vec3(.66,.50,.41)+vec3(.035,.022,.018);
    vec3 glass=vec3(.055,.07,.08)+t*.2; glass+=vec3(.12,.13,.14)*rim+vec3(.62,.66,.68)*s.b;
    vec3 horn=vec3(.735,.725,.72)-(1.-q.y)*.02;
    t=mix(t,horn,max(s.b*(1.-lens),(1.-M())*(1.-lens)));
    t=mix(t,glass,lens)+grain*.042;
    t=mix(t,vec3(.90,.88,.86),edge*.75);
    o=vec4(mix(c,t,paper),1); }`;

  const ANCHORS = [10, 152, 234, 454];
  Renderer.prototype.drawShape = function (face) {
    const c = this.shapeCv, W = 960, H = Math.round(W * this.canvas.height / this.canvas.width);
    if (c.width !== W) c.width = W; if (c.height !== H) c.height = H;
    const g = c.getContext('2d'); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (!face) { this.anchors = null; this.upload(this.shape, c); return; }
    const raw = ANCHORS.map(i => [face[i].x * W, face[i].y * H]), size = Math.hypot(raw[0][0] - raw[1][0], raw[0][1] - raw[1][1]) || 1;
    // A still head is steadied, a moving one is followed at once, and a jump starts afresh.
    const old = this.anchors, move = old && old.w === W && old.h === H ? raw.reduce((m, p, i) => m + Math.hypot(p[0] - old.p[i][0], p[1] - old.p[i][1]), 0) / 4 / size : 9;
    const k = move > .4 ? 1 : Math.min(1, .3 + 9 * move);
    const p = raw.map((r, i) => k === 1 ? r : [old.p[i][0] + k * (r[0] - old.p[i][0]), old.p[i][1] + k * (r[1] - old.p[i][1])]);
    this.anchors = { p, w: W, h: H };
    const [a, b, l, r] = p, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, ux = a[0] - b[0], uy = a[1] - b[1], h = Math.hypot(ux, uy);
    if (h > 9) {
      let rx = r[0] - l[0], ry = r[1] - l[1]; const rn = Math.hypot(rx, ry) || 1; rx /= rn; ry /= rn;
      const lim = d => Math.min(.75 * h, Math.max(.22 * h, d)), hl = lim((cx - l[0]) * rx + (cy - l[1]) * ry), hr = lim((r[0] - cx) * rx + (r[1] - cy) * ry);
      const put = q => { const s = q[0] * (q[0] < 0 ? hl : hr); return [cx + s * rx + q[1] * ux, cy + s * ry + q[1] * uy]; };
      const path = (pts, close) => { g.beginPath(); for (const q of pts) g.lineTo(...put(q)); if (close) g.closePath(); };
      g.lineCap = g.lineJoin = 'round';
      for (const n of ['left', 'right']) {
        path(S[n], true); g.fillStyle = '#a80000'; g.fill();
        // Scissor cut: the white edge is thick in places and nearly gone in others.
        const e = S[n].map(put); g.strokeStyle = '#f00';
        for (let i = 0; i < e.length; i++) { const v = Math.abs(Math.sin(i * 12.99) * 43758.5) % 1, d = e[(i + 1) % e.length]; g.lineWidth = Math.max(.9, h * (.0055 + .005 * v * v)); g.beginPath(); g.moveTo(...e[i]); g.lineTo(...d); g.stroke(); }
      }
      g.globalCompositeOperation = 'lighter';
      for (const n of ['hornL', 'hornR']) { path(S[n], true); g.fillStyle = '#00f'; g.fill(); }
      for (const n of ['lensL', 'lensR']) { path(S[n], true); g.fillStyle = '#00c000'; g.fill(); g.strokeStyle = '#004000'; g.lineWidth = Math.max(1, h * .012); g.stroke(); }
      for (const [set, wide, col] of [[shine, .03, '#000026'], [shine, .017, '#000040'], [shine, .008, '#000050'], [sheen, .04, '#000010'], [sheen, .018, '#000018']]) for (const s of set) { path(s); g.strokeStyle = col; g.lineWidth = h * wide; g.stroke(); }
    }
    this.upload(this.shape, c);
  };
}
