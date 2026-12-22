import { useEffect, useRef } from "react";

/* The aurora that sits behind the whole app.

   This is the SAME WebGL aurora field as the sign-in screen, in the LIGHT form
   the Duco proposal gate and the 2027 services deck use: identical noise,
   curtain and pointer-lean maths, but over a near-white sky with the hue mixed
   in at a clamped low strength, so copy and figures can sit straight on top of
   it. The sign-in screen is the full-strength night version; this is the one
   you can work in front of all day.

   It is a hand-kept copy of `public/deck/1/aurora.js` in
   PurpleGiraf/Website-Developement (which is itself the gate's shader with the
   palette moved onto PG brand purples -- mid #6B3FA0, deep #4A2A7A, lavender
   #C9B6EC). There is no shared module across the repo split, and
   LoginScreen.jsx holds the dark one, so there are three copies of this maths
   in total: change them together or not at all.

   What this version adds over the deck's, because the app is not a deck:

   - Both themes from one program (`u_dark`), since the app has a theme toggle
     and the deck does not. The dark base is the app's own --bg-base, so the
     seam where an opaque card ends is invisible.
   - `u_strength`, held well below the deck's: a deck slide is looked at for a
     minute, a client's accrual table for an hour.
   - It is throttled to ~30fps and capped at 1x pixel ratio. The field drifts
     slowly and is blurred by nature, so nobody can see the difference, and
     this runs on every screen of the app all day -- unlike the sign-in, which
     is on screen for seconds. Hidden tabs stop drawing entirely.

   The canvas is inert: fixed, behind everything, pointer-events: none, and
   aria-hidden. If WebGL is missing or the shader won't compile, every path
   below simply returns and the plain --bg-base underneath is what shows. */

const FRAG = `precision highp float;
uniform vec2 u_res;uniform float u_time;uniform float u_phase;uniform vec2 u_pointer;
uniform float u_energy;uniform float u_dark;uniform float u_strength;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
float noise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);vec2 u=f*f*(3.0-2.0*f);
return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),u.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),u.x),u.y);}
float fbm(vec2 p){float v=0.0;float a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p*=2.03;a*=0.5;}return v;}
void main(){vec2 uv=gl_FragCoord.xy/u_res;float aspect=u_res.x/max(u_res.y,1.0);vec2 p=vec2(uv.x*aspect,uv.y);
vec2 pointer=vec2(u_pointer.x*aspect,u_pointer.y);float t=u_phase;
vec3 skyLo=mix(vec3(0.957,0.941,0.984),vec3(0.075,0.074,0.078),u_dark);
vec3 skyHi=mix(vec3(0.996,0.992,1.000),vec3(0.094,0.090,0.106),u_dark);
vec3 col=mix(skyLo,skyHi,smoothstep(0.0,0.85,uv.y));
vec3 violet=vec3(0.420,0.247,0.627);vec3 indigo=vec3(0.290,0.165,0.478);vec3 lav=vec3(0.788,0.714,0.925);
vec2 q=vec2(p.x*0.95,p.y*0.40)+vec2(0.0,t*0.26);
vec2 w1=vec2(fbm(q+t*0.6),fbm(q+vec2(5.2,1.3)-t*0.5));
vec2 pull=(pointer-p)*(0.22+0.30*u_energy);
vec2 w2=vec2(fbm(q+2.4*w1+pull+t*0.45),fbm(q+2.4*w1+vec2(8.3,2.8)-t*0.38));
float field=fbm(q+2.6*w2);
float curtain=abs(sin(field*3.1+w2.y*1.9+t*0.9));curtain=pow(1.0-curtain,1.5);
float leftGlow=smoothstep(0.26,-0.06,uv.x)+0.7*smoothstep(0.40,0.0,uv.x)*smoothstep(0.52,-0.05,uv.y);
float rightGlow=smoothstep(0.50,1.04,uv.x);float floorGlow=smoothstep(0.34,-0.16,uv.y);
float mask=clamp(0.26+1.30*leftGlow+1.25*rightGlow+0.60*floorGlow,0.0,1.9);
float glow=exp(-length((p-pointer)*vec2(0.9,1.3))*1.9);
float strength=curtain*mask*(0.55+0.45*field)*(0.80+0.75*glow);
vec3 hue=mix(violet,indigo,smoothstep(0.20,0.80,w2.x));
hue=mix(hue,lav,smoothstep(0.40,1.00,curtain*(0.6+0.6*w2.y)));
hue=mix(hue,lav,smoothstep(0.40,1.0,uv.x)*0.45);
col=mix(col,hue,clamp(strength*0.62,0.0,0.42)*u_strength);
col=mix(col,mix(violet,lav,w1.y),clamp(mask*0.07,0.0,0.10)*u_strength);
col+=(hash(gl_FragCoord.xy+fract(u_time)*97.0)-0.5)*0.006;
gl_FragColor=vec4(col,1.0);}`;

const VERT = "attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}";

/* Light carries the aurora well on white; over the near-black dark base the
   same curtains read much hotter, so they are pulled further back. */
const STRENGTH = { light: 0.82, dark: 0.55 };
const FRAME_MS = 1000 / 30;

export default function AuroraBackdrop({ theme = "light" }) {
  const canvasRef = useRef(null);
  // Read in the draw loop so a theme switch needs no re-init of the context.
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const gl =
      canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, powerPreference: "low-power" }) ||
      canvas.getContext("experimental-webgl");
    if (!gl || gl.isContextLost()) return undefined;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return undefined;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return undefined;
    gl.useProgram(prog);

    // Paint the base colour at once. An un-cleared drawing buffer is undefined,
    // and on some software renderers it reads as WHITE -- which, on a canvas
    // stretched behind the whole app, would blank the page in dark mode.
    gl.clearColor(0.957, 0.941, 0.984, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const U = (n) => gl.getUniformLocation(prog, n);
    const uRes = U("u_res"), uTime = U("u_time"), uPhase = U("u_phase");
    const uPtr = U("u_pointer"), uEn = U("u_energy"), uDark = U("u_dark"), uStr = U("u_strength");

    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let tx = 0.3, ty = 0.5, ex = tx, ey = ty, en = 0, phase = 0;
    let last = 0, movedAt = 0, idle = true, frame = 0, drawnAt = 0;

    const resize = () => {
      // 1x on purpose: this is a blurred field, and it covers every pixel of
      // the window on every screen of the app.
      const w = Math.max(1, Math.round(canvas.clientWidth));
      const h = Math.max(1, Math.round(canvas.clientHeight));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    const approach = (a, target, tau, dt) => a + (target - a) * (1 - Math.exp(-dt / tau));

    const draw = (ms) => {
      if (!canvas.clientWidth) { frame = window.requestAnimationFrame(draw); last = 0; return; }
      if (drawnAt && ms - drawnAt < FRAME_MS && !calm.matches) {
        frame = window.requestAnimationFrame(draw);
        return;
      }
      drawnAt = ms;
      resize();
      const time = ms / 1000;
      const dt = last ? Math.min((ms - last) / 1000, 0.08) : 1 / 30;
      last = ms;
      if (!idle && ms - movedAt > 2500) idle = true;
      if (idle) {
        tx = 0.5 + Math.sin(time * 0.15) * 0.34;
        ty = 0.5 + Math.cos(time * 0.11) * 0.2;
      }
      ex = approach(ex, tx, 0.22, dt);
      ey = approach(ey, ty, 0.22, dt);
      en = approach(en, idle ? 0 : 0.62, idle ? 1.6 : 0.5, dt);
      phase += dt * (0.055 + 0.035 * en);
      const dark = themeRef.current === "dark";
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, time);
      gl.uniform1f(uPhase, phase);
      gl.uniform2f(uPtr, ex, ey);
      gl.uniform1f(uEn, en);
      gl.uniform1f(uDark, dark ? 1 : 0);
      gl.uniform1f(uStr, dark ? STRENGTH.dark : STRENGTH.light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Revealed only once a frame has really been drawn, so a renderer that
      // can't run this never shows an unpainted buffer.
      if (!canvas.classList.contains("is-live")) canvas.classList.add("is-live");
      if (!calm.matches) frame = window.requestAnimationFrame(draw);
    };

    const start = () => {
      window.cancelAnimationFrame(frame);
      last = 0;
      drawnAt = 0;
      frame = window.requestAnimationFrame(draw);
    };
    const onPointer = (e) => {
      tx = e.clientX / window.innerWidth;
      ty = 1 - e.clientY / window.innerHeight;
      movedAt = performance.now();
      idle = false;
    };
    const onVisibility = () => {
      if (document.hidden) window.cancelAnimationFrame(frame);
      else start();
    };

    resize();
    const ro = window.ResizeObserver ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas);
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    if (calm.addEventListener) calm.addEventListener("change", start);
    start();

    return () => {
      window.cancelAnimationFrame(frame);
      if (ro) ro.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
      if (calm.removeEventListener) calm.removeEventListener("change", start);
      // Deliberately NOT calling WEBGL_lose_context: a canvas hands back the
      // same context object on remount, so losing it here leaves a dead one
      // for the next mount -- which is exactly what StrictMode's double-invoke
      // does, and the aurora never comes back.
    };
  }, []);

  return <canvas ref={canvasRef} className="pg-aurora" id="pg-aurora" aria-hidden="true" />;
}
