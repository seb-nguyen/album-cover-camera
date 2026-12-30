// CASE STUDY 01: a blurred black figure with a long-exposure ghost against a dusk sky.
'use strict';
IMAGES.push('advisory');
SHADERS.casestudy = `
// Soft person amount: a spiral of reads, turned by noise per pixel so blur turns to grain, not bands.
float soft(vec2 at, float r, int n, float spin){ float s=0.; for(int i=0;i<n;i++){ float a=float(i)*2.39996+spin, d=r*sqrt((float(i)+.5)/float(n)); s+=texture(mask,at+vec2(cos(a),sin(a))*d/full).r; } return s/float(n); }
void main(){ vec2 px=q*size; float u=min(size.x,size.y), n=H(floor(px)+fract(time)*61.), spin=n*6.2832;
  vec3 sky=mix(vec3(84,116,146),vec3(132,160,190),smoothstep(0.,.38,q.y));
  sky=mix(sky,vec3(172,182,208),smoothstep(.34,.66,q.y));
  sky=mix(sky,vec3(226,212,220),smoothstep(.62,1.,q.y))/255.;
  sky*=1.-.10*q.x*(1.-q.y);
  vec2 drift=vec2(sin(time*.7),cos(time*.53)*.35)*u*.012;
  float body=soft(uv,u*.026,11,spin);
  float ghost=soft(uv-(vec2(u*.075,u*.006)+drift)/full,u*.036,9,spin+1.);
  float smear=soft(uv+(vec2(u*.06,-u*.004)+drift*.6)/full,u*.07,8,spin+2.);
  vec3 ink=vec3(5,6,8)/255.;
  vec3 c=mix(sky,sky*vec3(.60,.63,.68),smoothstep(0.,.9,smear)*.55);
  // The ghost is dark up high and turns to pale skin light low on the right, as on the cover.
  vec3 glow=mix(vec3(40,52,66),vec3(196,178,170),smoothstep(.5,.95,q.y))/255.;
  c=mix(c,glow,smoothstep(.05,.95,ghost)*.72);
  c=mix(c,ink,smoothstep(.12,.72,body));
  c+=(n-.5)*.055+(H(floor(px*.6)+9.)-.5)*.02;
  vec4 a=texture(art,q); o=vec4(mix(c,a.rgb,a.a),1); }`;
ART.casestudy = (g, w, h, I) => {
  const m = Math.min(w, h), lw = m * .19, lh = lw * I.advisory.height / I.advisory.width;
  if (m >= 90) g.drawImage(I.advisory, m * .04, h - m * .04 - lh, lw, lh);
};
