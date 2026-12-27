'use strict';
/* Vista 3D isométrica del panel inferior, con WebGL y sin bibliotecas. Se ve, se selecciona y se construye en ella.
   Unidades: 1 = una casilla de 2 m; x este, y sur, z arriba, como en app.js, que se carga después de este archivo.
   La cámara mira desde yaw (0 = sur, 90° = este) con una inclinación pitch y proyección ortográfica. */
const V3 = (() => {
  const QUARTER = Math.PI / 2, STUB = .1;
  const cam = {yaw: Math.PI / 4, pitch: .62, x: .5, y: .5, z: .4, s: 50};
  let gl = null, cv, over, prog, tex, buf = {}, count = {}, far = 100, picks = [], sign = '', anim = 0, goal = null, stamped = '', size = null, marks = true, dirty = true;
  let hot = null, inside = false, grab = null, pinch = null, shift = false, mouse = null; const touches = new Map();

  /* ---------- Cámara ---------- */
  const basis = () => {
    const S = Math.sin(cam.yaw), C = Math.cos(cam.yaw), s = Math.sin(cam.pitch), c = Math.cos(cam.pitch);
    return {r: [C, -S, 0], u: [-S * s, -C * s, c], d: [S * c, C * c, s]};
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const eye = () => [cam.x, cam.y, cam.z];
  function project(p, B = basis()) { const e = eye(), q = [p[0] - e[0], p[1] - e[1], p[2] - e[2]]; return [cv.clientWidth / 2 + dot(q, B.r) * cam.s, cv.clientHeight / 2 - dot(q, B.u) * cam.s]; }
  function pan(dx, dy) {
    const S = Math.sin(cam.yaw), C = Math.cos(cam.yaw), a = -dx / cam.s, b = dy / cam.s / Math.sin(cam.pitch);
    cam.x += C * a - S * b; cam.y += -S * a - C * b; toPlan();
  }
  function zoomAt(x, y, f) {
    const s = Math.min(220, Math.max(8, cam.s * f)), k = s / cam.s, dx = x - cv.clientWidth / 2, dy = y - cv.clientHeight / 2; cam.s = s;
    if ($('link').checked) { const v = views.plan; v.s = Math.min(160, Math.max(12, v.s * k)); }
    pan(dx * (1 - k), dy * (1 - k));
  }
  /* Vistas enlazadas: la planta y el 3D miran al mismo punto y comparten los cambios de zoom. */
  function toPlan() { if (!$('link').checked) return; const v = views.plan; v.ox = v.cv.clientWidth / 2 - cam.x * v.s; v.oy = v.cv.clientHeight / 2 - cam.y * v.s; }
  let planS = 0;
  function fromPlan() {
    const v = views.plan; if (planS) cam.s = Math.min(220, Math.max(8, cam.s * v.s / planS)); planS = v.s;
    cam.x = (v.cv.clientWidth / 2 - v.ox) / v.s; cam.y = (v.cv.clientHeight / 2 - v.oy) / v.s;
  }
  function fit(b) {
    lift(); cam.x = (b.x[0] + b.x[1] + 1) / 2; cam.y = (b.y[0] + b.y[1] + 1) / 2;
    const B = basis(), e = eye(), top = Math.max(b.z[0], ui.all ? b.z[1] : Math.min(b.z[1], level)) + 1; let w = 1, h = 1;
    for (const x of [b.x[0], b.x[1] + 1]) for (const y of [b.y[0], b.y[1] + 1]) for (const z of [Math.max(b.z[0], level - 1), top]) {
      const q = [x - e[0], y - e[1], z - e[2]]; w = Math.max(w, Math.abs(dot(q, B.r))); h = Math.max(h, Math.abs(dot(q, B.u)));
    }
    cam.s = Math.max(14, Math.min(110, ((cv.clientWidth || 600) / 2 - 24) / w, ((cv.clientHeight || 300) / 2 - 18) / h)); planS = views.plan.s;
  }
  /* La cámara cambia de altura al elegir planta, no al construir, para que la vista no salte. */
  const lift = () => { cam.z = level + .4; };
  /* Un cuarto de vuelta, siempre hasta una esquina. */
  function turn(n) {
    cancelAnimationFrame(anim); const from = cam.yaw, to = goal = (Math.round(((goal ?? from) - QUARTER / 2) / QUARTER + n) + .5) * QUARTER;
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) { cam.yaw = to; goal = null; return render(); }
    const t0 = performance.now(), step = t => { const f = Math.min(1, Math.max(0, (t - t0) / 260)); cam.yaw = from + (to - from) * (1 - (1 - f) ** 3); render(); if (f < 1) anim = requestAnimationFrame(step); else goal = null; };
    anim = requestAnimationFrame(step);
  }

  /* ---------- Geometría ---------- */
  const rgbs = new Map();
  const rgb = h => { let c = rgbs.get(h); if (!c) rgbs.set(h, c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)); return c; };
  const mix = (a, b, f) => a.map((n, i) => n + (b[i] - n) * f);
  const WHITE = [1, 1, 1], INK = [.1, .12, .14];
  let out;
  const tri = (list, col, a, ...ps) => { for (const p of ps) list.push(p[0], p[1], p[2], col[0], col[1], col[2], a, -1, -1); };
  const quad = (list, col, a, p, q, r, s) => tri(list, col, a, p, q, r, p, r, s);
  const seg = (list, col, a, p, q) => tri(list, col, a, p, q);
  const corners = ([x0, y0, z0, x1, y1, z1]) => ({
    top: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], bottom: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
    S: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], N: [[x1, y0, z0], [x0, y0, z0], [x0, y0, z1], [x1, y0, z1]],
    E: [[x1, y1, z0], [x1, y0, z0], [x1, y0, z1], [x1, y1, z1]], W: [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]]});
  const SHADE = {top: 1, S: .88, E: .76, W: .82, N: .72, bottom: .55};
  /* Caja con sombreado por cara y aristas. skip: caras que tapa otra pieza. */
  function box(b, col, {a = 1, edge = mix(col, INK, .55), skip, list = a < 1 ? out.glass : out.solid} = {}) {
    const F = corners(b);
    for (const f in F) {
      if (skip?.(f)) continue;
      quad(list, col.map(n => n * SHADE[f]), a, ...F[f]);
      if (edge) for (let i = 0; i < 4; i++) seg(out.lines, edge, .75, F[f][i], F[f][(i + 1) % 4]);
    }
  }
  /* Las 12 aristas como listones de grosor t. */
  function beams([x0, y0, z0, x1, y1, z1], t, col, list = out.solid, edge = null) {
    const o = {edge, list};
    for (const y of [y0, y1 - t]) for (const z of [z0, z1 - t]) box([x0, y, z, x1, y + t, z + t], col, o);
    for (const x of [x0, x1 - t]) for (const z of [z0, z1 - t]) box([x, y0, z, x + t, y1, z + t], col, o);
    for (const x of [x0, x1 - t]) for (const y of [y0, y1 - t]) box([x, y, z0, x + t, y + t, z1], col, o);
  }
  /* Rótulos: cada texto ocupa una celda de una textura común. */
  const labels = new Map(); let sheet = null, fresh = false;
  function label(t) {
    if (labels.has(t)) return labels.get(t);
    if (!sheet) { sheet = document.createElement('canvas'); sheet.width = sheet.height = 1024; }
    const i = labels.size; if (i >= 128) return null;
    const g = sheet.getContext('2d'), x = i % 8 * 128, y = (i >> 3) * 64; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 50px system-ui'; const w = g.measureText(t).width; if (w > 118) g.font = `700 ${50 * 118 / w}px system-ui`;
    g.fillText(t, x + 64, y + 34); labels.set(t, [x / 1024, y / 1024]); fresh = true; return labels.get(t);
  }
  function write(t, [p, q, , s]) { // p = abajo a la izquierda, q = abajo a la derecha, s = arriba a la izquierda
    const at = label(t); if (!at) return;
    const R = q.map((n, i) => n - p[i]), U = s.map((n, i) => n - p[i]), w = Math.hypot(...R), h = Math.hypot(...U), z = Math.min(w, h * 2) * .92, n = [R[1] * U[2] - R[2] * U[1], R[2] * U[0] - R[0] * U[2], R[0] * U[1] - R[1] * U[0]], len = -Math.hypot(...n);
    const pt = (a, b) => p.map((m, i) => m + R[i] * (.5 + a * z / w / 2) + U[i] * (.5 + b * z / h / 4) + n[i] / len * .006);
    const put = (a, b) => out.glass.push(...pt(a, b), ...INK, 1, at[0] + (a + 1) / 2 * .125, at[1] + (1 - b) / 2 * .0625);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) put(a, b);
  }

  /* ---------- Paredes que bajan ----------
     Una pared baja si, vista desde la cámara, tapa una sala: la casilla de detrás está encerrada, o tiene suelo o equipos.
     Los frames que hacen de pared siguen la misma regla. Solo afecta a la planta activa y a las de encima. */
  function cutaway(E) {
    const d = doc.data, frame = (x, y, z) => d.cells[[x, y, z].join()], wall = (x, y, z, f) => d.faces[[x, y, z, f].join()], used = new Set();
    for (const k in d.devs) { const c = devCells(k); for (let x = c.x[0]; x <= c.x[1]; x++) for (let y = c.y[0]; y <= c.y[1]; y++) used.add([x, y, c.z[0]].join()); }
    const outer = new Map();
    const open = z => { // casillas de esta planta a las que se llega desde fuera
      if (outer.has(z)) return outer.get(z);
      const seen = new Set(), x0 = E.x[0] - 1, x1 = E.x[1] + 1, y0 = E.y[0] - 1, y1 = E.y[1] + 1, todo = [[x0, y0]]; seen.add(x0 + ',' + y0);
      while (todo.length) {
        const [x, y] = todo.pop();
        for (const [X, Y, blocked] of [[x + 1, y, wall(x + 1, y, z, 'x')], [x - 1, y, wall(x, y, z, 'x')], [x, y + 1, wall(x, y + 1, z, 'y')], [x, y - 1, wall(x, y, z, 'y')]]) {
          if (blocked || X < x0 || X > x1 || Y < y0 || Y > y1 || seen.has(X + ',' + Y) || frame(X, Y, z)) continue; seen.add(X + ',' + Y); todo.push([X, Y]);
        }
      }
      outer.set(z, seen); return seen;
    };
    const closed = (x, y, z) => !frame(x, y, z) && x >= E.x[0] && x <= E.x[1] && y >= E.y[0] && y <= E.y[1] && !open(z).has(x + ',' + y);
    const room = (x, y, z) => !frame(x, y, z) && (closed(x, y, z) || !!frame(x, y, z - 1) || !!wall(x, y, z, 'z') || used.has([x, y, z].join()));
    const hides = (x, y, z, dx, dy, fx, fy) => { for (let i = 0; i < 3 && frame(x, y, z); i++) { x += dx; y += dy; } return closed(x, y, z) || !closed(fx, fy, z) && room(x, y, z); };
    const [sx, sy] = near();
    return {
      face(p, f) {
        if (ui.walls === 'up' || p.z < level || f === 'z') return false; if (ui.walls === 'down') return true;
        const s = f === 'x' ? sx : sy; if (!s) return false;
        const a = [p.x, p.y], b = f === 'x' ? [p.x - 1, p.y] : [p.x, p.y - 1], [back, front] = s > 0 ? [b, a] : [a, b];
        return hides(...back, p.z, f === 'x' ? -s : 0, f === 'y' ? -s : 0, ...front);
      },
      cell({x, y, z}) {
        if (ui.walls === 'up' || z < level) return false;
        if (ui.walls === 'down') return [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].some(([a, b]) => room(x + a, y + b, z));
        return [[sx, 0], [0, sy], [sx, sy]].some(([a, b]) => (a || b) && hides(x - a, y - b, z, -a, -b, x + a, y + b));
      },
    };
  }
  /* Lados que dan a la cámara: -1, 0 (de canto) o 1 en x e y. */
  const near = () => [Math.sin(cam.yaw), Math.cos(cam.yaw)].map(n => Math.abs(n) < .15 ? 0 : Math.sign(n));
  const signature = () => near().join() + Math.round(cam.yaw / QUARTER + .01);

  /* ---------- Piezas ---------- */
  const shown = z => ui.all || z <= level;
  const T = .035; // medio grosor de una pared
  function faceBox(p, f, h = 1, t = T, a0 = 0, a1 = 1, h0 = 0) {
    if (f === 'x') return [p.x - t, p.y + a0, p.z + h0, p.x + t, p.y + a1, p.z + h];
    if (f === 'y') return [p.x + a0, p.y - t, p.z + h0, p.x + a1, p.y + t, p.z + h];
    return [p.x + a0, p.y + h0, p.z - t, p.x + a1, p.y + h, p.z + t];
  }
  function face(p, f, it, low) {
    const P = PIECES[it.t], col = rgb(P.c), h = low ? STUB : 1, part = (a0, a1, h0, h1, t, c, o) => box(faceBox(p, f, h1, t, a0, a1, h0), c, o);
    const rim = (w, c) => { part(0, w, 0, h, T, c); part(1 - w, 1, 0, h, T, c); part(w, 1 - w, 0, Math.min(w, h), T, c); if (!low) part(w, 1 - w, 1 - w, 1, T, c); };
    if (it.s < P.st.length) return rim(.07, col);
    if (P.k === 'wall') return part(0, 1, 0, h, T, col);
    if (P.k === 'win') { rim(.1, mix(col, INK, .25)); if (!low) part(.1, .9, .1, .9, .01, mix(col, WHITE, .35), {a: .35, edge: null}); return; }
    const post = mix(INK, WHITE, .2); part(0, .1, 0, h, T + .02, post); part(.9, 1, 0, h, T + .02, post); if (!low) part(.1, .9, .9, 1, T + .02, post);
    if (f === 'z') part(.1, .9, 0, .1, T + .02, post);
    const from = f === 'z' ? .1 : 0; part(.1, .495, from, low ? h : .9, .022, col); part(.505, .9, from, low ? h : .9, .022, col);
  }
  function devSolid(k, it) { const b = devBox(k, it), i = .012; return [b.x[0] / 4 + i, b.y[0] / 4 + i, b.z[0] / 4, b.x[1] / 4 - i, b.y[1] / 4 - i, b.z[1] / 4 - i]; }
  function device(k, it) {
    const P = PIECES[it.t], b = devSolid(k, it), small = Math.max(...P.dim) === 1, col = rgb(P.c), F = corners(b), front = 'SWNE'[it.r ?? 0];
    box(b, mix(col, WHITE, small ? .45 : .62), {edge: mix(col, INK, .5)});
    if (!small) { // banda del color de la máquina en el frente
      const t = .012, h = b[2] + (b[5] - b[2]) * .16, [x0, y0, z0, x1, y1] = b;
      box({S: [x0, y1, z0, x1, y1 + t, h], N: [x0, y0 - t, z0, x1, y0, h], E: [x1, y0, z0, x1 + t, y1, h], W: [x0 - t, y0, z0, x0, y1, h]}[front], col, {edge: null});
    }
    for (const f of small ? 'NESW' : front) write(P.a, F[f]);
    const q = ((Math.round(cam.yaw / QUARTER + .01) % 4) + 4) % 4, [nw, ne, se, sw] = F.top; // el rótulo de arriba se lee desde la cámara
    write(P.a, [[sw, se, ne, nw], [se, ne, nw, sw], [ne, nw, sw, se], [nw, sw, se, ne]][q]);
    // Un equipo en alto baja una plomada hasta el suelo de su planta.
    const z = Math.floor(b[2] + .001), x = (b[0] + b[3]) / 2, y = (b[1] + b[4]) / 2;
    if (b[2] - z > .01) { const g = z + .045; box([x - .006, y - .006, g, x + .006, y + .006, b[2]], col, {edge: null}); const c = [[b[0], b[1], g], [b[3], b[1], g], [b[3], b[4], g], [b[0], b[4], g]]; quad(out.glass, col, .3, ...c); for (let i = 0; i < 4; i++) seg(out.lines, col, 1, c[i], c[(i + 1) % 4]); }
    if ($('seeC').checked) for (const q of portsOf(k, it)) port(q);
  }
  function port(q) {
    const c = AX.map(a => (q.in[a] + .5 + (a === q.axis ? q.dir * .5 : 0)) / 4), i = q.axis === 'x' ? 0 : 1, j = 1 - i, w = .042, col = rgb(PORT[q.type][1]);
    const cube = (p, r, color) => box([p[0] - r, p[1] - r, p[2] - r, p[0] + r, p[1] + r, p[2] + r], color, {edge: INK});
    if (q.io === '.') cube(c, .034, col);
    else {
      const d = q.dir * (q.io === '<' ? 1 : -1), tip = [...c], base = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const p = [...c]; p[i] -= d * .03; p[j] += a * w; p[2] += b * w; return p; }); tip[i] += d * .07;
      for (let n = 0; n < 4; n++) { const a = base[n], b = base[(n + 1) % 4]; tri(out.solid, col.map(m => m * [.6, .85, 1, .85][n]), 1, a, b, tip); seg(out.lines, INK, .8, a, b); seg(out.lines, INK, .8, a, tip); }
      quad(out.solid, col.map(m => m * .8), 1, ...base);
    }
    if (q.type === 'x') { const p = [...c]; p[2] += .055; cube(p, .026, rgb(PORT.d[1])); }
  }
  function lineBox(k, it, grow = 0) {
    const P = PIECES[it.t], kind = k.slice(-1), r = (kind === 'e' ? .006 + P.w * .004 : P.ins ? .044 : .032) + grow, o = LANE[kind] / 4;
    const [p, q] = lineEnds(k).map(e => [(e.x + .5) / 4 + o, (e.y + .5) / 4 + o, (e.z + .5) / 4]); return [...p.map(n => n - r), ...q.map(n => n + r)];
  }

  /* ---------- Escena ---------- */
  function build() {
    const d = doc.data, D = dark.matches, E0 = extent(d), E = E0 ?? {x: [-3, 3], y: [-3, 3], z: [0, 0]}, low = cutaway(E); size = E;
    out = {solid: [], lines: [], glass: []}; picks = [];
    const ground = rgb(D ? '#2b231d' : '#efe7e0'), grid = rgb(D ? '#4a423b' : '#cfc5bc');
    { // terreno
      const x0 = E.x[0] - 3, x1 = E.x[1] + 4, y0 = E.y[0] - 3, y1 = E.y[1] + 4, z = -.015;
      if (level >= 0 && E.z[0] >= 0) quad(out.solid, ground, 1, [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
      for (let x = x0; x <= x1; x++) seg(out.lines, grid, 1, [x, y0, z], [x, y1, z]); for (let y = y0; y <= y1; y++) seg(out.lines, grid, 1, [x0, y, z], [x1, y, z]);
    }
    const H = new Map(), full = it => it.s >= PIECES[it.t].st.length;
    for (const k in d.cells) { const p = parse(k); if (shown(p.z)) H.set(k, full(d.cells[k]) ? low.cell(p) ? STUB : 1 : 0); }
    for (const [k, h] of H) {
      const p = parse(k), P = PIECES[d.cells[k].t], col = rgb(P.c), b = [p.x, p.y, p.z, p.x + 1, p.y + 1, p.z + (h || 1)], at = (x, y, z) => H.get([p.x + x, p.y + y, p.z + z].join()) ?? 0;
      if (!h) { beams([p.x, p.y, p.z, p.x + 1, p.y + 1, p.z + (low.cell(p) ? STUB : 1)], .07, col, out.solid, rgb(P.d)); if (d.cells[k].s === 2) box([p.x + .07, p.y + .07, p.z + .07, p.x + .93, p.y + .93, p.z + (low.cell(p) ? STUB : .93)], col, {a: .3, edge: null}); }
      else box(b, col, {edge: rgb(P.d), skip: f => f === 'top' ? h === 1 && at(0, 0, 1) > 0 : f === 'bottom' ? at(0, 0, -1) === 1 : at(...{N: [0, -1, 0], S: [0, 1, 0], W: [-1, 0, 0], E: [1, 0, 0]}[f]) >= h});
      picks.push({b, L: 'cells', k, low: h ? h < 1 : low.cell(p)});
    }
    for (const k in d.faces) { const p = parse(k), f = p.rest[0]; if (!shown(p.z)) continue; const s = low.face(p, f); face(p, f, d.faces[k], s); picks.push({b: faceBox(p, f, s ? STUB : 1), L: 'faces', k, low: s}); }
    for (const k in d.lines) {
      if (!lineShown(k) || !lineEnds(k).some(q => shown(Math.floor(q.z / 4)))) continue;
      const it = d.lines[k], P = PIECES[it.t], col = it.p === undefined ? rgb(P.c) : rgb(PAINTS[it.p][1]);
      box(lineBox(k, it), P.ins ? mix(col, WHITE, .45) : col, {edge: null}); picks.push({b: lineBox(k, it, .015), L: 'lines', k});
    }
    for (const k in d.devs) { if (!shown(parse(k).z)) continue; device(k, d.devs[k]); picks.push({b: devSolid(k, d.devs[k]), L: 'devs', k}); }
    for (const z of zonesIn({W: 'z', U: 'x', V: 'y', w: level})) {
      const c = rgb(ZONE_C[z.c][1]), y = level + .05, q = [[z.x[0], z.y[0], y], [z.x[1] + 1, z.y[0], y], [z.x[1] + 1, z.y[1] + 1, y], [z.x[0], z.y[1] + 1, y]];
      quad(out.glass, c, .35, ...q); for (let i = 0; i < 4; i++) seg(out.lines, c, 1, q[i], q[(i + 1) % 4]);
    }
    upload(); sign = signature(); dirty = false; stamped = stateKey();
  }
  /* Lo que se va a colocar, la casilla bajo el ratón en la planta y la selección: cambia con el ratón, va aparte para no rehacer la base. */
  function buildMarks() {
    const d = doc.data, HOT = rgb(dark.matches ? '#f08a55' : '#b4481a'); out = {ghost: [], top: []};
    const RED = rgb('#d3202c'), mark = (b, t = .014, c = HOT) => beams(b, t, c, out.top), ghost = preview(), building = !stamp && (tool === 'paint' || tool === 'rect');
    if (building && ceiling()) { // techo de la planta activa, transparente, para saber de dónde se cuelga
      const z = level + 1, g = rgb(dark.matches ? '#8b949c' : '#6b737b'), E = size, x0 = E.x[0] - 1, x1 = E.x[1] + 2, y0 = E.y[0] - 1, y1 = E.y[1] + 2, t = .006;
      for (let x = x0; x <= x1; x++) box([x - t, y0, z, x + t, y1, z + t], g, {a: .5, edge: null, list: out.ghost}); for (let y = y0; y <= y1; y++) box([x0, y - t, z, x1, y + t, z + t], g, {a: .5, edge: null, list: out.ghost});
      const roof = (p, it) => quad(out.ghost, rgb(PIECES[it.t].c), .3, [p.x + .03, p.y + .03, z], [p.x + .97, p.y + .03, z], [p.x + .97, p.y + .97, z], [p.x + .03, p.y + .97, z]);
      for (const k in d.cells) { const p = parse(k); if (p.z === z) roof(p, d.cells[k]); } for (const k in d.faces) { const p = parse(k); if (p.z === z && p.rest[0] === 'z') roof(p, d.faces[k]); }
    }
    for (const [L, k, it] of ghost) {
      const p = parse(k), b = L === 'cells' ? [p.x, p.y, p.z, p.x + 1, p.y + 1, p.z + 1] : L === 'faces' ? faceBox(p, p.rest[0]) : L === 'devs' ? devSolid(k, it) : lineBox(k, it);
      const bad = L === 'devs' && !stamp && blocked(k, it); box(b, bad ? RED : rgb(PIECES[it.t].c), {a: .55, edge: null, list: out.ghost}); if (ghost.length < 60 || L === 'devs') mark(b, .014, bad ? RED : HOT);
      if (L === 'devs' && b[2] - p.z > .01) { const x = (b[0] + b[3]) / 2, y = (b[1] + b[4]) / 2; box([x - .008, y - .008, p.z, x + .008, y + .008, b[2]], HOT, {edge: null, list: out.top}); mark([b[0], b[1], p.z, b[3], b[4], p.z + .01], .01); }
    }
    if (hover?.node && !ghost.length && building) { const c = AX.map(a => (hover.node[a] + .5) / 4), n = hover.node.hit ? .07 : .045; box([...c.map(m => m - n), ...c.map(m => m + n)], HOT, {edge: null, list: out.top}); }
    else if (hover && !ghost.length && !hover.solid) { const p = hover.p; mark([p.x, p.y, p.z, p.x + 1, p.y + 1, p.z + .03]); }
    if (hot && tool === 'erase' && !stamp) { const q = picks.find(q => q.L === hot.L && q.k === hot.k); if (q) mark(q.b, .02, RED); }
    if (sel?.one) for (const k of sel.one.ks) { const it = d[sel.one.L][k], q = it && picks.find(q => q.L === sel.one.L && q.k === k); if (q) mark(q.b, .025); }
    else if (sel) mark([sel.x[0], sel.y[0], sel.z[0], sel.x[1] + 1, sel.y[1] + 1, sel.z[1] + 1], .02);
    upload();
  }
  function upload() {
    for (const n in out) { gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out[n]), gl.DYNAMIC_DRAW); count[n] = out[n].length / 9; }
    out = null;
    if (fresh) { fresh = false; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet); gl.generateMipmap(gl.TEXTURE_2D); }
  }

  /* Lo que obliga a rehacer la base. Toda edición terminada cambia el historial o la hora del plano. */
  const stateKey = () => [doc.id, doc.updated, undo.length, redo.length, level, ui.walls, ui.all, !!carry, dark.matches, ...['seeE', 'seeP', 'seeC', 'seeZ'].map(i => $(i).checked)].join();

  /* ---------- WebGL ---------- */
  function setup() {
    gl = cv.getContext('webgl', {antialias: true, alpha: false}); if (!gl) return false;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, `attribute vec3 p;attribute vec4 c;attribute vec2 t;uniform vec3 e,r,u,d;uniform vec2 k;uniform float f,b;varying vec4 vc;varying vec2 vt;
      void main(){vec3 q=p-e;gl_Position=vec4(dot(q,r)*k.x,dot(q,u)*k.y,-dot(q,d)/f-b/f,1.);vc=c;vt=t;}`));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision mediump float;uniform sampler2D s;varying vec4 vc;varying vec2 vt;
      void main(){float a=vc.a;if(vt.x>=0.)a*=texture2D(s,vt).a;gl_FragColor=vec4(vc.rgb,a);}`));
    ['p', 'c', 't'].forEach((n, i) => gl.bindAttribLocation(prog, i, n)); gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; return false; }
    for (const n of ['solid', 'lines', 'glass', 'ghost', 'top']) buf[n] = gl.createBuffer();
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); fresh = labels.size > 0;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    dirty = marks = true; return true;
  }
  function render() {
    const W = cv.clientWidth, H = cv.clientHeight, r = devicePixelRatio || 1; if (ui.mode !== 'iso' || !gl || gl.isContextLost() || !W || !H) return;
    for (const c of [cv, over]) if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
    if (dirty || sign !== signature()) build(); if (marks) { buildMarks(); marks = false; }
    const E = size; far = 20 + Math.hypot(E.x[1] - E.x[0] + 8, E.y[1] - E.y[0] + 8, E.z[1] - E.z[0] + 8) + Math.hypot(cam.x - E.x[0], cam.y - E.y[0], cam.z - E.z[0]);
    const B = basis(), D = dark.matches, bg = rgb(D ? '#181b1f' : '#fafbfb'), U = n => gl.getUniformLocation(prog, n);
    gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(...bg, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(prog);
    gl.uniform3fv(U('e'), eye()); gl.uniform3fv(U('r'), B.r); gl.uniform3fv(U('u'), B.u); gl.uniform3fv(U('d'), B.d); gl.uniform2f(U('k'), 2 * cam.s / W, 2 * cam.s / H); gl.uniform1f(U('f'), far);
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const pass = (n, mode, bias) => {
      if (!count[n]) return; gl.uniform1f(U('b'), bias); gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]);
      [[3, 0], [4, 12], [2, 28]].forEach(([size, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 36, at); }); gl.drawArrays(mode, 0, count[n]);
    };
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); pass('solid', gl.TRIANGLES, 0);
    gl.enable(gl.BLEND); gl.depthMask(false); pass('lines', gl.LINES, .012); pass('glass', gl.TRIANGLES, 0); pass('ghost', gl.TRIANGLES, 0);
    gl.disable(gl.DEPTH_TEST); pass('top', gl.TRIANGLES, 0); gl.depthMask(true);
    paper(B, W, H, r, D);
  }
  /* Encima del 3D: títulos de zona y brújula. */
  function paper(B, W, H, r, D) {
    const g = over.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.textAlign = 'center'; g.textBaseline = 'middle';
    const ink = D ? '#e8eaec' : '#1b1f23', bg = D ? '#181b1f' : '#fafbfb';
    for (const z of zonesIn({W: 'z', U: 'x', V: 'y', w: level})) {
      const [x, y] = project([(z.x[0] + z.x[1] + 1) / 2, (z.y[0] + z.y[1] + 1) / 2, level + .05], B); g.font = '700 14px system-ui'; const w = g.measureText(z.n).width + 12;
      g.fillStyle = bg; g.strokeStyle = ZONE_C[z.c][1]; g.lineWidth = 2; g.beginPath(); g.roundRect(x - w / 2, y - 11, w, 22, 5); g.fill(); g.stroke(); g.fillStyle = ink; g.fillText(z.n, x, y + 1);
    }
    const cx = 34, cy = H - 34, n = [-B.r[1], B.u[1]], m = Math.hypot(...n), [a, b] = [n[0] / m, n[1] / m];
    g.fillStyle = bg; g.strokeStyle = D ? '#8b949c' : '#6b737b'; g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, 25, 0, 7); g.fill(); g.stroke();
    g.fillStyle = D ? '#f08a55' : '#b4481a'; g.beginPath(); g.moveTo(cx + a * 3, cy + b * 3); g.lineTo(cx - a * 15 - b * 6, cy - b * 15 + a * 6); g.lineTo(cx - a * 15 + b * 6, cy - b * 15 - a * 6); g.fill();
    g.fillStyle = ink; g.font = '700 12px system-ui'; g.fillText('N', cx + a * 15, cy + b * 15);
  }

  /* ---------- Ratón y dedos ---------- */
  /* Rayo desde la cámara por un punto de la pantalla. */
  function ray(mx, my) {
    const B = basis(), a = (mx - cv.clientWidth / 2) / cam.s, b = (cv.clientHeight / 2 - my) / cam.s;
    return {o: eye().map((n, i) => n + B.r[i] * a + B.u[i] * b + B.d[i] * 1000), v: B.d.map(n => -n)};
  }
  /* Primera pieza que toca el rayo, con la distancia t y el eje de la cara por la que entra. */
  function cast({o, v}, ok = () => true) {
    let best = null, t0 = Infinity, axis = 2;
    for (const q of picks) {
      if (!ok(q)) continue; let lo = -Infinity, hi = Infinity, f = 2;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(v[i]) < 1e-9) { if (o[i] < q.b[i] || o[i] > q.b[i + 3]) { lo = Infinity; break; } continue; }
        const p = (q.b[i] - o[i]) / v[i], s = (q.b[i + 3] - o[i]) / v[i], n = Math.min(p, s); if (n > lo) { lo = n; f = i; } hi = Math.min(hi, Math.max(p, s));
      }
      if (lo <= hi && lo < t0) { t0 = lo; best = q; axis = f; }
    }
    return best && {q: best, t: t0, axis};
  }
  const pick = (mx, my) => cast(ray(mx, my))?.q ?? null;

  /* ---------- Construir ----------
     Una pieza se pega a la superficie que señala el ratón: suelo, lado o parte de arriba de un frame, o pared.
     Con «Techo» (o Mayús) cuelga del techo de la planta activa, esté o no construido.
     El resultado tiene la misma forma que target() en la planta, y así se comparten vista previa y edición. */
  const ceiling = () => (depth.plan === 'high') !== shift;
  const blocked = (k, it) => clashes(k, it).some(q => q !== k || doc.data.devs[q].t !== it.t);
  function aim(mx, my, lock = null) {
    mx += carry?.dx ?? 0; my += carry?.dy ?? 0;
    const R = ray(mx, my), P = PIECES[piece], up = !stamp && ceiling(), at = t => R.o.map((n, i) => n + R.v[i] * t), flat = z => (z - R.o[2]) / R.v[2];
    let axis = 'z', sign = 1, h, t;
    if (lock) { h = lock.h; sign = lock.sign; t = flat(h); }
    else if (stamp) t = flat(h = level);
    else if (up) { t = flat(h = level + 1); sign = -1; }
    else {
      const c = cast(R, q => !q.low && (q.L === 'cells' || q.L === 'faces'));
      h = level >= 0 && size.z[0] >= 0 ? 0 : level; t = flat(h);
      if (c && c.t <= t) {
        const p = parse(c.q.k); t = c.t; axis = c.q.L === 'faces' ? p.rest[0] : AX[c.axis]; sign = Math.sign(-R.v[AX.indexOf(axis)]) || 1;
        h = c.q.L === 'faces' ? p[axis] : p[axis] + (sign > 0 ? 1 : 0);
      }
    }
    const X = at(t), hit = {x: X[0], y: X[1], z: X[2]}, p = {};
    for (const a of AX) p[a] = a === axis ? sign > 0 ? h : h - 1 : Math.floor(hit[a] + (a === 'z' ? 1e-4 : 0));
    const room = p.z; if (up && P.layer !== 'dev' && P.layer !== 'line') p.z = h; // el techo es el suelo de la planta de encima
    // Paredes: cerca de un borde del suelo se levantan en él; en el centro hacen de suelo.
    let edge = false, side = 'z', hi = false;
    if (axis !== 'z') { edge = true; side = axis; hi = sign < 0; }
    else if (!up) {
      const u = hit.x - p.x, n = hit.y - p.y, e = [[u, 'x', false], [1 - u, 'x', true], [n, 'y', false], [1 - n, 'y', true]].sort((a, b) => a[0] - b[0])[0];
      if (e[0] < .3) { edge = true; side = e[1]; hi = e[2]; }
    }
    const m = P.dim ? dimOf(made()) : {x: 1, y: 1, z: 1}, c = {};
    for (const a of AX) c[a] = a === axis ? sign > 0 ? h * 4 : h * 4 - m[a] : Math.round(hit[a] * 4 - m[a] / 2);
    if (axis !== 'z') c.z = Math.max(room * 4, Math.min(room * 4 + 4 - m.z, c.z));
    const v = views.plan;
    return {v, a: {...axes(v), w: p.z}, u: p.x, n: p.y, p, edge, axis: side, hi, high: up, cell: key(p), face: faceKey(p, side, hi), dev: smallKey(c), at: {x: hit.x * 4, y: hit.y * 4, z: hit.z * 4},
      mx: px(v, hit.x), my: v.oy + hit.y * v.s, solid: true, lock: up ? {h, sign} : {h: p.z, sign: 1}, node: P.layer === 'line' ? node(mx, my, c) : null};
  }
  /* Casilla para cables y tuberías: se engancha a una conexión o a una línea del mismo tipo. */
  function node(mx, my, c) {
    const kind = PIECES[piece].k, B = basis(); let best = null, near = 13;
    for (const k in doc.data.devs) if (shown(parse(k).z)) for (const q of portsOf(k, doc.data.devs[k])) {
      if (q.kind !== kind) continue; const [x, y] = project(AX.map(a => (q.in[a] + .5 + (a === q.axis ? q.dir * .5 : 0)) / 4), B), d = Math.hypot(x - mx, y - my); if (d < near) { near = d; best = q; }
    }
    if (best) return {...best.out, hit: true, port: best};
    const l = cast(ray(mx, my)); if (l?.q.L === 'lines' && l.q.k.endsWith(kind)) {
      const far = q => { const [x, y] = project(AX.map(a => (q[a] + .5) / 4), B); return Math.hypot(x - mx, y - my); }; return {...lineEnds(l.q.k).sort((a, b) => far(a) - far(b))[0], hit: true};
    }
    return c;
  }
  /* La planta activa sube si se construye por encima, para que se vea; nunca baja. */
  const raise = t => { if (!t.high) level = Math.max(level, t.p.z); cut.x = t.p.x; cut.y = t.p.y; };
  function place(t) {
    const L = LAYER_OF[PIECES[piece].layer], k = L === 'cells' ? t.cell : L === 'faces' ? t.face : t.dev;
    if (L === 'devs' && blocked(k, made())) return toast('Ahí ya hay una máquina. Bórrala antes o busca otro hueco.');
    edit(() => { put(L, k); raise(t); });
  }
  const isLine = () => PIECES[piece].layer === 'line', builds = () => tool === 'paint' || tool === 'rect';
  function click(x, y) {
    hot = pick(x, y);
    if (carry) { hover = aim(x, y); dropCarry(hover, true); return over3d(); }
    if (stamp) { hover = aim(x, y); return placeStamp(hover); }
    if (tool === 'erase') { const q = hot; if (q) { hot = null; edit(() => { delete doc.data[q.L][q.k]; }); } }
    else if (tool === 'color') hot?.L === 'lines' ? paintLine(hot.k) : toast('Pulsa sobre un cable o una tubería para pintar toda su línea.');
    else if (builds()) place(aim(x, y));
    else if (tool === 'select' && hot) { sel = selOf(hot.L, hot.k, 'plan'); if (hot.L === 'devs') showInPlan(hot.k); refresh(); }
    else { sel = null; refresh(); }
    over3d();
  }
  /* Sin nada en el ratón: arrastrar una máquina, o lo que ya está seleccionado, lo mueve; en otro sitio, gira la vista. */
  const movable = q => !!q && (q.L === 'devs' || isSel(q) || !!sel && !sel.one && inBox(q.L, q.k, sel));
  function lifted(x, y) {
    const q = grab.item; if (!isSel(q) && !(sel && !sel.one && inBox(q.L, q.k, sel))) sel = selOf(q.L, q.k, 'plan');
    if (!pickUp()) return false; drag = {v: views.plan, mode: 'carry'}; grab.carry = true;
    if (carry.L) { const [ax, ay] = project(anchor(carry)); carry.dx = ax - x; carry.dy = ay - y; }
    else { const t = aim(x, y); stamp.grab = Object.fromEntries(AX.map(a => [a, t.p[a] - stamp.origin.b[a]])); }
    return true;
  }
  /* Punto por el que una pieza toca su superficie: apuntando ahí se queda donde estaba. */
  function anchor({L, k, it}) {
    const p = parse(k), f = p.rest[0];
    if (L === 'cells') return [p.x + .5, p.y + .5, p.z];
    if (L === 'faces') {
      if (f === 'z') return [p.x + .5, p.y + .5, p.z];
      const on = doc.data.cells[key(mod(p, 'z', p.z - 1))] || doc.data.faces[key(p, 'z')], n = on ? .05 : -.05; return f === 'x' ? [p.x + n, p.y + .5, p.z] : [p.x + .5, p.y + n, p.z];
    }
    const b = devBox(k, it), c = AX.map(a => (b[a][0] + b[a][1]) / 8); if (b.z[0] % 4 === 0) c[2] = b.z[0] / 4; else if (depth.plan === 'high') c[2] = b.z[1] / 4;
    else { const d = basis().d, w = walls(k, it).find(([a, hi]) => d[AX.indexOf(a)] * (hi ? -1 : 1) > 0); if (w) c[AX.indexOf(w[0])] = b[w[0]][w[1]] / 4; }
    return c;
  }
  /* Actualiza lo señalado y la vista previa con la última posición del ratón. */
  function over3d() {
    if (!mouse || !inside) return; const [x, y] = mouse; hot = pick(x, y); hover = null;
    if (stamp) hot = null, hover = aim(x, y);
    else if (builds()) { hover = aim(x, y); hot = null; }
    cv.style.cursor = hover ? 'crosshair' : hot && tool !== 'zone' ? movable(hot) && tool === 'select' ? 'move' : 'pointer' : ''; say(); draw();
  }
  /* Lados en los que una máquina toca una pared o un frame. */
  function walls(k, it) {
    const p = parse(k), b = devBox(k, it), cells = AX.map(a => [Math.floor(b[a][0] / 4), Math.floor((b[a][1] - 1) / 4)]);
    return [['x', 0, 'oeste'], ['x', 1, 'este'], ['y', 0, 'norte'], ['y', 1, 'sur']].filter(([a, hi]) => { if (b[a][hi] % 4) return false; const n = {x: cells[0][hi], y: cells[1][hi], z: p.z}, o = mod(n, a, n[a] + (hi ? 1 : -1)); return doc.data.cells[key(o)] || doc.data.faces[key(hi ? o : n, a)]; });
  }
  function where(k, it) {
    const p = parse(k), b = devBox(k, it), low = b.z[0] - p.z * 4, r = [!low ? 'en el suelo' : b.z[1] % 4 === 0 ? 'junto al techo' : `a ${fmt(low / 2)} m del suelo`];
    const at = walls(k, it).map(s => s[2]);
    if (at.length) r.push('contra la pared ' + at.join(' y ')); r.push(`x ${p.x}, y ${p.y}, planta ${p.z}`); return r.join(' · ');
  }
  function say() {
    const w = $('wIso'), P = PIECES[piece], q = hot && doc.data[hot.L][hot.k] ? hot : null;
    if (stamp && hover) return w.textContent = `${drag?.mode === 'carry' ? 'Suelta para dejar' : 'Clic para colocar'} ${stamp.name}`;
    if (hover?.solid && builds()) {
      if (isLine()) return w.textContent = drag ? `${fmt(dragRoute().length / 2)} m` : hover.node.port ? portName(hover.node.port) + ' · arrastra para trazar' : `Arrastra para trazar: ${P.n}`;
      if (tool === 'rect' && P.layer !== 'dev') return w.textContent = `Arrastra para colocar varias: ${P.n}`;
      return w.textContent = `${drag?.mode === 'carry' ? 'Suelta para dejar' : 'Clic para colocar'}: ${P.n} · ` + (P.dim ? where(hover.dev, made()) : `x ${hover.p.x}, y ${hover.p.y}, planta ${hover.p.z}`);
    }
    if (!q) return w.textContent = 'Arrastra para girar · botón derecho para mover';
    const it = doc.data[q.L][q.k], p = parse(q.k);
    w.textContent = (tool === 'erase' ? 'Clic para borrar: ' : '') + PIECES[it.t].n + ' · ' + (q.L === 'devs' ? where(q.k, it) : `x ${p.x}, y ${p.y}, planta ${p.z}`) + (tool === 'select' ? movable(q) ? ' · arrastra para mover' : ' · clic para seleccionar' : '');
  }
  const local = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function init() {
    cv = $('c3d'); over = $('o3d'); if (!setup()) return false;
    cv.addEventListener('webglcontextlost', e => e.preventDefault()); cv.addEventListener('webglcontextrestored', () => { setup(); render(); });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    const wheel = {t: 0, mouse: false};
    cv.addEventListener('wheel', e => {
      e.preventDefault(); const [x, y] = local(e);
      if (e.timeStamp - wheel.t > 250) wheel.mouse = isMouseWheel(e); wheel.t = e.timeStamp;
      if (e.ctrlKey) zoomAt(x, y, Math.exp(-Math.max(-30, Math.min(30, e.deltaY)) * .01));
      else if (wheel.mouse && !e.shiftKey) zoomAt(x, y, Math.exp(-Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 30 : 1))) * .0015));
      else pan(-(e.deltaX || (e.shiftKey ? e.deltaY : 0)), e.shiftKey ? 0 : -e.deltaY);
      planS = views.plan.s; draw();
    }, {passive: false});
    let g0 = 1; cv.addEventListener('gesturestart', e => { e.preventDefault(); g0 = 1; });
    cv.addEventListener('gesturechange', e => { e.preventDefault(); zoomAt(...local(e), e.scale / g0); g0 = e.scale; planS = views.plan.s; draw(); });
    for (const n of ['keydown', 'keyup']) addEventListener(n, e => { if (e.key === 'Shift') { shift = n === 'keydown'; ui.mode === 'iso' && (inside ? !grab && over3d() : draw()); } });
    addEventListener('blur', () => { shift = false; });
    cv.addEventListener('pointerdown', e => {
      const [x, y] = local(e); shift = e.shiftKey; cv.setPointerCapture(e.pointerId); document.activeElement?.blur(); cancelAnimationFrame(anim); goal = null;
      if (e.pointerType === 'touch') { touches.set(e.pointerId, [x, y]); pinch = null; if (touches.size > 1) { cancelDrag(); if (grab?.carry) cancelCarry(); grab = null; hover = null; return draw(); } }
      if (grab) return; if (e.button) e.preventDefault(); mouse = [x, y]; inside = true;
      grab = {x, y, x0: x, y0: y, moved: false, pan: e.button === 2 || space, button: e.button};
      if (!e.button && !space && !stamp && !carry && tool === 'select') { const q = pick(x, y); if (movable(q)) grab.item = q; }
      if (!e.button && !space && !stamp && !carry && builds() && (isLine() || tool === 'rect' && PIECES[piece].layer !== 'dev')) {
        const t = hover = aim(x, y); hot = null; begin(); grab.build = true;
        drag = isLine() ? {v: views.plan, mode: 'line', a: {U: 'x', V: 'y', W: 'z'}, from: t.node, to: t.node} : {v: views.plan, mode: 'rect', from: t, to: t}; draw();
      } else cv.style.cursor = 'grabbing';
    });
    cv.addEventListener('pointermove', e => {
      const [x, y] = local(e); inside = true;
      if (touches.has(e.pointerId)) {
        touches.set(e.pointerId, [x, y]);
        if (touches.size === 2) {
          const [p, q] = [...touches.values()], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], d = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
          if (pinch) { pan(m[0] - pinch.m[0], m[1] - pinch.m[1]); zoomAt(...m, d / pinch.d); planS = views.plan.s; }
          pinch = {m, d}; return draw();
        }
      }
      mouse = [x, y]; shift = e.shiftKey;
      if (!grab) return over3d();
      if (grab.build) {
        if (!drag) return; hover = aim(x, y, drag.mode === 'rect' ? drag.from.lock : null);
        if (drag.mode === 'rect') drag.to = hover;
        else {
          const {from} = drag, n = hover.node, dx = Math.abs(n.x - from.x), dy = Math.abs(n.y - from.y); drag.to = {...n, hit: true}; drag.down = n.z < from.z; // baja antes de avanzar, para no quedar en el aire
          if (!dx && !dy) drag.first = null; else drag.first ??= dy > dx ? 'y' : 'x';
        }
        say(); return draw();
      }
      if (!grab.moved && Math.hypot(x - grab.x0, y - grab.y0) < 4) return; if (!grab.moved) {
        grab.moved = true; hover = null; hot = null; if (grab.item && lifted(grab.x0, grab.y0)) renderSel();
      }
      if (grab.carry) { if (carry) hover = aim(x, y); say(); return draw(); }
      if (grab.pan) pan(x - grab.x, y - grab.y); else { cam.yaw -= (x - grab.x) * .008; cam.pitch = Math.min(1.5, Math.max(.2, cam.pitch + (y - grab.y) * .006)); }
      grab.x = x; grab.y = y; draw();
    });
    const up = e => {
      touches.delete(e.pointerId); pinch = null; const g = grab; grab = null; cv.style.cursor = '';
      if (!g) return;
      if (g.build) {
        if (e.type === 'pointercancel') cancelDrag(); if (!drag) return refresh();
        const t = drag.mode === 'rect' ? drag.from : null; applyDrag(); if (t) raise(t); else raise({p: {x: Math.floor(drag.to.x / 4), y: Math.floor(drag.to.y / 4), z: Math.floor(Math.max(drag.from.z, drag.to.z) / 4)}});
        drag = null; sel = null; commit(); return e.pointerType === 'touch' ? (hover = null, draw()) : over3d();
      }
      if (g.carry) {
        const [x, y] = local(e); if (carry) { if (e.type === 'pointercancel' || x < 0 || y < 0 || x > cv.clientWidth || y > cv.clientHeight) cancelCarry(); else dropCarry(aim(x, y)); }
        refresh(); return e.pointerType === 'touch' ? (inside = false, hover = null, draw()) : over3d();
      }
      if (e.type === 'pointercancel') return;
      if (!g.moved && !g.button && !g.pan) click(...local(e)); else if (!g.moved && g.button === 2) letGo();
      if (e.pointerType === 'touch') { inside = false; hover = null; draw(); } else over3d();
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { inside = false; if (!grab) { hot = hover = null; say(); draw(); } });
    say(); return true;
  }
  /* Si la máquina elegida queda fuera de la planta, la planta va hasta ella. */
  function showInPlan(k) {
    const v = views.plan, b = devBox(k, doc.data.devs[k]), x = v.ox + (b.x[0] + b.x[1]) / 8 * v.s, y = v.oy + (b.y[0] + b.y[1]) / 8 * v.s;
    if (x > 30 && y > 24 && x < v.cv.clientWidth && y < v.cv.clientHeight) return; v.ox += v.cv.clientWidth / 2 - x; v.oy += v.cv.clientHeight / 2 - y; sync(v);
  }
  return {
    init, turn, fit, lift, raise, anchor, cam, project, pick, aim, rehover: over3d,
    get ok() { return !!gl; }, get inside() { return inside && ui.mode === 'iso'; }, get hot() { return ui.mode === 'iso' && inside ? hot : null; }, get picks() { return picks; },
    sync: () => fromPlan(), redraw() { marks = true; if (drag && (drag.mode === 'paint' || drag.mode === 'erase') || stamped !== stateKey()) dirty = true; if (hot && !doc.data[hot.L][hot.k]) { hot = null; say(); } render(); },
    arrow(dx, dy) { pan(dx * 60, dy * 60); draw(); }, zoom(f) { zoomAt(cv.clientWidth / 2, cv.clientHeight / 2, f); planS = views.plan.s; draw(); },
  };
})();
