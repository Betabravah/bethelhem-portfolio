/* Ink: a small Navier-Stokes fluid simulation on the page background.
   Stable-fluids method (advect, add vorticity, project). No dependencies. */
(function () {
  'use strict';
  var root = document.documentElement;
  var canvas = document.getElementById('fluid');
  function fail() { root.classList.add('no-fluid'); }
  if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches) { fail(); return; }

  var opts = { alpha: false, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false };
  var gl = canvas.getContext('webgl2', opts);
  var gl2 = !!gl;
  if (!gl) gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
  if (!gl) { fail(); return; }

  var texType, internal, filter;
  if (gl2) {
    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    texType = gl.HALF_FLOAT; internal = gl.RGBA16F; filter = gl.LINEAR;
  } else {
    var hf = gl.getExtension('OES_texture_half_float');
    if (!hf) { fail(); return; }
    texType = hf.HALF_FLOAT_OES; internal = gl.RGBA;
    filter = gl.getExtension('OES_texture_half_float_linear') ? gl.LINEAR : gl.NEAREST;
  }

  var SIM = 128, DYE = 640, PRESSURE_ITERS = 18, CURL = 10;
  var VEL_DISSIPATION = 0.9, DYE_DISSIPATION = 1.1;
  var BASE = [21 / 255, 18 / 255, 46 / 255];
  var PALETTE = [[0.96, 0.73, 0.23], [0.93, 0.31, 0.53], [0.14, 0.76, 0.69], [0.60, 0.53, 1.0]];

  var VERT = 'precision highp float;attribute vec2 aPosition;varying vec2 vUv;varying vec2 vL;varying vec2 vR;varying vec2 vT;varying vec2 vB;uniform vec2 texelSize;' +
    'void main(){vUv=aPosition*.5+.5;vL=vUv-vec2(texelSize.x,0.);vR=vUv+vec2(texelSize.x,0.);vT=vUv+vec2(0.,texelSize.y);vB=vUv-vec2(0.,texelSize.y);gl_Position=vec4(aPosition,0.,1.);}';
  var HEAD = 'precision highp float;precision highp sampler2D;varying vec2 vUv;varying vec2 vL;varying vec2 vR;varying vec2 vT;varying vec2 vB;';
  var FRAG = {
    splat: 'uniform sampler2D uTarget;uniform float aspect;uniform vec3 color;uniform vec2 point;uniform float radius;' +
      'void main(){vec2 p=vUv-point;p.x*=aspect;vec3 s=exp(-dot(p,p)/radius)*color;gl_FragColor=vec4(texture2D(uTarget,vUv).xyz+s,1.);}',
    advect: 'uniform sampler2D uVelocity;uniform sampler2D uSource;uniform vec2 texelSize;uniform float dt;uniform float dissipation;' +
      'void main(){vec2 c=vUv-dt*texture2D(uVelocity,vUv).xy*texelSize;gl_FragColor=texture2D(uSource,c)/(1.+dissipation*dt);}',
    divergence: 'uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).x;float R=texture2D(uVelocity,vR).x;float T=texture2D(uVelocity,vT).y;float B=texture2D(uVelocity,vB).y;' +
      'vec2 C=texture2D(uVelocity,vUv).xy;if(vL.x<0.)L=-C.x;if(vR.x>1.)R=-C.x;if(vT.y>1.)T=-C.y;if(vB.y<0.)B=-C.y;gl_FragColor=vec4(.5*(R-L+T-B),0.,0.,1.);}',
    curl: 'uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).y;float R=texture2D(uVelocity,vR).y;float T=texture2D(uVelocity,vT).x;float B=texture2D(uVelocity,vB).x;gl_FragColor=vec4(.5*(R-L-T+B),0.,0.,1.);}',
    vorticity: 'uniform sampler2D uVelocity;uniform sampler2D uCurl;uniform float curl;uniform float dt;' +
      'void main(){float L=texture2D(uCurl,vL).x;float R=texture2D(uCurl,vR).x;float T=texture2D(uCurl,vT).x;float B=texture2D(uCurl,vB).x;float C=texture2D(uCurl,vUv).x;' +
      'vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L));f/=length(f)+.0001;f*=curl*C;f.y*=-1.;vec2 v=texture2D(uVelocity,vUv).xy+f*dt;gl_FragColor=vec4(clamp(v,-1000.,1000.),0.,1.);}',
    pressure: 'uniform sampler2D uPressure;uniform sampler2D uDivergence;void main(){float L=texture2D(uPressure,vL).x;float R=texture2D(uPressure,vR).x;float T=texture2D(uPressure,vT).x;float B=texture2D(uPressure,vB).x;' +
      'float d=texture2D(uDivergence,vUv).x;gl_FragColor=vec4((L+R+B+T-d)*.25,0.,0.,1.);}',
    gradient: 'uniform sampler2D uPressure;uniform sampler2D uVelocity;void main(){float L=texture2D(uPressure,vL).x;float R=texture2D(uPressure,vR).x;float T=texture2D(uPressure,vT).x;float B=texture2D(uPressure,vB).x;' +
      'vec2 v=texture2D(uVelocity,vUv).xy-vec2(R-L,T-B);gl_FragColor=vec4(v,0.,1.);}',
    clear: 'uniform sampler2D uTexture;uniform float value;void main(){gl_FragColor=value*texture2D(uTexture,vUv);}',
    display: 'uniform sampler2D uTexture;uniform vec3 base;void main(){vec3 c=texture2D(uTexture,vUv).rgb;c=c/(1.+c*.6);gl_FragColor=vec4(base+c*.92,1.);}'
  };

  function shader(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var progs = {};
  try {
    var vs = shader(gl.VERTEX_SHADER, VERT);
    Object.keys(FRAG).forEach(function (k) {
      var p = gl.createProgram();
      gl.attachShader(p, vs); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, HEAD + FRAG[k]));
      gl.bindAttribLocation(p, 0, 'aPosition'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
      progs[k] = { p: p, u: u };
    });
  } catch (e) { fail(); return; }

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  function fbo(w, h) {
    gl.activeTexture(gl.TEXTURE0);
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, texType, null);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex: tex, fb: fb, w: w, h: h, ok: ok,
      attach: function (id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, tex); return id; } };
  }
  function pair(w, h) {
    var a = fbo(w, h), b = fbo(w, h);
    return { get read() { return a; }, get write() { return b; }, swap: function () { var t = a; a = b; b = t; }, w: w, h: h, ok: a.ok && b.ok };
  }
  function res(r) {
    var aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
    if (aspect < 1) aspect = 1 / aspect;
    var min = r, max = Math.round(r * aspect);
    return gl.drawingBufferWidth > gl.drawingBufferHeight ? [max, min] : [min, max];
  }

  var velocity, dye, pressure, divergence, curl;
  function size() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width === w && canvas.height === h) return false;
    canvas.width = w; canvas.height = h; return true;
  }
  function build() {
    var s = res(SIM), d = res(DYE);
    velocity = pair(s[0], s[1]); dye = pair(d[0], d[1]); pressure = pair(s[0], s[1]);
    divergence = fbo(s[0], s[1]); curl = fbo(s[0], s[1]);
    return velocity.ok && dye.ok;
  }
  size();
  if (!build()) { fail(); return; }

  function use(k) { gl.useProgram(progs[k].p); return progs[k].u; }
  function blit(target) {
    if (target) { gl.viewport(0, 0, target.w, target.h); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); }
    else { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }

  function splat(x, y, dx, dy, color, radius) {
    var u = use('splat');
    gl.uniform1i(u.uTarget, velocity.read.attach(0));
    gl.uniform1f(u.aspect, canvas.width / canvas.height);
    gl.uniform2f(u.point, x, y);
    gl.uniform3f(u.color, dx, dy, 0);
    gl.uniform1f(u.radius, radius);
    blit(velocity.write); velocity.swap();
    gl.uniform1i(u.uTarget, dye.read.attach(0));
    gl.uniform3f(u.color, color[0], color[1], color[2]);
    blit(dye.write); dye.swap();
  }

  function step(dt) {
    var u, ts = [1 / velocity.w, 1 / velocity.h];
    u = use('curl'); gl.uniform2f(u.texelSize, ts[0], ts[1]); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); blit(curl);
    u = use('vorticity'); gl.uniform2f(u.texelSize, ts[0], ts[1]); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); gl.uniform1i(u.uCurl, curl.attach(1));
    gl.uniform1f(u.curl, CURL); gl.uniform1f(u.dt, dt); blit(velocity.write); velocity.swap();
    u = use('divergence'); gl.uniform2f(u.texelSize, ts[0], ts[1]); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); blit(divergence);
    u = use('clear'); gl.uniform1i(u.uTexture, pressure.read.attach(0)); gl.uniform1f(u.value, 0.8); blit(pressure.write); pressure.swap();
    u = use('pressure'); gl.uniform2f(u.texelSize, ts[0], ts[1]); gl.uniform1i(u.uDivergence, divergence.attach(0));
    for (var i = 0; i < PRESSURE_ITERS; i++) { gl.uniform1i(u.uPressure, pressure.read.attach(1)); blit(pressure.write); pressure.swap(); }
    u = use('gradient'); gl.uniform2f(u.texelSize, ts[0], ts[1]); gl.uniform1i(u.uPressure, pressure.read.attach(0)); gl.uniform1i(u.uVelocity, velocity.read.attach(1)); blit(velocity.write); velocity.swap();
    u = use('advect'); gl.uniform2f(u.texelSize, ts[0], ts[1]); gl.uniform1f(u.dt, dt);
    gl.uniform1i(u.uVelocity, velocity.read.attach(0)); gl.uniform1i(u.uSource, velocity.read.attach(0)); gl.uniform1f(u.dissipation, VEL_DISSIPATION); blit(velocity.write); velocity.swap();
    gl.uniform1i(u.uVelocity, velocity.read.attach(0)); gl.uniform1i(u.uSource, dye.read.attach(1)); gl.uniform1f(u.dissipation, DYE_DISSIPATION); blit(dye.write); dye.swap();
  }

  function colorAt(t, gain) {
    var f = (t % PALETTE.length + PALETTE.length) % PALETTE.length, i = Math.floor(f), k = f - i;
    var a = PALETTE[i], b = PALETTE[(i + 1) % PALETTE.length];
    return [(a[0] + (b[0] - a[0]) * k) * gain, (a[1] + (b[1] - a[1]) * k) * gain, (a[2] + (b[2] - a[2]) * k) * gain];
  }

  /* input */
  var queue = [], px = null, py = null, lastInput = 0, hue = Math.random() * 4;
  window.addEventListener('pointermove', function (e) {
    var x = e.clientX / window.innerWidth, y = 1 - e.clientY / window.innerHeight;
    if (px !== null) {
      var dx = x - px, dy = y - py;
      if (Math.abs(dx) + Math.abs(dy) > 0.0005) {
        hue += 0.012;
        queue.push([x, y, dx * 2600 * (canvas.width / canvas.height), dy * 2600, colorAt(hue, 0.13), 0.0009]);
        lastInput = performance.now();
      }
    }
    px = x; py = y;
  }, { passive: true });
  window.addEventListener('pointerleave', function () { px = null; });
  var lastScroll = window.scrollY, lastStir = 0;
  window.addEventListener('scroll', function () {
    var now = performance.now(), d = window.scrollY - lastScroll;
    if (Math.abs(d) < 4 || now - lastStir < 50 || queue.length > 6) return;
    lastScroll = window.scrollY; lastStir = now;
    hue += 0.06;
    var v = Math.max(-650, Math.min(650, d * 11)), side = (Math.random() - 0.5) * 160;
    queue.push([0.08 + Math.random() * 0.2, 0.35 + Math.random() * 0.3, side, v, colorAt(hue, 0.2), 0.0032]);
    queue.push([0.72 + Math.random() * 0.2, 0.35 + Math.random() * 0.3, -side, v, colorAt(hue + 2, 0.2), 0.0032]);
    lastInput = now;
  }, { passive: true });

  function burst(n) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, f = 220 + Math.random() * 260;
      queue.push([0.1 + Math.random() * 0.8, 0.15 + Math.random() * 0.7, Math.cos(a) * f, Math.sin(a) * f, colorAt(hue + i * 0.9, 0.45), 0.0035]);
    }
  }
  burst(4);

  var last = performance.now(), nextIdle = last + 2600, running = true;
  window.addEventListener('resize', function () { if (size()) { build(); burst(2); } });
  document.addEventListener('visibilitychange', function () {
    running = !document.hidden;
    if (running) { last = performance.now(); requestAnimationFrame(frame); }
  });

  function frame(now) {
    if (!running) return;
    var dt = Math.min((now - last) / 1000, 1 / 50); last = now;
    if (now > nextIdle) {
      if (now - lastInput > 3000) { hue += 0.4; burst(1); }
      nextIdle = now + 5000 + Math.random() * 3000;
    }
    gl.disable(gl.BLEND);
    while (queue.length) { var q = queue.shift(); splat(q[0], q[1], q[2], q[3], q[4], q[5]); }
    step(dt);
    var u = use('display');
    gl.uniform1i(u.uTexture, dye.read.attach(0));
    gl.uniform3f(u.base, BASE[0], BASE[1], BASE[2]);
    blit(null);
    requestAnimationFrame(frame);
  }
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); running = false; fail(); });
  requestAnimationFrame(frame);
})();
