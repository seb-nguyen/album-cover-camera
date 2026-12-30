// Night In: an original cover. You in your own room, as a framed print on deep plum card.
'use strict';
SHADERS.nightin = `void main(){ vec2 px=q*size;
  float n=H(floor(px*.9))-.5, m=M(), skin=skinAt();
  vec3 raw=C(uv);
  // The room stays as dark as the camera sees it, tinted plum. Only the person is lifted, with natural skin.
  float y=L(raw);
  vec3 room=mix(raw,vec3(y)*vec3(1.05,.86,1.12),.55);
  vec3 k=min(mix(raw,W(uv),max(skin,.5))*mix(1.,gain,.3)*mix(1.,dim.z,skin),1.);
  k=mix(k,k*k*(3.-2.*k),.35);
  vec3 photo=mix(room,k,m)+n*.04;
  vec4 a=texture(art,q);
  o=vec4(mix(photo,a.rgb+n*.03,a.a),1); }`;

ART.nightin = (g, w, h) => {
  const s = Math.min(w, h), p = s * .07;
  g.fillStyle = '#3b1838'; g.fillRect(0, 0, w, h);
  // The print sits in the middle, with a coral line around it.
  const x = w * .15, y = h * .13, pw = w * .7, ph = h * .62, t = Math.max(2, s * .012);
  g.fillStyle = '#ff7a59'; g.fillRect(x - t, y - t, pw + 2 * t, ph + 2 * t); g.clearRect(x, y, pw, ph);
  // Its own lettering: small, wide-set serif capitals at the bottom left, and a crescent moon at the right.
  const f = Math.min(h * .085, w * .075); g.fillStyle = '#ffd9a0'; g.textBaseline = 'middle'; g.font = `600 ${f}px Georgia, serif`;
  let at = x; const base = y + ph + (h - y - ph) * .5;
  for (const c of 'NIGHT IN') { g.fillText(c, at, base); at += g.measureText(c).width + f * .22; }
  const r = f * .5, mx = x + pw - r, my = base;
  g.beginPath(); g.arc(mx, my, r, 0, 7); g.fill(); g.fillStyle = '#3b1838'; g.beginPath(); g.arc(mx - r * .45, my - r * .2, r * .85, 0, 7); g.fill();
};
