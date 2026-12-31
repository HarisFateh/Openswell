/* Openswell renderer. Plain WebGL2, no libraries. */
(function () {
  'use strict';

  const SKY = `
uniform vec3 uSun, uSunCol, uZen, uHor, uGlow;
uniform float uTime;
vec3 sky(vec3 d){
  float y=max(d.y,0.);
  float s=max(dot(d,uSun),0.);
  vec3 c=mix(uHor,uZen,1.-exp(-y*3.6));
  c+=uGlow*(pow(s,6.)*.32+pow(s,48.)*.5)*exp(-y*1.6);
  return c;
}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
vec3 tone(vec3 c){
  c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  return pow(clamp(c,0.,1.),vec3(1./2.2))+(hash(gl_FragCoord.xy)-.5)/200.;
}`;

  const SKY_VS = `#version 300 es
in vec2 aPos; out vec2 vP;
void main(){vP=aPos*2.-1.;gl_Position=vec4(vP,.99999,1.);}`;
  const SKY_FS = `#version 300 es
precision highp float;
in vec2 vP; out vec4 o;
uniform vec3 uR,uU,uF; uniform vec2 uTan;
${SKY}
void main(){
  vec3 d=normalize(uF+uR*vP.x*uTan.x+uU*vP.y*uTan.y);
  vec3 c=sky(d);
  float s=dot(d,uSun);
  c+=uSunCol*6.*smoothstep(.99990,.99996,s);
  if(d.y>.005){
    vec2 q=d.xz/(d.y+.12);
    float m=smoothstep(.5,.85,fbm(q*vec2(.55,1.1)+uTime*.004));
    m*=smoothstep(.01,.22,d.y)*.55;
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
out vec2 vX; out vec3 vW; out float vH;
void main(){
  float a=uYaw+(aPos.x-.5)*uSpan;
  float r=.3*pow(30000.,aPos.y);
  vec2 x=uCam.xz-uShift+vec2(sin(a),-cos(a))*r;
  float cell=r*.024;
  vec4 d0=textureLod(uD0,x/uL.x+.5/128.,log2(max(1.,cell*128./uL.x)));
  vec4 d1=textureLod(uD1,x/uL.y+.5/128.,log2(max(1.,cell*128./uL.y)));
  vec3 p=vec3(x.x,0.,x.y)+d0.xyz*smoothstep(9000.,1500.,r)+d1.xyz*smoothstep(500.,80.,r);
  if(uSplash>.5){
    float w=smoothstep(uPatch*.48,uPatch*.4,length(x));
    p.y+=w*textureLod(uS,x/uPatch+.5+.5/256.,0.).x;
  }
  vX=x;vW=p;vH=p.y;
  gl_Position=uVP*vec4(p,1.);
}`;

  const SEA_FS = `#version 300 es
precision highp float;
in vec2 vX; in vec3 vW; in float vH; out vec4 o;
uniform vec3 uCam,uL,uVar,uDeep,uScat; uniform float uHs,uPatch,uSplash;
uniform sampler2D uD0,uD1,uD2,uN0,uN1,uN2,uS;
${SKY}
float keep(float L){ // share of a band's slope that still survives at this pixel size
  vec2 f=fwidth(vX)*128./L; return 1./(1.+.12*dot(f,f));
}
void main(){
  vec3 V=uCam-vW; float dist=length(V); V/=dist;
  vec2 u0=vX/uL.x+.5/128.,u1=vX/uL.y+.5/128.,u2=vX/uL.z+.5/128.;
  vec3 kp=vec3(keep(uL.x),keep(uL.y),keep(uL.z));
  vec2 s=texture(uN0,u0).xy+texture(uN1,u1).xy+texture(uN2,u2).xy*smoothstep(260.,20.,dist);
  float foam=texture(uD0,u0).a+texture(uD1,u1).a;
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
  vec3 c=mix(body,refl,F);

  vec3 H=normalize(V+uSun); float ch=max(dot(H,N),.05), t2=(1.-ch*ch)/(ch*ch);
  float D=exp(-t2/sig2)/(3.1416*sig2*ch*ch*ch*ch);
  float FH=.02+.98*pow(1.-max(dot(H,V),0.),5.);
  c+=uSunCol*min(D*FH/(4.*max(nv,.12)),14.)*smoothstep(-.02,.06,uSun.y);

  float tex=fbm(vX*2.3)*.6+fbm(vX*9.+3.)*.4;
  tex=mix(.5,tex,1./(1.+dist*.012));
  float cov=smoothstep(1.-clamp(foam*.7,0.,.72),1.25-clamp(foam*.7,0.,.72),tex+.28);
  cov*=smoothstep(0.,.12,foam);
  cov=max(cov*.9,smoothstep(1.-sf*.85,1.3-sf*.85,tex+.34)*.95*smoothstep(0.,.1,sf));
  vec3 fc=(uHor*.5+uZen*.35+uSunCol*.5*max(dot(N,uSun),0.)+.02)*.95;
  c=mix(c,fc,cov);

  vec3 hz=sky(normalize(vec3(-V.x,.004,-V.z)));
  c=mix(c,hz,1.-exp(-pow(dist/3400.,1.5)));
  o=vec4(tone(c),1.);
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
  if(vM>.5){ a=vA*(1.-r)*(1.-r); c=uHor*.8+uSunCol*.3; }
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

  class Renderer {
    constructor(canvas, maxDrops) {
      const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL2 is not available');
      this.canvas = canvas; this.scale = 1;
      this.mips = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
      this.sky = program(gl, SKY_VS, SKY_FS);
      this.sea = program(gl, SEA_VS, SEA_FS);
      this.drop = program(gl, DROP_VS, DROP_FS);

      const C = 300, R = 420, v = new Float32Array((C + 1) * (R + 1) * 2), ix = new Uint32Array(C * R * 6);
      for (let j = 0, o = 0; j <= R; j++) for (let i = 0; i <= C; i++) { v[o++] = i / C; v[o++] = j / R; }
      for (let j = 0, o = 0; j < R; j++) for (let i = 0; i < C; i++) {
        const a = j * (C + 1) + i, b = a + C + 1;
        ix[o++] = a; ix[o++] = b; ix[o++] = a + 1; ix[o++] = a + 1; ix[o++] = b; ix[o++] = b + 1;
      }
      this.count = ix.length;
      this.seaVAO = this.vao(this.sea, v, [['aPos', 2, 0, 0]], ix);
      this.skyVAO = this.vao(this.sky, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), [['aPos', 2, 0, 0]]);
      this.dropData = new Float32Array(maxDrops * 6);
      this.dropVAO = this.vao(this.drop, this.dropData, [['aP', 4, 24, 0], ['aQ', 2, 24, 16]]);
      this.dropBuf = this.lastBuf;

      this.tex = {};
      for (const k of ['uD0', 'uD1', 'uD2', 'uN0', 'uN1', 'uN2']) this.tex[k] = this.texture(128, gl.REPEAT, this.mips);
      this.tex.uS = this.texture(256, gl.CLAMP_TO_EDGE, false);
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
    texture(n, wrap, mips) {
      const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.log2(n) + 1 : 1, gl.RGBA16F, n, n);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      const an = mips && gl.getExtension('EXT_texture_filter_anisotropic');
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      return { t, n, mips };
    }
    upload(name, data) {
      const gl = this.gl, x = this.tex[name]; gl.bindTexture(gl.TEXTURE_2D, x.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x.n, x.n, gl.RGBA, gl.FLOAT, data);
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

    draw(sea, cam, p, time, drops) {
      const gl = this.gl, m = this.camera(cam);
      sea.cascades.forEach((c, i) => { if (i < 2) this.upload('uD' + i, c.disp); this.upload('uN' + i, c.slope); });
      const sp = sea.splash.active; if (sp) this.upload('uS', sea.splash.tex);

      const el = p.sun * Math.PI / 180, az = 0.22, L = lightAt(p.sun);
      const sun = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
      const common = g => {
        gl.useProgram(g.p); const u = g.u;
        gl.uniform3fv(u.uSun, sun); gl.uniform3fv(u.uZen, L[0]); gl.uniform3fv(u.uHor, L[1]);
        gl.uniform3fv(u.uSunCol, L[2]); gl.uniform3fv(u.uGlow, L[3]); gl.uniform1f(u.uTime, time);
        return u;
      };
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);

      let u = common(this.sea);
      gl.uniformMatrix4fv(u.uVP, false, m.vp); gl.uniform3fv(u.uCam, cam.pos);
      gl.uniform1f(u.uYaw, cam.yaw);
      // Keep the fine part of the mesh under the camera even when big waves carry it sideways.
      gl.uniform2f(u.uShift, sea.cascades[0].disp[0], sea.cascades[0].disp[2]);
      const half = Math.atan(m.tx / Math.max(0.35, Math.cos(cam.pitch) - m.ty * Math.abs(Math.sin(cam.pitch))));
      gl.uniform1f(u.uSpan, Math.min(6.283, half * 2 + 0.8));
      gl.uniform3f(u.uL, ...sea.cascades.map(c => c.size));
      gl.uniform3f(u.uVar, ...sea.cascades.map(c => c.slopeVar));
      gl.uniform1f(u.uHs, sea.Hs); gl.uniform1f(u.uPatch, sea.splash.size); gl.uniform1f(u.uSplash, sp ? 1 : 0);
      const sh = Math.exp(-p.depth / 14); // shallow water looks paler and greener
      gl.uniform3fv(u.uDeep, mix([.012, .055, .085], [.05, .30, .32], sh));
      gl.uniform3fv(u.uScat, mix([.10, .42, .42], [.20, .70, .62], sh));
      let unit = 0;
      for (const k in this.tex) if (u[k]) {
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.tex[k].t); gl.uniform1i(u[k], unit++);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(this.seaVAO); gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);

      u = common(this.sky);
      gl.uniform3fv(u.uR, m.R); gl.uniform3fv(u.uU, m.U); gl.uniform3fv(u.uF, m.F); gl.uniform2f(u.uTan, m.tx, m.ty);
      gl.bindVertexArray(this.skyVAO); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (drops > 0) {
        u = common(this.drop);
        gl.uniformMatrix4fv(u.uVP, false, m.vp); gl.uniform1f(u.uPx, this.canvas.height / m.ty / 2);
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
