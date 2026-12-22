import React, { useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient.js";
import { NORDIQUE_FONT_FACE_CSS } from "./nordiqueFont.js";

// The sign-in screen, matching the Purple Giraffe sign-in on the website gate
// (PurpleGiraf/Website-Developement, middleware.js), which was itself built from
// the PG Analytics design: a night sky with an aurora that drifts and leans
// towards the pointer, the giraffe lockup, and a glass card. Same shader, same
// palette, same card, so the two front doors are recognisably one product.
//
// Always dark, whatever theme the browser has stored. The composition is purple
// light on near-black; there is no sensible light version of it, and nobody is
// reading data on this page, which is what the light theme exists for.
//
// AUTH IS UNCHANGED: Supabase email + password, the same call and the same error
// mapping as the screen this replaces. The reference also showed "email me a
// sign-in link" and "continue with Google"; neither is here, because a magic
// link needs SMTP configured on the Supabase project and Google needs that
// provider enabled. A button that looks real and does nothing is worse than no
// button.

// Ported verbatim from the website gate's AURORA_FRAG so the two screens render
// the same sky. They can't share a module across the repo split, so if either
// changes, change both.
const AURORA_FRAG = `precision highp float;
uniform vec2 u_res;uniform float u_time;uniform float u_phase;uniform vec2 u_pointer;uniform float u_energy;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
float noise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);vec2 u=f*f*(3.0-2.0*f);
return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),u.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),u.x),u.y);}
float fbm(vec2 p){float v=0.0;float a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p*=2.03;a*=0.5;}return v;}
void main(){vec2 uv=gl_FragCoord.xy/u_res;float aspect=u_res.x/max(u_res.y,1.0);vec2 p=vec2(uv.x*aspect,uv.y);
vec2 pointer=vec2(u_pointer.x*aspect,u_pointer.y);float t=u_phase;
vec3 col=mix(vec3(0.043,0.031,0.071),vec3(0.020,0.016,0.039),smoothstep(0.0,0.9,uv.y));
vec3 violet=vec3(0.541,0.302,0.973);vec3 indigo=vec3(0.376,0.400,0.960);vec3 sky=vec3(0.447,0.741,1.000);
vec2 q=vec2(p.x*0.95,p.y*0.40)+vec2(0.0,t*0.26);
vec2 w1=vec2(fbm(q+t*0.6),fbm(q+vec2(5.2,1.3)-t*0.5));
vec2 pull=(pointer-p)*(0.22+0.30*u_energy);
vec2 w2=vec2(fbm(q+2.4*w1+pull+t*0.45),fbm(q+2.4*w1+vec2(8.3,2.8)-t*0.38));
float field=fbm(q+2.6*w2);
float curtain=abs(sin(field*3.1+w2.y*1.9+t*0.9));curtain=pow(1.0-curtain,1.5);
float leftGlow=smoothstep(0.26,-0.06,uv.x)+0.7*smoothstep(0.40,0.0,uv.x)*smoothstep(0.52,-0.05,uv.y);
float rightGlow=smoothstep(0.50,1.04,uv.x);float floorGlow=smoothstep(0.34,-0.16,uv.y);
float mask=clamp(0.10+1.30*leftGlow+1.25*rightGlow+0.60*floorGlow,0.0,1.9);
float glow=exp(-length((p-pointer)*vec2(0.9,1.3))*1.9);
float strength=curtain*mask*(0.55+0.45*field)*(0.85+0.40*glow);
vec3 hue=mix(violet,indigo,smoothstep(0.20,0.80,w2.x));
hue=mix(hue,sky,smoothstep(0.40,1.00,curtain*(0.6+0.6*w2.y)));
hue=mix(hue,sky,smoothstep(0.40,1.0,uv.x)*0.45);
col+=hue*strength*0.78;col+=mix(violet,sky*0.8,w1.y*0.7)*mask*0.055;
col+=(hash(gl_FragCoord.xy+fract(u_time)*97.0)-0.5)*0.016;
gl_FragColor=vec4(col,1.0);}`;

const VERT = "attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}";

// With no WebGL the CSS gradient painted underneath the canvas shows through, so
// every failure path here is just "return" -- the page is never broken, only
// less alive. Under reduced motion it draws a single frame and stops.
function AuroraCanvas() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let gl = null;
    try {
      gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false })
        || canvas.getContext("experimental-webgl");
    } catch { gl = null; }
    if (!gl || gl.isContextLost()) return undefined;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, AURORA_FRAG);
    if (!vs || !fs) return undefined;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return undefined;
    gl.useProgram(prog);
    // Paint the base colour at once. An un-cleared drawing buffer is undefined,
    // and on some software renderers that reads as WHITE -- which, on a canvas
    // stretched over the whole screen, wipes out the entire night sky.
    gl.clearColor(0.043, 0.031, 0.071, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // One oversized triangle covers the viewport, no index buffer needed.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const U = (n) => gl.getUniformLocation(prog, n);
    const uRes = U("u_res"), uTime = U("u_time"), uPhase = U("u_phase"), uPtr = U("u_pointer"), uEnergy = U("u_energy");

    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    // tx/ty is where the aurora is being pulled; ex/ey is where it actually is,
    // eased towards it, so the light never snaps to the cursor.
    let tx = 0.3, ty = 0.5, ex = tx, ey = ty, energy = 0, phase = 0, last = 0, movedAt = 0, idle = true, frame = 0;

    const resize = () => {
      // Capped at 1.5x: a retina display would otherwise run this shader over
      // four times the pixels for no visible gain.
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h);
      }
    };
    const approach = (a, target, tau, dt) => a + (target - a) * (1 - Math.exp(-dt / tau));

    const draw = (ms) => {
      const time = ms / 1000;
      const dt = last ? Math.min((ms - last) / 1000, 0.05) : 1 / 60;
      last = ms;
      // Left alone for 2.5s, it goes back to breathing along its own path.
      if (!idle && ms - movedAt > 2500) idle = true;
      if (idle) { tx = 0.5 + Math.sin(time * 0.15) * 0.34; ty = 0.5 + Math.cos(time * 0.11) * 0.2; }
      ex = approach(ex, tx, 0.22, dt);
      ey = approach(ey, ty, 0.22, dt);
      energy = approach(energy, idle ? 0 : 1, idle ? 1.6 : 0.5, dt);
      phase += dt * (0.055 + 0.035 * energy);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, time);
      gl.uniform1f(uPhase, phase);
      gl.uniform2f(uPtr, ex, ey);
      gl.uniform1f(uEnergy, energy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // The canvas starts invisible and is revealed only here, after a frame
      // has really been drawn. Every failure path above simply returns, so a
      // browser that can't run this shader keeps the CSS gradient underneath
      // instead of showing whatever happens to be in an unpainted buffer.
      if (!canvas.classList.contains("is-live")) canvas.classList.add("is-live");
      if (!calm.matches) frame = window.requestAnimationFrame(draw);
    };
    const start = () => {
      window.cancelAnimationFrame(frame);
      last = 0;
      frame = window.requestAnimationFrame(draw);
    };

    const onPointer = (e) => {
      tx = e.clientX / window.innerWidth;
      ty = 1 - e.clientY / window.innerHeight;   // GL's Y runs the other way
      movedAt = performance.now();
      idle = false;
    };
    // A hidden tab would otherwise keep requesting frames, burning battery
    // behind whatever the person actually switched to.
    const onVisibility = () => { if (document.hidden) window.cancelAnimationFrame(frame); else start(); };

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
      // Deliberately NOT calling WEBGL_lose_context here. A canvas hands back
      // the same context object every time, so losing it on teardown leaves a
      // dead context behind for the next mount -- which is exactly what React's
      // StrictMode double-invoke does in development, and the aurora never came
      // back. The canvas element itself is removed on sign-in, so the context
      // is collected with it anyway.
    };
  }, []);
  return <canvas id="pg-login-aurora" ref={ref} />;
}

const LockIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="4" y="10" width="16" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="M8 10V7.5a4 4 0 0 1 8 0V10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
const MailIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3" y="5.5" width="18" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="m4 8 7.4 5.1a1 1 0 0 0 1.2 0L20 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
const ArrowIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M5 12h13m0 0-5-5m5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export default function LoginScreen({ onSuccess }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });
      setSubmitting(false);
      if (authError) {
        // Wrong credentials come back as a 400. Everything else (outage, rate
        // limit) keeps its real message rather than being flattened to "wrong
        // password", which told someone hitting an outage to keep retrying.
        setError(authError.status === 400
          ? "That email and password don't match. Please try again."
          : (authError.message || "Sign-in failed. Please try again."));
        return;
      }
      onSuccess(data.session);
    } catch {
      setSubmitting(false);
      setError("Couldn't reach the server. Check your connection and try again.");
    }
  };

  return (
    <main className="pg-login">
      {/* Nordique Pro is already in the bundle for the PDF exports; this reuses
          those embedded faces for the headline rather than fetching a font. */}
      <style>{NORDIQUE_FONT_FACE_CSS}</style>

      <div className="pg-login__backdrop" aria-hidden="true">
        <AuroraCanvas />
        <div className="pg-login__dots" />
      </div>

      <div className="pg-login__wrap">
        <section className="pg-login__hero">
          <img className="pg-login__lockup" src="/assets/pg-wordmark-reverse.png" alt="Purple Giraffe" width="360" height="338" />
          <p className="pg-login__kicker">Agency intelligence</p>
          <h1>Your marketing performance, <span>made clear.</span></h1>
          <p className="pg-login__lede">
            Hours, accruals, capacity and performance across every client program - in one place, up to date.
          </p>
        </section>

        <section className="pg-login__card">
          <img className="pg-login__lockup pg-login__lockup--compact" src="/assets/pg-wordmark-reverse.png" alt="Purple Giraffe" />
          <p className="pg-login__eyebrow">Welcome back</p>
          <h2>Sign in to your<br />agency portal</h2>

          {/* role=alert so the failure is announced, not just coloured. */}
          {error && <p className="pg-login__err" role="alert">{error}</p>}

          <form onSubmit={submit} noValidate>
            <label htmlFor="pg-login-email">Email</label>
            <div className="pg-login__field">
              <MailIcon />
              <input
                id="pg-login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                autoComplete="username" placeholder="you@purplegiraffe.com.au"
                spellCheck="false" required autoFocus
              />
            </div>

            <label htmlFor="pg-login-pw">Password</label>
            <div className="pg-login__field">
              <LockIcon />
              <input
                id="pg-login-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password" placeholder="Enter your password" required
              />
            </div>

            <button type="submit" disabled={submitting}>
              {submitting ? "Signing in..." : <>Sign in <ArrowIcon /></>}
            </button>
          </form>

          <p className="pg-login__note">Ask the Purple Giraffe team if you need access.</p>
        </section>
      </div>
    </main>
  );
}
