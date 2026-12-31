/* Openswell renderer. Plain WebGL2, no libraries. */
(function () {
  'use strict';

  const SKY = `
uniform vec3 uSun, uSunCol, uZen, uHor, uGlow;
uniform float uTime,uNight; uniform vec4 uDusk;
vec3 sky(vec3 d){
  float y=max(d.y,0.);
  float s=max(dot(d,uSun),0.);
  vec3 c=mix(uHor,uZen,1.-exp(-y*3.6));
  c+=uGlow*(pow(s,6.)*.32+pow(s,48.)*.5)*exp(-y*1.6);
  if(uDusk.w>0.){ // last light of the Sun below the horizon, on the side where it went down
    float a=dot(normalize(d.xz+1e-4),uDusk.xy)*.5+.5;
    c+=uDusk.w*(vec3(.50,.20,.07)*pow(a,5.)*exp(-y*9.)*uDusk.z+vec3(.05,.10,.20)*(.35+.65*a)*exp(-y*2.2));
  }
  return c;
}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
float cloud(vec3 d){vec2 q=d.xz/(d.y+.12);return smoothstep(.5,.85,fbm(q*vec2(.55,1.1)+uTime*.004))*smoothstep(.01,.22,d.y);}
vec3 tone(vec3 c){
  c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  return pow(clamp(c,0.,1.),vec3(1./2.2))+(hash(gl_FragCoord.xy)-.5)/200.;
}`;

  // Ground, foam and light on land, shared by the land and water shaders.
  const LAND = `
uniform sampler2D uB,uQ0,uQ1; uniform float uShore;
vec4 bed(vec2 x){vec4 b=texture(uB,vec2(x.x/96.+.5,(x.y+64.)/128.));b.x-=smoothstep(-60.,-420.,x.y)*40.;return b;}
vec2 quv(vec2 x){return vec2(x.x/96.+.5,(x.y+60.)/64.);}
vec3 landLight(vec3 n){return uSunCol*max(dot(n,uSun),0.)*.42+mix(uHor*.45,uZen*.9+uHor*.45,n.y*.5+.5);}
float cells(vec2 p){ // distance to the borders between bubbles
  vec2 i=floor(p),f=fract(p);float a=9.,b=9.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y);vec2 o=vec2(hash(i+g),hash(i+g+17.3));
    float d=length(g+o-f);if(d<a){b=a;a=d;}else b=min(b,d);}
  return b-a;
}
vec3 landColor(vec2 x,vec4 b,float far){
  float n1=fbm(x*.7),n2=fbm(x*3.1+7.);
  vec3 sand=mix(vec3(.60,.43,.25),vec3(.78,.60,.38),n1)*(.88+.24*n2);
  sand*=.84+.32*mix(.5,noise(x*38.),smoothstep(22.,3.,far));
  sand*=.93+.14*smoothstep(.3,.7,noise(vec2(x.x*.9+n1*4.,x.y*5.)));
  sand=mix(sand,vec3(.24,.27,.12)*(.6+.8*n2),smoothstep(3.6,4.6,b.x+1.6*(n1-.5))*smoothstep(.42,.6,n2));
  vec3 rock=mix(vec3(.12,.11,.10),vec3(.33,.29,.25),n1*.35+n2*.65);
  if(b.w>.1){ vec2 q=x+vec2(n2,n1)*.9; rock*=mix(.35,1.,smoothstep(0.,.07,cells(q*.62)))*mix(.7,1.,smoothstep(0.,.1,cells(q*2.1+5.)))*(.82+.36*mix(.5,noise(x*24.),smoothstep(22.,3.,far))); }
  rock*=.8+.4*smoothstep(.35,.65,noise(vec2(b.x*5.+n1*3.,x.x*.4)));
  rock=mix(rock,vec3(.09,.12,.05),smoothstep(.9,.1,b.x+n1-.5)*smoothstep(-1.2,0.,b.x)*.65);
  return mix(sand,rock,smoothstep(.25,.75,b.w+(n2-.5)*.3));
}
vec3 bump(vec2 x,vec3 n,float k,float f){
  float a=fbm(x*f),e=.12/f*3.;
  return normalize(n+k*vec3(a-fbm(x*f+vec2(e*f,0.)),0.,a-fbm(x*f+vec2(0.,e*f))));
}
float lace(vec2 x,float f,float dist){ // thick foam that thins out into a net
  if(f<.01)return 0.;
  vec2 w=vec2(fbm(x*1.3),fbm(x*1.3+9.))*.9;
  vec2 w2=w+vec2(noise(x*4.1),noise(x*4.1+5.))*.35;
  float c=min(cells(x*1.7+w2*1.6),cells(x*4.3+w2*2.4)+.05);
  c=mix(c,.22,smoothstep(25.,90.,dist));
  float t=f*f*.75+f*.18;
  return smoothstep(t+.10,t-.06,c)*smoothstep(0.,.14,f);
}`;

  const SKY_VS = `#version 300 es
in vec2 aPos; out vec2 vP;
void main(){vP=aPos*2.-1.;gl_Position=vec4(vP,.99999,1.);}`;
  const SKY_FS = `#version 300 es
precision highp float;
in vec2 vP; out vec4 o;
uniform vec3 uR,uU,uF,uReal; uniform vec2 uTan; uniform mat3 uEq; uniform sampler2D uMW; uniform float uMoonR,uFaint;
${SKY}
void main(){
  vec3 d=normalize(uF+uR*vP.x*uTan.x+uU*vP.y*uTan.y);
  vec3 c=sky(d);
  float s=dot(d,uSun);
  if(uNight>.5){
    vec3 q=uEq*d; vec2 mw=vec2(atan(q.y,q.x)/6.28318+.5,.5-asin(clamp(q.z,-1.,1.))/3.14159);
    float band=textureLod(uMW,mw,0.).r; // the Milky Way's real outline, with invented fine grain
    vec2 gp=q.xy/(1.2+abs(q.z))*9.+q.z*5.;
    c+=vec3(.105,.108,.135)*band*(.45+1.1*fbm(gp))*uFaint*smoothstep(.02,.45,d.y);
    if(uMoonR>0.&&s>.9){
      vec3 e=normalize(cross(uSun,vec3(0.,1.,0.))),t=cross(e,uSun);
      vec2 m=vec2(dot(d,e),dot(d,t))/uMoonR; float r=dot(m,m);
      if(r<1.1){ // a ball lit by the Sun, so the phase and its tilt come out by themselves
        vec3 n=e*m.x+t*m.y-uSun*sqrt(max(0.,1.-r));
        float lit=smoothstep(-.03,.16,dot(n,uReal)),sea=fbm(m*1.7+4.);
        vec3 face=vec3(1.05,1.0,.92)*mix(.55,1.,smoothstep(.35,.6,sea))*(.05+.98*lit);
        c=mix(c,max(c,face),smoothstep(1.,.88,r));
      }
    }
  } else c+=uSunCol*6.*smoothstep(.99990,.99996,s);
  if(d.y>.005){
    float m=cloud(d)*(uNight>.5?.3:.55);
    vec3 lit=mix(uHor,uSunCol*.55+uHor*.5,.45+.4*pow(max(s,0.),4.));
    c=mix(c,lit,m);
  }
  o=vec4(tone(c),1.);
}`;

  const SEA_VS = `#version 300 es
precision highp float;
in vec2 aPos;
uniform mat4 uVP; uniform vec3 uCam; uniform float uYaw,uSpan,uRows;
uniform sampler2D uD0,uD1,uS; uniform vec3 uL;
uniform float uPatch,uSplash; uniform vec2 uShift;
uniform float uShore; uniform vec4 uTr[6]; uniform sampler2D uB,uQ0;
out vec2 vX; out vec3 vW; out float vH;
void main(){
  float a=uYaw+(aPos.x-.5)*uSpan;
  float r=.3*pow(30000.,aPos.y);
  vec2 x=uCam.xz-uShift+vec2(sin(a),-cos(a))*r;
  float cell=r*.024;
  vec4 d0=textureLod(uD0,x/uL.x+.5/128.,log2(max(1.,cell*128./uL.x)));
  vec4 d1=textureLod(uD1,x/uL.y+.5/128.,log2(max(1.,cell*128./uL.y)));
  float swe=uShore*smoothstep(-57.,-46.,x.y),near=uShore*smoothstep(-300.,-60.,x.y);
  vec3 p=vec3(x.x,0.,x.y)+(d0.xyz*smoothstep(9000.,1500.,r)*(1.-near)+d1.xyz*smoothstep(500.,80.,r)*(1.-.6*near))*(1.-swe);
  if(uSplash>.5){
    float w=smoothstep(uPatch*.48,uPatch*.4,length(x));
    p.y+=w*textureLod(uS,x/uPatch+.5+.5/256.,0.).x;
  }
  if(near>0.){
    float t=0.; for(int i=0;i<6;i++)t+=uTr[i].w*cos(dot(uTr[i].xy,x)+uTr[i].z);
    p.y+=t*near*(1.-swe)+swe*textureLod(uQ0,vec2(x.x/96.+.5,(x.y+60.)/64.),0.).x;
    if(x.y>3.6)p.y=-9.;
  }
  vX=x;vW=p;vH=p.y;
  gl_Position=uVP*vec4(p,1.);
}`;

  const SEA_FS = `#version 300 es
precision highp float;
in vec2 vX; in vec3 vW; in float vH; out vec4 o;
uniform vec3 uCam,uL,uVar,uDeep,uScat; uniform float uHs,uPatch,uSplash;
uniform sampler2D uD0,uD1,uN0,uN1,uN2,uS; uniform vec4 uTr[6];
${SKY}
${LAND}
float keep(float L){ // share of a band's slope that still survives at this pixel size
  vec2 f=fwidth(vX)*128./L; return 1./(1.+.12*dot(f,f));
}
void main(){
  vec3 V=uCam-vW; float dist=length(V); V/=dist;
  vec2 u0=vX/uL.x+.5/128.,u1=vX/uL.y+.5/128.,u2=vX/uL.z+.5/128.;
  vec3 kp=vec3(keep(uL.x),keep(uL.y),keep(uL.z));
  float swe=uShore*smoothstep(-57.,-46.,vX.y),near=uShore*smoothstep(-300.,-60.,vX.y),depth=50.,edge=1.;
  vec4 q0=vec4(0.),q1=vec4(0.),bd=vec4(0.);
  if(swe>0.){
    q0=texture(uQ0,quv(vX));q1=texture(uQ1,quv(vX));bd=bed(vX);
    depth=mix(50.,vW.y-bd.x,swe); if(depth<.0)discard;
    edge=smoothstep(.0,.07,depth);
  }
  float thin=mix(1.,smoothstep(0.,1.2,depth),swe);
  vec2 s=texture(uN0,u0).xy*(1.-near)*(1.-swe)+texture(uN1,u1).xy*(1.-.6*near)*(1.-.5*swe)*thin+texture(uN2,u2).xy*smoothstep(260.,20.,dist)*(.25+.75*thin);
  float foam=(texture(uD0,u0).a*(1.-near)+texture(uD1,u1).a*(1.-.6*near))*(1.-swe);
  if(near>0.){
    vec2 g=vec2(0.); for(int i=0;i<6;i++)g-=uTr[i].xy*uTr[i].w*sin(dot(uTr[i].xy,vX)+uTr[i].z);
    s+=g*near*(1.-swe)+q1.xy*swe*smoothstep(.0,.2,depth);
  }
  float sf=0.;
  if(uSplash>.5){
    float w=smoothstep(uPatch*.48,uPatch*.4,length(vX));
    vec4 t=texture(uS,vX/uPatch+.5+.5/256.);
    s+=t.yz*w; sf=t.w*w;
  }
  float lost=dot(uVar,1.-kp);
  float sig2=.0012+lost;
  vec3 N=normalize(vec3(-s.x,1.,-s.y));
  float nv=dot(N,V); if(nv<.03){N=normalize(N+V*(.03-nv));nv=.03;}
  float sig=sqrt(sig2);
  float F=.02+.98*pow(1.-nv,5.*exp(-2.69*sig))/(1.+22.7*pow(sig,1.5));
  vec3 R=reflect(-V,N); R.y=abs(R.y)+sig*.35; R=normalize(R);
  vec3 refl=sky(R);

  // Light coming back out of the water, strongest through thin, tall crests.
  float day=clamp(dot(uSunCol,vec3(.3)),0.,1.);
  float crest=clamp(vH/max(uHs,.25)*.7+.25,0.,1.4);
  float toSun=pow(max(dot(uSun.xz/max(length(uSun.xz),.01),-normalize(V.xz)),0.),3.);
  vec3 body=uDeep*(uHor*.55+uZen*.6+uSunCol*.25*max(uSun.y,0.));
  body+=uScat*(uSunCol*.10+uHor*.08)*crest*(.45+1.1*toSun)*(1.-N.y*.35);
  body+=uScat*uHor*.16*(1.-nv)*crest;
  if(near>0.){ // clear shallow water: the bottom shows, tinted by the path of light through it
    vec2 rx=vX-N.xz*min(depth,1.5)*.6; vec4 rb=bed(rx); float dp=max(vW.y-rb.x,0.);
    vec3 gn=normalize(vec3(-rb.y,1.,-rb.z)),alb=landColor(rx,rb,dist);
    float caust=pow(1.-abs(2.*noise(rx*1.6+s*2.+uTime*.35)-1.),4.)*smoothstep(0.,.5,depth)*exp(-depth*.5);
    vec3 g=alb*landLight(gn)*(mix(1.,.62,smoothstep(0.,.04,depth))+caust*.5);
    vec3 T=exp(-dp*(1.+.6/max(nv,.25))*vec3(.52,.16,.14));
    vec3 tint=vec3(.05,.23,.25)*(uHor*.7+uZen*.4+uSunCol*.10);
    tint+=uScat*(uSunCol*.10+uHor*.10)*clamp(vH*.9,0.,1.2)*(.4+toSun);
    tint=mix(tint,body,smoothstep(3.,30.,dp));
    body=mix(body,g*T+tint*(1.-T),smoothstep(0.,.3,near)); F*=edge*.9+.1*edge;
  }
  vec3 c=mix(body,refl,F);

  vec3 H=normalize(V+uSun); float ch=max(dot(H,N),.05), t2=(1.-ch*ch)/(ch*ch);
  float D=exp(-t2/sig2)/(3.1416*sig2*ch*ch*ch*ch);
  float FH=.02+.98*pow(1.-max(dot(H,V),0.),5.);
  c+=uSunCol*min(D*FH/(4.*max(nv,.12)),mix(14.,5.,uNight))*smoothstep(-.02,.06,uSun.y)*edge;

  float tex=fbm(vX*2.3)*.6+fbm(vX*9.+3.)*.4;
  tex=mix(.5,tex,1./(1.+dist*.012));
  float cov=smoothstep(1.-clamp(foam*.7,0.,.72),1.25-clamp(foam*.7,0.,.72),tex+.28);
  cov*=smoothstep(0.,.12,foam);
  cov=max(cov*.9,smoothstep(1.-sf*.85,1.3-sf*.85,tex+.34)*.95*smoothstep(0.,.1,sf));
  if(swe>0.)cov=max(cov*(1.-swe),lace(vX-q0.yz*.12,q0.w,dist)*swe*smoothstep(0.,.03,depth));
  vec3 fc=(uHor*.5+uZen*.35+uSunCol*.5*max(dot(N,uSun),0.)+.02)*.95;
  c=mix(c,fc,cov);

  vec3 hz=sky(normalize(vec3(-V.x,.004,-V.z)));
  c=mix(c,hz,1.-exp(-pow(dist/3400.,1.5)));
  o=vec4(tone(c),1.);
}`;

  const LAND_VS = `#version 300 es
precision highp float;
in vec2 aPos;
uniform mat4 uVP; uniform vec3 uCam; uniform float uYaw,uSpan; uniform sampler2D uB;
out vec2 vX; out float vY;
void main(){
  float a=uYaw+(aPos.x-.5)*uSpan,r=.3*pow(30000.,aPos.y);
  vec2 x=uCam.xz+vec2(sin(a),-cos(a))*r;
  vY=textureLod(uB,vec2(x.x/96.+.5,(x.y+64.)/128.),0.).x-smoothstep(-60.,-420.,x.y)*40.;
  vX=x; gl_Position=uVP*vec4(x.x,vY,x.y,1.);
}`;
  const LAND_FS = `#version 300 es
precision highp float;
in vec2 vX; in float vY; out vec4 o;
uniform vec3 uCam;
${SKY}
${LAND}
void main(){
  if(vX.y<-420.)discard;
  vec3 V=uCam-vec3(vX.x,vY,vX.y); float dist=length(V); V/=dist;
  vec4 b=bed(vX); float fine=smoothstep(60.,8.,dist);
  vec3 n=normalize(vec3(-b.y,1.,-b.z));
  n=bump(vX,n,mix(.35,1.5,b.w)*(.3+.7*fine),mix(3.,2.2,b.w));
  if(b.w>.1)n=bump(vX+5.,n,1.1*b.w*fine,7.);
  float wet=texture(uQ1,quv(vX)).z*smoothstep(3.6,.5,vX.y);
  wet=max(wet,b.w*smoothstep(1.9,.7,vY+noise(vX*1.3)*.9)); wet=clamp(wet,0.,1.);
  vec3 alb=landColor(vX,b,dist)*mix(1.,.45,wet);
  float ao=mix(1.,.55+.45*smoothstep(-.6,.8,n.y),b.w);
  vec3 c=alb*landLight(n)*ao;
  vec3 wn=normalize(mix(n,vec3(-b.y,1.,-b.z),.75*(1.-b.w)*wet)); // a film of water smooths the sand
  float nv=max(dot(wn,V),.05),F=(.02+.98*pow(1.-nv,5.))*smoothstep(.25,.9,wet)*mix(.9,.45,b.w);
  vec3 R=reflect(-V,wn);R.y=abs(R.y);c=mix(c,sky(R),F);
  float sp=pow(max(dot(wn,normalize(V+uSun)),0.),mix(260.,60.,b.w));
  c+=uSunCol*sp*wet*mix(.9,.45,b.w)*smoothstep(-.02,.06,uSun.y);
  c=mix(c,sky(normalize(vec3(-V.x,.004,-V.z))),1.-exp(-pow(dist/1500.,1.3)));
  o=vec4(tone(c),1.);
}`;

  // One point per catalogue star. Position comes from the sky matrix for the chosen
  // moment and place, colour from the star's B-V index, size and glow from magnitude.
  const STAR_VS = `#version 300 es
precision highp float;
in vec4 aS; in vec2 aC;
uniform mat4 uVP; uniform vec3 uCam; uniform mat3 uSkyM; uniform float uH,uMoonR,uFaint;
out vec3 vC; out float vR;
${SKY.split('vec3 tone(')[0]}
void main(){
  vec3 d=uSkyM*aS.xyz;
  d=normalize(d+vec3(0.,.00029/(max(d.y,0.)+.04),0.)); // refraction lifts stars near the horizon
  gl_Position=uVP*vec4(uCam+d*5000.,1.); gl_Position.z=gl_Position.w*.99998;
  float planet=step(5.,aC.x),bv=planet>.5?aC.x-10.:aC.x;
  float mag=aS.w+.13*(1./(max(d.y,0.)+.04)-1.)*step(0.,d.y); // more air in the way, fainter
  float lim=mix(4.3,6.6,uFaint),a=clamp(1.5*pow(10.,-.13*(mag-1.6)),0.,2.2)*(1.-smoothstep(lim-1.,lim+.4,mag));
  float w=(1.-planet)*mix(.45,.08,smoothstep(0.,.7,d.y));
  a*=1.-w+w*sin(uTime*(5.+4.*aC.y)+aC.y*90.);
  a*=1.-.9*cloud(vec3(d.x,max(d.y,.001),d.z));
  if(d.y<-.002||(uMoonR>0.&&dot(d,uSun)>cos(uMoonR)))a=0.;
  vec3 blue=vec3(.66,.79,1.15),white=vec3(1.,.98,.96),red=vec3(1.18,.72,.45);
  vC=(bv<.45?mix(blue,white,clamp((bv+.25)/.7,0.,1.)):mix(white,red,clamp((bv-.45)/1.25,0.,1.)))*a;
  vR=1.; gl_PointSize=a<=.01?0.:max(uH/700.*clamp(3.4+1.7*(3.2-mag),3.,14.),2.4);
  if(a<=.01)gl_Position=vec4(2.,2.,2.,1.);
}`;
  const STAR_FS = `#version 300 es
precision highp float;
in vec3 vC; in float vR; out vec4 o;
void main(){vec2 p=gl_PointCoord*2.-1.;float r=dot(p,p);if(r>1.)discard;
  o=vec4(vC*(exp(-r*6.)+.2*(1.-r)*(1.-r)),1.);}`;

  // The wave tank, seen from the side in front of the ordinary sky.
  const TANK_FS = `#version 300 es
precision highp float;
in vec2 vP; out vec4 o;
uniform vec4 uView; uniform float uPaddle,uRes; uniform sampler2D uT;
${SKY}
void main(){
  vec2 p=uView.xy+vP*uView.zw; float px=2.*uView.w/uRes;
  float bed=max(0.,(p.x-8.)/6.);
  vec3 lamp=(uHor*.75+uZen*.6+uSunCol*.22)*(1.+1.6*uNight);
  vec4 c=vec4(0.);
  vec4 t=texture(uT,p/vec2(24.,5.)); float edge=max(.10,px*7.);
  float in_=step(uPaddle,p.x)*step(p.x,24.);
  float w=smoothstep(.42-edge,.42+edge,t.x)*in_;
  if(w>0.){
    float dn=max(0.,2.1-p.y),foam=t.y/max(t.x,.01);
    vec3 deep=vec3(.02,.13,.19),clear=vec3(.12,.50,.52);
    vec3 col=mix(clear*.8,deep,1.-exp(-dn*1.3))*lamp*1.25;
    float ray=noise(vec2(p.x*1.4+p.y*.8+uTime*.12,uTime*.15+p.y*.3))*noise(vec2(p.x*3.1+p.y*1.5-uTime*.2,4.));
    col+=clear*uSunCol*.10*ray*exp(-dn*.9);
    vec2 g=vec2(dFdx(t.x),dFdy(t.x))/px;
    col+=(uHor*.5+uSunCol*.18)*smoothstep(.72,.45,t.x)*smoothstep(.0,.25,p.y-bed); // bright line of the surface
    float bub=smoothstep(.10,.75,foam*(.55+.9*noise(p*9.+uTime*.3)));
    col=mix(col,(uHor*.75+uZen*.3+uSunCol*.28)*(.82+.25*noise(p*22.)),bub*.93);
    c=vec4(col,w*mix(.93,1.,bub));
  }
  if(p.y<bed){
    float d=bed-p.y,n=fbm(p*2.2),k=noise(p*42.);
    vec3 sand=mix(vec3(.46,.35,.22),vec3(.72,.57,.38),n)*(.78+.34*k);
    sand*=mix(1.,.42,smoothstep(0.,3.2,d))*(1.-.10*smoothstep(.45,.55,noise(vec2(p.x*.4,d*3.+n*1.5))));
    float under=smoothstep(2.3,1.6,bed);
    sand*=mix(vec3(1.),vec3(.42,.66,.68),under*exp(-d*.7));
    c=mix(c,vec4(sand*lamp*1.15,1.),smoothstep(0.,px*1.5,d));
  }
  if(p.x<uPaddle){ // the paddle that makes the waves
    float e=uPaddle-p.x; vec3 m=vec3(.30,.34,.37)*lamp*(e<.12?1.5:.8+.15*step(.5,fract(p.y*1.25)));
    if(p.y<4.&&p.y>0.)c=vec4(m,1.);
  }
  if(c.a<=0.)discard;
  o=vec4(tone(c.rgb),c.a);
}`;

  const DROP_VS = `#version 300 es
in vec4 aP; in vec2 aQ; uniform mat4 uVP; uniform float uPx; out float vA,vM;
void main(){gl_Position=uVP*vec4(aP.xyz,1.);gl_PointSize=clamp(aP.w*uPx/gl_Position.w,1.2,260.);vA=aQ.x;vM=aQ.y;}`;
  const DROP_FS = `#version 300 es
precision highp float;
in float vA,vM; out vec4 o;
${SKY}
void main(){
  vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.)discard;
  vec3 c; float a;
  if(vM>.5){ a=vA*(1.-r)*(1.-r)*(.55+.9*noise(gl_PointCoord*5.+vA*40.)); c=uHor*1.0+uSunCol*.36; }
  else {
    float z=sqrt(1.-r); vec3 n=vec3(p.x,-p.y,z);
    c=mix(uHor*.6+uZen*.5,uHor*1.1+uSunCol*.25,smoothstep(-.6,.9,n.y));
    c+=uSunCol*1.6*pow(max(dot(n,normalize(vec3(.3,.75,.6))),0.),40.);
    a=vA*smoothstep(1.,.3,r)*.75;
  }
  o=vec4(tone(c),a);
}`;

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u, a: name => gl.getAttribLocation(p, name) };
  }

  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  // Palette by sun height in degrees: zenith, horizon, sunlight, glow round the sun.
  const LIGHT = [
    [-8, [.006, .012, .035], [.02, .035, .075], [0, 0, 0], [.03, .03, .05]],
    [-1, [.035, .07, .17], [.30, .20, .20], [.12, .04, .02], [.75, .28, .10]],
    [4, [.08, .17, .36], [.60, .38, .27], [1.9, .82, .32], [1.05, .42, .12]],
    [14, [.07, .21, .50], [.48, .57, .66], [2.6, 1.95, 1.3], [.5, .34, .2]],
    [35, [.06, .22, .58], [.45, .63, .80], [3.0, 2.7, 2.3], [.25, .24, .2]],
    [90, [.05, .21, .60], [.46, .65, .84], [3.2, 3.0, 2.7], [.2, .2, .18]]
  ];
  function lightAt(e) {
    let i = 0; while (i < LIGHT.length - 2 && e > LIGHT[i + 1][0]) i++;
    const a = LIGHT[i], b = LIGHT[i + 1], t = Math.max(0, Math.min(1, (e - a[0]) / (b[0] - a[0])));
    return [1, 2, 3, 4].map(j => mix(a[j], b[j], t));
  }

  // Night light: zenith, horizon, moonlight, glow round the Moon. Starlight alone is
  // kept a little brighter than the eye would see it, so the water stays visible.
  function nightLight(sky) {
    const up = Math.max(0, Math.min(1, (sky.moon[1] + 0.02) / 0.25)), k = up * Math.pow(sky.lit, 1.3), low = 1 - Math.min(1, Math.max(0, sky.moon[1]) / 0.35);
    const amb = 0.95 + 0.25 * k;
    return [[.006 * amb, .011 * amb, .030 * amb], [.020 * amb, .034 * amb, .066 * amb],
      [(.52 + .16 * low) * k, .60 * k, (.74 - .30 * low) * k], [.055 * k, .065 * k, .095 * k], k];
  }

  class Renderer {
    constructor(canvas, maxDrops) {
      const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL2 is not available');
      this.canvas = canvas; this.scale = 1;
      this.mips = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
      this.sky = program(gl, SKY_VS, SKY_FS);
      this.sea = program(gl, SEA_VS, SEA_FS);
      this.land = program(gl, LAND_VS, LAND_FS);
      this.drop = program(gl, DROP_VS, DROP_FS);
      this.tank = program(gl, SKY_VS.replace('.99999', '.5'), TANK_FS);
      this.star = program(gl, STAR_VS, STAR_FS);

      const C = 300, R = 420, v = new Float32Array((C + 1) * (R + 1) * 2), ix = new Uint32Array(C * R * 6);
      for (let j = 0, o = 0; j <= R; j++) for (let i = 0; i <= C; i++) { v[o++] = i / C; v[o++] = j / R; }
      for (let j = 0, o = 0; j < R; j++) for (let i = 0; i < C; i++) {
        const a = j * (C + 1) + i, b = a + C + 1;
        ix[o++] = a; ix[o++] = b; ix[o++] = a + 1; ix[o++] = a + 1; ix[o++] = b; ix[o++] = b + 1;
      }
      this.count = ix.length;
      this.seaVAO = this.vao(this.sea, v, [['aPos', 2, 0, 0]], ix);
      this.landVAO = this.vao(this.land, v, [['aPos', 2, 0, 0]], ix);
      this.skyVAO = this.vao(this.sky, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), [['aPos', 2, 0, 0]]);
      this.dropData = new Float32Array(maxDrops * 6);
      this.dropVAO = this.vao(this.drop, this.dropData, [['aP', 4, 24, 0], ['aQ', 2, 24, 16]]);
      this.dropBuf = this.lastBuf;

      const raw = atob(SkyData.stars), n = SkyData.count, st = new Float32Array((n + 5) * 6), D = Math.PI / 180;
      const by = i => raw.charCodeAt(i), dv = new DataView(Uint8Array.from({ length: raw.length }, (_, i) => by(i)).buffer);
      for (let i = 0; i < n; i++) {
        const v = Astro.dirOf(dv.getUint16(i * 6, true) / 65536 * 360, dv.getInt16(i * 6 + 2, true) / 32767 * 90);
        st.set([v[0], v[1], v[2], by(i * 6 + 4) / 25 - 2, by(i * 6 + 5) / 80 - 0.5, (i * 0.618034) % 1], i * 6);
      }
      this.starCount = n + 5; this.starFixed = n;
      this.starVAO = this.vao(this.star, st, [['aS', 4, 24, 0], ['aC', 2, 24, 16]]); this.starBuf = this.lastBuf;

      this.tex = {};
      for (const k of ['uD0', 'uD1', 'uN0', 'uN1', 'uN2']) this.tex[k] = this.texture(128, gl.REPEAT, this.mips);
      this.tex.uS = this.texture(256, gl.CLAMP_TO_EDGE, false);
      const mw = gl.createTexture(), pic = new Image(); this.tex.uMW = { t: mw };
      gl.bindTexture(gl.TEXTURE_2D, mw); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const mode = { WRAP_S: gl.REPEAT, WRAP_T: gl.CLAMP_TO_EDGE, MIN_FILTER: gl.LINEAR, MAG_FILTER: gl.LINEAR };
      for (const k in mode) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], mode[k]);
      pic.onload = () => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mw); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic); };
      pic.src = SkyData.milkyWay;
      this.tex.uT = this.texture(480, gl.CLAMP_TO_EDGE, false, 100);
      this.tex.uB = this.texture(512, gl.REPEAT, this.mips, 768, gl.CLAMP_TO_EDGE);
      this.tex.uQ0 = this.texture(192, gl.REPEAT, false, 128, gl.CLAMP_TO_EDGE);
      this.tex.uQ1 = this.texture(192, gl.REPEAT, false, 128, gl.CLAMP_TO_EDGE);
    }
    vao(prog, data, attrs, index) {
      const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const b = this.lastBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, index ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
      for (const [n, s, st, off] of attrs) {
        const l = prog.a(n); if (l < 0) continue;
        gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, gl.FLOAT, false, st, off);
      }
      if (index) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); }
      gl.bindVertexArray(null); return vao;
    }
    texture(n, wrap, mips, m = n, wrapT = wrap) {
      const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(n, m))) + 1 : 1, gl.RGBA16F, n, m);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      const an = mips && gl.getExtension('EXT_texture_filter_anisotropic');
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      return { t, n, m, mips };
    }
    upload(name, data) {
      const gl = this.gl, x = this.tex[name]; gl.bindTexture(gl.TEXTURE_2D, x.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x.n, x.m, gl.RGBA, gl.FLOAT, data);
      if (x.mips) gl.generateMipmap(gl.TEXTURE_2D);
    }
    resize() {
      const c = this.canvas, d = Math.min(window.devicePixelRatio || 1, 2) * this.scale;
      const w = Math.max(1, Math.round(c.clientWidth * d)), h = Math.max(1, Math.round(c.clientHeight * d));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    }

    // cam: { pos, yaw, pitch, fov }
    camera(cam) {
      const asp = this.canvas.width / this.canvas.height, cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
      const F = [sy * cp, sp, -cy * cp], R = [cy, 0, sy], U = [-sy * sp, cp, cy * sp];
      const ty = Math.tan(cam.fov / 2), tx = ty * asp, n = 0.2, f = 14000, p = cam.pos;
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const A = (f + n) / (n - f), B = 2 * f * n / (n - f), rd = -dot(R, p), ud = -dot(U, p), fd = dot(F, p);
      const vp = new Float32Array([
        R[0] / tx, U[0] / ty, -F[0] * A, F[0], R[1] / tx, U[1] / ty, -F[1] * A, F[1],
        R[2] / tx, U[2] / ty, -F[2] * A, F[2], rd / tx, ud / ty, fd * A + B, -fd]);
      return { F, R, U, tx, ty, vp };
    }

    draw(sea, cam, p, time, drops, shore, tank) {
      const gl = this.gl, m = this.camera(cam);
      if (tank) this.upload('uT', tank.map); else sea.cascades.forEach((c, i) => { if (i < 2) this.upload('uD' + i, c.disp); this.upload('uN' + i, c.slope); });
      const sp = !tank && sea.splash.active; if (sp) this.upload('uS', sea.splash.tex);

      if (shore) {
        if (shore.bedDirty) { this.upload('uB', shore.bed); shore.bedDirty = false; }
        this.upload('uQ0', shore.t0); this.upload('uQ1', shore.t1);
      }
      // By night the light is the real Moon, when it is up.
      const N = p.night ? p.sky : null, el = p.sun * Math.PI / 180, az = 0.22, L = N ? nightLight(N) : lightAt(p.sun);
      const sun = N ? N.moon : [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
      let dusk = [0, 0, 0, 0], faint = 0;
      const MOON = 0.0113; // 2.5 times its true size, so that the phase can be read
      if (N) {
        const low = Math.asin(N.sun[1]) * 57.2958, l = Math.hypot(N.sun[0], N.sun[2]) || 1, w = Math.max(0, Math.min(1, (Math.min(low, -5) + 17) / 12));
        dusk = [N.sun[0] / l, N.sun[2] / l, Math.max(0, Math.min(1, (low + 13) / 7)), w * w];
        faint = Math.max(0, 1 - 0.75 * L[4] - 0.8 * w * w);
      }
      const common = g => {
        gl.useProgram(g.p); const u = g.u;
        gl.uniform3fv(u.uSun, sun); gl.uniform3fv(u.uZen, L[0]); gl.uniform3fv(u.uHor, L[1]);
        gl.uniform3fv(u.uSunCol, L[2]); gl.uniform3fv(u.uGlow, L[3]); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uNight, p.night ? 1 : 0); gl.uniform4fv(u.uDusk, dusk);
        gl.uniform1f(u.uFaint, faint); gl.uniform1f(u.uMoonR, N && N.moon[1] > -0.02 ? MOON : 0);
        gl.uniform1f(u.uShore, shore ? 1 : 0);
        return u;
      };
      const bind = u => {
        let unit = 0;
        for (const k in this.tex) if (u[k]) {
          gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.tex[k].t); gl.uniform1i(u[k], unit++);
        }
        gl.activeTexture(gl.TEXTURE0);
      };
      const tr = new Float32Array(24);
      if (shore) shore.train.forEach((t, i) => tr.set([t.kx, t.kz, t.ph, t.a], i * 4));
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);

      let u;
      if (!tank) {
      u = common(this.sea);
      gl.uniformMatrix4fv(u.uVP, false, m.vp); gl.uniform3fv(u.uCam, cam.pos);
      gl.uniform1f(u.uYaw, cam.yaw);
      // Keep the fine part of the mesh under the camera even when big waves carry it sideways.
      gl.uniform2f(u.uShift, shore ? 0 : sea.cascades[0].disp[0], shore ? 0 : sea.cascades[0].disp[2]);
      const half = Math.atan(m.tx / Math.max(0.35, Math.cos(cam.pitch) - m.ty * Math.abs(Math.sin(cam.pitch))));
      const span = Math.min(6.283, half * 2 + 0.8);
      gl.uniform1f(u.uSpan, span);
      gl.uniform3f(u.uL, ...sea.cascades.map(c => c.size));
      gl.uniform3f(u.uVar, ...sea.cascades.map(c => c.slopeVar));
      gl.uniform1f(u.uHs, sea.Hs); gl.uniform1f(u.uPatch, sea.splash.size); gl.uniform1f(u.uSplash, sp ? 1 : 0);
      const sh = Math.exp(-p.depth / 14); // shallow water looks paler and greener
      gl.uniform3fv(u.uDeep, mix([.012, .055, .085], [.05, .30, .32], sh));
      gl.uniform3fv(u.uScat, mix([.10, .42, .42], [.20, .70, .62], sh));
      gl.uniform4fv(u['uTr[0]'], tr); bind(u);
      gl.bindVertexArray(this.seaVAO); gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);

      if (shore) {
        u = common(this.land);
        gl.uniformMatrix4fv(u.uVP, false, m.vp); gl.uniform3fv(u.uCam, cam.pos);
        gl.uniform1f(u.uYaw, cam.yaw); gl.uniform1f(u.uSpan, span); bind(u);
        gl.bindVertexArray(this.landVAO); gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
      }

      }
      u = common(this.sky);
      gl.uniform3fv(u.uR, m.R); gl.uniform3fv(u.uU, m.U); gl.uniform3fv(u.uF, m.F); gl.uniform2f(u.uTan, m.tx, m.ty);
      if (N) {
        const M = N.matrix; gl.uniform3fv(u.uReal, N.sun); bind(u);
        gl.uniformMatrix3fv(u.uEq, false, new Float32Array(M.flat())); // rows as columns: the inverse
      }
      gl.bindVertexArray(this.skyVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (N) {
        const M = N.matrix; u = common(this.star);
        gl.uniformMatrix4fv(u.uVP, false, m.vp); gl.uniform3fv(u.uCam, cam.pos); gl.uniform1f(u.uH, this.canvas.height);
        gl.uniformMatrix3fv(u.uSkyM, false, new Float32Array([0, 1, 2].flatMap(j => [M[0][j], M[1][j], M[2][j]])));
        gl.bindVertexArray(this.starVAO);
        if (this.skySeen !== N) {
          this.skySeen = N; gl.bindBuffer(gl.ARRAY_BUFFER, this.starBuf);
          const tint = { Mercury: 0.9, Venus: 0.7, Mars: 1.6, Jupiter: 0.8, Saturn: 1.0 };
          gl.bufferSubData(gl.ARRAY_BUFFER, this.starFixed * 24, new Float32Array(N.planets.flatMap(q => [...q.dir, q.mag, 10 + tint[q.name], 0])));
        }
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
        gl.drawArrays(gl.POINTS, 0, this.starCount); gl.depthMask(true); gl.disable(gl.BLEND);
      }

      const v = tank && tank.view;
      if (tank) {
        u = common(this.tank); bind(u); gl.uniform4f(u.uView, v.x, v.y, v.w, v.h); gl.uniform1f(u.uPaddle, tank.xp); gl.uniform1f(u.uRes, this.canvas.height);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(this.skyVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT);
      }
      if (drops > 0) {
        u = common(this.drop);
        gl.uniformMatrix4fv(u.uVP, false, v ? new Float32Array([1 / v.w, 0, 0, 0, 0, 1 / v.h, 0, 0, 0, 0, 0, 0, -v.x / v.w, -v.y / v.h, 0, 1]) : m.vp);
        gl.uniform1f(u.uPx, v ? this.canvas.height / v.h / 2 : this.canvas.height / m.ty / 2);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        gl.bindVertexArray(this.dropVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.dropBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dropData, 0, drops * 6);
        gl.drawArrays(gl.POINTS, 0, drops); gl.depthMask(true);
      }
      gl.bindVertexArray(null);
    }
  }
  window.SeaRenderer = Renderer;
})();
