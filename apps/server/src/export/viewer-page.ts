import type { ViewerData } from "./viewer-data.ts"

/*
 * The HTML viewer: one file, no server, no network. The data (viewer-data.ts) is a JSON block; a
 * small WebGL 2 script inflates it with the browser's own DecompressionStream and draws the part
 * as the app does (the plot model's colours per vertex, hatching where the stress is not real,
 * the legend and callouts in its words). Orbit, zoom, pan, switch plot, deform and animate.
 */

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** JSON safe inside a <script> element: no "</script>" can close it early. */
const scriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c")

const STYLE = String.raw`
:root { color-scheme: dark; --bg: #2e3440; --panel: rgba(23,24,28,0.86); --line: #34363c; --text: #e9ebee; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text);
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; overflow: hidden; }
canvas { position: fixed; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; }
.panel { position: fixed; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
#about { top: 12px; left: 12px; max-width: min(380px, calc(100vw - 260px)); max-height: calc(100vh - 90px); overflow: auto; }
#about summary { cursor: pointer; margin-top: 4px; }
#plots { display: flex; gap: 6px; }
#about h1 { font-size: 14px; font-weight: 600; margin: 0 0 4px; }
#about p { margin: 2px 0; }
#legend { top: 12px; right: 12px; width: 220px; }
#legend h2 { font-size: 13px; font-weight: 600; margin: 0 0 8px; }
#scale { position: relative; height: 220px; margin-bottom: 8px; }
#bar { position: absolute; left: 0; top: 0; bottom: 0; width: 16px; border-radius: 3px; }
.tick { position: absolute; left: 24px; transform: translateY(-50%); font-variant-numeric: tabular-nums; white-space: nowrap; }
#notes p { margin: 2px 0; }
#controls { bottom: 12px; left: 50%; transform: translateX(-50%); display: flex; gap: 6px; align-items: center; padding: 6px; }
button { white-space: nowrap; font: inherit; color: var(--text); background: transparent; border: 1px solid var(--line); border-radius: 7px; padding: 4px 10px; cursor: pointer; }
button[aria-pressed="true"] { background: #4c8dff; border-color: #4c8dff; color: #fff; }
.sep { width: 1px; height: 20px; background: var(--line); }
.callout { position: fixed; pointer-events: none; font-variant-numeric: tabular-nums; white-space: nowrap;
  background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 1px 6px; transform: translate(8px, -50%); }
.callout::before { content: ""; position: absolute; left: -12px; top: 50%; width: 7px; height: 7px; margin-top: -4px;
  border-radius: 50%; background: #fff; border: 1px solid #000; }
#help { margin-left: 6px; white-space: nowrap; }
@media (max-width: 900px) { #help { display: none; } }
#error { top: 50%; left: 50%; transform: translate(-50%, -50%); display: none; }
`

/** The browser side. Plain ES2020, no template literals (this file holds it in one). */
const SCRIPT = String.raw`
"use strict";
(async function () {
  const D = JSON.parse(document.getElementById("lp-data").textContent);
  const fail = (text) => {
    const e = document.getElementById("error");
    e.textContent = text;
    e.style.display = "block";
    document.body.dataset.ready = "failed";
  };
  const raw = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const inflate = async (b64) => {
    const stream = new Blob([raw(b64)]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  const view = (bytes, Type) => new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT);

  const canvas = document.getElementById("view");
  const gl = canvas.getContext("webgl2", { antialias: true });
  if (!gl) return fail("This browser cannot draw the part: WebGL 2 is not available.");

  const n = D.vertices;
  const q = view(await inflate(D.positions), Uint16Array);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) {
    const c = i % 3;
    pos[i] = D.box.min[c] + (q[i] / 65535) * (D.box.max[c] - D.box.min[c]);
  }
  const idx = view(await inflate(D.indices), Uint32Array);
  const dq = view(await inflate(D.displacement), Int16Array);
  const disp = Float32Array.from(dq, (v) => (v / 32767) * D.maxDisplacement);

  // Vertex normals of the rest shape, area weighted.
  const nrm = new Float32Array(n * 3);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { nrm[k] += nx; nrm[k + 1] += ny; nrm[k + 2] += nz; }
  }

  const plots = [];
  for (const p of D.plots) {
    const t16 = view(await inflate(p.t), Uint16Array);
    const t = Float32Array.from(t16, (v) => D.tSpan[0] + (v / 65535) * (D.tSpan[1] - D.tSpan[0]));
    const hatched = p.hatched ? Float32Array.from(await inflate(p.hatched)) : new Float32Array(n);
    plots.push({ meta: p, t: t, hatched: hatched, lut: raw(p.lut) });
  }

  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, [
    "#version 300 es",
    "in vec3 aPos; in vec3 aNrm; in vec3 aDisp; in float aT; in float aHatch;",
    "uniform vec3 uC, uR, uU, uF; uniform vec2 uHalf, uPan; uniform float uDeform, uDepth;",
    "out vec3 vN; out float vT; out float vHatch;",
    "void main() {",
    "  vec3 p = aPos + aDisp * uDeform - uC;",
    "  gl_Position = vec4((dot(p, uR) - uPan.x) / uHalf.x, (dot(p, uU) - uPan.y) / uHalf.y, dot(p, uF) / uDepth, 1.0);",
    "  vN = aNrm; vT = aT; vHatch = aHatch;",
    "}",
  ].join("\n")));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, [
    "#version 300 es",
    "precision highp float;",
    "in vec3 vN; in float vT; in float vHatch;",
    "uniform sampler2D uLut; uniform vec3 uLight, uAbove; uniform float uAboveT;",
    "out vec4 color;",
    "void main() {",
    "  vec3 albedo = vT > uAboveT ? uAbove : texture(uLut, vec2(clamp(vT, 0.0, 1.0), 0.5)).rgb;",
    "  if (vHatch > 0.5) {",
    "    float stripe = mod(floor((gl_FragCoord.x + gl_FragCoord.y) / 6.0), 2.0);",
    "    albedo = stripe < 0.5 ? uAbove : uAbove * 0.55;",
    "  }",
    "  float shade = 0.35 + 0.65 * abs(dot(normalize(vN), uLight));",
    "  color = vec4(albedo * shade, 1.0);",
    "}",
  ].join("\n")));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return fail(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const U = (name) => gl.getUniformLocation(prog, name);

  const attribute = (name, data, size) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
    return buf;
  };
  attribute("aPos", pos, 3);
  attribute("aNrm", nrm, 3);
  attribute("aDisp", disp, 3);
  const tBuf = attribute("aT", plots[0].t, 1);
  const hBuf = attribute("aHatch", plots[0].hatched, 1);
  const ibuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  const lutTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, lutTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  gl.uniform3fv(U("uAbove"), hex(D.colours.above));
  gl.uniform1f(U("uAboveT"), D.aboveT);
  gl.enable(gl.DEPTH_TEST);

  // Camera: orthographic about the box centre, starting at results.render's view. Dragging
  // across turns about the part's up axis, dragging down tips about the screen's right.
  const centre = [0, 1, 2].map((c) => (D.box.min[c] + D.box.max[c]) / 2);
  const radius = Math.hypot.apply(null, [0, 1, 2].map((c) => D.box.max[c] - D.box.min[c])) / 2 || 1;
  const reach = radius + D.maxDisplacement * D.deformScale;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const turn = (v, axis, angle) => {
    // Rodrigues' rotation of v about a unit axis.
    const c = Math.cos(angle), s = Math.sin(angle), k = dot(axis, v), x = cross(axis, v);
    return [0, 1, 2].map((i) => v[i] * c + x[i] * s + axis[i] * k * (1 - c));
  };
  const home = () => ({ toward: D.camera.toward.slice(), up: D.camera.up.slice(), zoom: 1, pan: [0, 0] });
  const cam = home();
  const state = { plot: 0, deformed: false, animate: false, start: performance.now() };
  const basis = () => {
    const t = unit(cam.toward);
    const r = unit(cross(cam.up, t));
    const u = cross(t, r);
    return { r: r, u: u, f: [-t[0], -t[1], -t[2]] };
  };
  const orbit = (dx, dy) => {
    const w = D.camera.worldUp;
    cam.toward = turn(cam.toward, w, -dx * 0.008);
    cam.up = turn(cam.up, w, -dx * 0.008);
    const r = basis().r;
    const tipped = turn(cam.toward, r, dy * 0.008);
    // Stop short of looking straight along the up axis, where "across" has no meaning.
    if (Math.abs(dot(unit(tipped), w)) < 0.995) {
      cam.toward = tipped;
      cam.up = turn(cam.up, r, dy * 0.008);
    }
  };
  const deform = () => {
    if (!state.deformed) return 0;
    if (!state.animate) return D.deformScale;
    const k = ((performance.now() - state.start) / 1600) % 1;
    return D.deformScale * (1 - Math.cos(2 * Math.PI * k)) / 2;
  };

  const legend = () => {
    const p = plots[state.plot].meta;
    document.getElementById("heading").textContent = p.heading;
    document.getElementById("bar").style.background = "linear-gradient(0deg, " + p.bar + ")";
    const scale = document.getElementById("scale");
    scale.querySelectorAll(".tick").forEach((e) => e.remove());
    for (const tk of p.ticks) {
      const e = document.createElement("div");
      e.className = "tick";
      e.style.top = (1 - tk.t) * 100 + "%";
      e.textContent = tk.label;
      scale.appendChild(e);
    }
    const notes = document.getElementById("notes");
    notes.textContent = "";
    for (const text of p.notes.concat(state.deformed ? [D.deformNote] : [])) {
      const e = document.createElement("p");
      e.textContent = text;
      notes.appendChild(e);
    }
    const layer = document.getElementById("callouts");
    layer.textContent = "";
    for (const c of p.callouts) {
      const e = document.createElement("div");
      e.className = "callout";
      e.textContent = c.text;
      e.dataset.vertex = String(c.vertex);
      layer.appendChild(e);
    }
    document.querySelectorAll("[data-plot]").forEach((b) =>
      b.setAttribute("aria-pressed", String(Number(b.dataset.plot) === state.plot)));
    document.getElementById("deformed").setAttribute("aria-pressed", String(state.deformed));
    document.getElementById("animate").setAttribute("aria-pressed", String(state.animate));
  };

  const usePlot = (i) => {
    state.plot = i;
    const p = plots[i];
    gl.bindBuffer(gl.ARRAY_BUFFER, tBuf);
    gl.bufferData(gl.ARRAY_BUFFER, p.t, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, hBuf);
    gl.bufferData(gl.ARRAY_BUFFER, p.hatched, gl.STATIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, p.lut);
    legend();
  };

  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const bg = hex(D.colours.background);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const b = basis();
    const halfH = (reach * 1.15) / cam.zoom;
    const half = [halfH * (w / h), halfH];
    const s = deform();
    gl.uniform3fv(U("uC"), centre);
    gl.uniform3fv(U("uR"), b.r);
    gl.uniform3fv(U("uU"), b.u);
    gl.uniform3fv(U("uF"), b.f);
    gl.uniform2fv(U("uHalf"), half);
    gl.uniform2fv(U("uPan"), cam.pan);
    gl.uniform1f(U("uDepth"), reach * 3);
    gl.uniform1f(U("uDeform"), s);
    const light = [0, 1, 2].map((c) => -b.f[c] + 0.35 * b.u[c] - 0.25 * b.r[c]);
    const ll = Math.hypot(light[0], light[1], light[2]);
    gl.uniform3fv(U("uLight"), light.map((v) => v / ll));
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
    // Callouts ride on the shape as drawn.
    document.querySelectorAll(".callout").forEach((e) => {
      const v = Number(e.dataset.vertex) * 3;
      const p = [0, 1, 2].map((c) => pos[v + c] + disp[v + c] * s - centre[c]);
      const x = (p[0] * b.r[0] + p[1] * b.r[1] + p[2] * b.r[2] - cam.pan[0]) / half[0];
      const y = (p[0] * b.u[0] + p[1] * b.u[1] + p[2] * b.u[2] - cam.pan[1]) / half[1];
      e.style.left = ((x + 1) / 2) * canvas.clientWidth + "px";
      e.style.top = ((1 - y) / 2) * canvas.clientHeight + "px";
    });
  };

  let queued = false;
  const frame = () => {
    queued = false;
    draw();
    if (state.animate && state.deformed) request();
  };
  const request = () => { if (!queued) { queued = true; requestAnimationFrame(frame); } };

  let drag = null;
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) {
      const k = (2 * reach * 1.15) / cam.zoom / canvas.clientHeight;
      cam.pan[0] -= dx * k; cam.pan[1] += dy * k;
    } else {
      orbit(dx, dy);
    }
    request();
  });
  canvas.addEventListener("pointerup", () => { drag = null; });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    cam.zoom = Math.max(0.2, Math.min(50, cam.zoom * Math.exp(-e.deltaY * 0.0015)));
    request();
  }, { passive: false });
  window.addEventListener("resize", request);

  const controls = document.getElementById("plots");
  plots.forEach((p, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.plot = String(i);
    b.textContent = p.meta.label;
    b.addEventListener("click", () => { usePlot(i); request(); });
    controls.appendChild(b);
  });
  document.getElementById("deformed").addEventListener("click", () => {
    state.deformed = !state.deformed;
    if (!state.deformed) state.animate = false;
    legend(); request();
  });
  document.getElementById("animate").addEventListener("click", () => {
    state.animate = !state.animate;
    if (state.animate) { state.deformed = true; state.start = performance.now(); }
    legend(); request();
  });
  document.getElementById("home").addEventListener("click", () => {
    Object.assign(cam, home());
    request();
  });

  usePlot(0);
  draw();
  document.body.dataset.ready = "true";
})().catch((e) => {
  const el = document.getElementById("error");
  el.textContent = "The results could not be drawn: " + (e && e.message ? e.message : String(e));
  el.style.display = "block";
  document.body.dataset.ready = "failed";
});
`

/** Each plot's button label. */
const PLOT_LABELS: Readonly<Record<string, string>> = {
  vonMises: "Stress",
  displacement: "Displacement",
  safetyFactor: "Safety factor",
}

/** The viewer as one HTML document. */
export function viewerHtml(data: ViewerData): string {
  const labelled = {
    ...data,
    plots: data.plots.map((p) => ({ ...p, label: PLOT_LABELS[p.field] ?? p.field })),
  }
  const checks = data.quality.checks.map((c) => `<p>${escapeHtml(c)}</p>`).join("")
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Loadpath">
<title>${escapeHtml(data.title)}: results</title>
<style>${STYLE}</style>
</head>
<body>
<canvas id="view" aria-label="The part, coloured by the selected result"></canvas>
<div id="callouts"></div>
<section id="about" class="panel">
<h1>${escapeHtml(data.title)}</h1>
<p id="verdict">${escapeHtml(data.verdict.headline)}</p>
<p>${escapeHtml(data.verdict.detail)}</p>
<p>${escapeHtml(data.quality.word)}.</p>
<details><summary>How the result was checked</summary>${checks}
<p>Run finished ${escapeHtml(data.finishedAt)}; exported ${escapeHtml(data.generatedAt)} by Loadpath.</p></details>
</section>
<section id="legend" class="panel" aria-label="Legend">
<h2 id="heading"></h2>
<div id="scale"><div id="bar"></div></div>
<div id="notes"></div>
</section>
<nav id="controls" class="panel" aria-label="View">
<span id="plots" role="group" aria-label="Plot"></span>
<span class="sep"></span>
<button type="button" id="deformed" aria-pressed="false">Deformed</button>
<button type="button" id="animate" aria-pressed="false">Animate</button>
<button type="button" id="home">Reset view</button>
<span id="help">Drag to turn, scroll to zoom, right-drag to pan</span>
</nav>
<div id="error" class="panel" role="alert"></div>
<script type="application/json" id="lp-data">${scriptJson(labelled)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`
}
