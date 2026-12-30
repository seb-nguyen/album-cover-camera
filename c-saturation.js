// Saturation II: you, leaning out of the window of an overexposed white car.
'use strict';
SHADERS.saturation = `float cr(vec2 p){ vec3 c=W(p); return (c.r-L(c))*.713*255.; }
  void main(){ vec2 px=q*size, e=2./full;
  float n=H(floor(px*.8))-.5, m=M();
  float d=(cr(uv)+cr(uv+e)+cr(uv-e)+cr(uv+vec2(e.x,-e.y))+cr(uv+vec2(-e.x,e.y)))/5.;
  float skin=smoothstep(tone*.26,tone*.6,d);
  // Whatever the light, a face is never dyed.
  if(head.z>0.) skin=max(skin,1.-smoothstep(.82,1.08,length((uv-head.xy)/head.zw)));
  vec3 k=min(mix(C(uv),W(uv),skin)*gain*1.12,1.); float y=L(k);
  vec3 s=clamp(mix(vec3(y),k,1.12)*.82,0.,1.); s=mix(s,s*s*(3.-2.*s),.8)*vec3(1.02,1.,.93);
  float b=clamp(y*1.7,0.,1.);
  vec3 blue=b<.5?mix(vec3(.02,.03,.07),vec3(.0,.33,.72),b*2.):mix(vec3(.0,.33,.72),vec3(.72,.92,1.),b*2.-1.);
  vec3 person=mix(blue,s,skin)+n*.13;
  // The far side of the cabin: dark, with a pale roof lining and a bright window beyond.
  vec3 cab=mix(vec3(.13,.10,.07),vec3(.05,.045,.04),smoothstep(.2,.5,q.y));
  cab=mix(cab,vec3(.45,.40,.27),smoothstep(.012,.0,abs(q.y-.30-.10*pow(abs(q.x-.62)*2.2,2.))-.016));
  float far=step(.27,q.x)*step(q.x,.44)*step(.345,q.y)*step(q.y,.63); cab=mix(cab,vec3(.95,.96,.95),far);
  cab=mix(cab,vec3(.55,.52,.36),smoothstep(.012,.0,length((q-vec2(.74,.74))*vec2(1.,.75))-.075));
  cab+=n*.07;
  vec4 a=texture(art,q);
  vec3 c=mix(mix(cab,person,m),a.rgb+n*.05*(1.-.5*a.r),a.a);
  // An arm or chest can rest over the sill.
  float w=(q.x-.495)/.292, lip=.737+.10*(1.-w*w);
  float over=step(abs(w),1.)*step(.728,q.y)*smoothstep(lip+.004,lip-.004,q.y)*smoothstep(.35,.65,m);
  o=vec4(mix(c,person,over),1); }`;

IMAGES.push('satext');
ART.saturation = (g, w, h, I) => {
  const s = Math.min(w, h), X = v => v * w, Y = v => v * h, u = Math.max(1, s / 400);
  const path = f => { g.beginPath(); f(); g.closePath(); };
  const line = (col, t, ...p) => { g.strokeStyle = col; g.lineWidth = t; g.beginPath(); p.forEach(([x, y]) => g.lineTo(X(x), Y(y))); g.stroke(); };
  g.lineJoin = 'round';
  g.fillStyle = '#fafaf8'; g.fillRect(0, 0, w, h);
  let f = g.createLinearGradient(0, Y(.74), 0, h); f.addColorStop(0, '#fff'); f.addColorStop(.12, '#f1f2f0'); f.addColorStop(1, '#fcfcfb');
  g.fillStyle = f; g.fillRect(0, Y(.76), w, h);
  // Roof edge and windscreen pillar.
  g.strokeStyle = '#4b5350'; g.lineWidth = 1.6 * u; g.beginPath(); g.moveTo(0, Y(.52)); g.bezierCurveTo(X(.06), Y(.33), X(.11), Y(.185), X(.26), Y(.165)); g.lineTo(X(.80), Y(.15)); g.stroke();
  line('#7b8480', u, [.84, .15], [1, .158]);
  // Chrome: dark, bright, dark again, so it reads as metal at any size.
  const frame = (shape, t) => { for (const [c, k] of [['#3d4644', t], ['#dfe5e3', t * .72], ['#8e9995', t * .22]]) { g.strokeStyle = c; g.lineWidth = k; path(shape); g.stroke(); } };
  const main = () => { g.moveTo(X(.205), Y(.205)); g.lineTo(X(.795), Y(.185)); g.lineTo(X(.80), Y(.745)); g.lineTo(X(.19), Y(.745)); };
  const quarter = () => { g.moveTo(X(-.03), Y(.735)); g.lineTo(X(-.03), Y(.56)); g.bezierCurveTo(X(.03), Y(.38), X(.08), Y(.245), X(.163), Y(.225)); g.lineTo(X(.15), Y(.735)); };
  const rear = () => { g.moveTo(X(.878), Y(.195)); g.lineTo(X(1.05), Y(.20)); g.lineTo(X(1.05), Y(.755)); g.lineTo(X(.886), Y(.755)); };
  f = g.createLinearGradient(0, Y(.25), X(.15), Y(.74)); f.addColorStop(0, '#c3d0d1'); f.addColorStop(.5, '#dcdedb'); f.addColorStop(1, '#a9aca6');
  g.fillStyle = f; path(quarter); g.fill();
  g.save(); path(quarter); g.clip(); line('#ffffffb0', 5 * u, [.02, .7], [.12, .3]); line('#8f9a9880', u, [.05, .73], [.145, .45]); g.restore();
  f = g.createLinearGradient(0, Y(.2), 0, Y(.75)); f.addColorStop(0, '#1d5a60'); f.addColorStop(.6, '#3f7f78'); f.addColorStop(1, '#8a9a6c');
  g.fillStyle = f; path(rear); g.fill();
  g.save(); path(rear); g.clip(); g.strokeStyle = '#0d2426'; g.lineWidth = 1.6 * u;
  for (const [cx, cy] of [[1.0, .27], [1.01, .53]]) for (let i = 0; i < 15; i++) { const a = 1.5 + i * .13, r = .085 + (i % 3) * .012; g.beginPath(); g.moveTo(X(cx), Y(cy)); g.quadraticCurveTo(X(cx + Math.cos(a) * r * .7), Y(cy + Math.sin(a) * r * .5 - .02), X(cx + Math.cos(a) * r), Y(cy + Math.sin(a) * r * 1.3)); g.stroke(); }
  g.restore();
  g.globalCompositeOperation = 'destination-out'; path(main); g.fill(); g.globalCompositeOperation = 'source-over';
  frame(quarter, 6 * u); frame(rear, 6 * u); frame(main, 8 * u);
  // Door gap, trim line, handle and lock.
  line('#9aa09d', u, [.845, .17], [.85, .77], [.862, 1]); line('#c9cdca', u, [.835, .77], [.846, 1]);
  line('#8d9491', 1.2 * u, [0, .80], [.6, .815], [1, .82]); line('#ffffff', 1.5 * u, [0, .805], [1, .825]);
  const hx = X(.63), hy = Y(.842), hw = X(.17), t = 7 * u;
  f = g.createLinearGradient(0, hy - t, 0, hy + t); f.addColorStop(0, '#f7f9f8'); f.addColorStop(.5, '#9aa5a2'); f.addColorStop(.62, '#26302f'); f.addColorStop(1, '#c4cbc8');
  g.fillStyle = f; g.beginPath(); g.moveTo(hx, hy - t * .35); g.lineTo(hx + hw, hy - t * .6); g.lineTo(hx + hw, hy + t * .6); g.lineTo(hx, hy + t * .3); g.closePath(); g.fill();
  g.beginPath(); g.arc(hx + hw * .97, hy, t, 0, 7); g.fill(); g.strokeStyle = '#59625f'; g.lineWidth = u; g.stroke();
  g.fillStyle = '#aab3b0'; g.beginPath(); g.ellipse(X(.785), Y(.915), 5 * u, 8 * u, 0, 0, 7); g.fill(); g.stroke();
  // Lettering: the baked sheet holds the title on top and the advisory box underneath.
  const T = I.satext, tw = Math.min(X(.42), s * .5), th = tw * 40 / 700; g.drawImage(T, 0, 0, 700, 40, X(.035), Y(.07), tw, th);
  const bw = Math.max(26, s * .1), bh = bw * 56 / 200; g.drawImage(T, 0, 50, 200, 56, w - bw - X(.015), h - bh - Y(.015), bw, bh);
};
