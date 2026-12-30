// NewJeans 1st EP look: one blue ink on white, printed through a fine square grid.
'use strict';
IMAGES.push('nwjns'); // red = letter shape, green = its outline, blue = height inside the letters

SHADERS.newjeans = `void main(){
  float s=max(4.,floor(min(size.x,size.y)/105.+.5)); vec2 px=q*size, cell=floor(px/s), f=fract(px/s)-.5;
  vec2 at=(floor(px/s*2.)+.5)*s*.5, u=uv+(at-px)/full;            // picture is read on the half grid
  float rad=max(4.,min(size.x,size.y)*.011), c=Y(u), ring=0., lo=1., hi=0.;
  for(int i=0;i<8;i++){ float a=float(i)*.7854; vec2 d=vec2(cos(a),sin(a))/full;
    ring+=Y(u+d*rad*1.5); float m=texture(mask,u+d*rad*.8).r; lo=min(lo,m); hi=max(hi,m); }
  ring/=8.; float m=texture(mask,u).r, me=step(.5,m);
  float line=smoothstep(.07,.22,(ring-c)/(ring+.09));             // creases, eyes, mouth, seams
  float shade=1.-smoothstep(.10,.75,c/max(thr,.05));              // hair and dark clothes: light tint
  float ink=mix(.80,max(.08+shade*.42,line),me);
  ink=max(ink,smoothstep(.3,.55,hi-lo));                          // contour round the figure
  vec4 w=texture(art,q);
  if(w.a>.5){ ink=mix(ink,mix(.04,1.,smoothstep(.18,.85,w.b)),step(.5,w.r)); ink=max(ink,smoothstep(.3,.6,w.g)); }
  float hole=max(abs(f.x),abs(f.y))*2., aa=1.6/s;                 // white square hole shrinking as ink grows
  float b=ink>.97?1.:smoothstep(-aa,aa,hole-sqrt(1.-ink));
  o=vec4(mix(vec3(.985,.985,1.),vec3(38,52,136)/255.,b),1); }`;

ART.newjeans = (g, w, h, I) => {
  const k = Math.min(w * .64 / I.nwjns.width, h * .3 / I.nwjns.height), W = I.nwjns.width * k, H = I.nwjns.height * k;
  g.drawImage(I.nwjns, w * .51 - W / 2, h * .975 - H, W, H);
};
