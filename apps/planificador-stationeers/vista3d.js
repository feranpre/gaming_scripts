'use strict';
/* Vista 3D isométrica del panel inferior, con WebGL y sin bibliotecas. Solo muestra: se edita en la planta o en el corte.
   Unidades: 1 = una casilla de 2 m; x este, y sur, z arriba, como en app.js, que se carga después de este archivo.
   La cámara mira desde yaw (0 = sur, 90° = este) con una inclinación pitch y proyección ortográfica. */
const V3 = (() => {
  const QUARTER = Math.PI / 2, STUB = .1;
  const cam = {yaw: Math.PI / 4, pitch: .62, x: .5, y: .5, s: 50};
  let gl = null, cv, over, prog, tex, buf = {}, count = {}, far = 100, picks = [], sign = '', anim = 0, goal = null, stamped = '', size = null, marks = true, dirty = true;
  let hot = null, inside = false, drag = null, pinch = null; const touches = new Map();

  /* ---------- Cámara ---------- */
  const basis = () => {
    const S = Math.sin(cam.yaw), C = Math.cos(cam.yaw), s = Math.sin(cam.pitch), c = Math.cos(cam.pitch);
    return {r: [C, -S, 0], u: [-S * s, -C * s, c], d: [S * c, C * c, s]};
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const eye = () => [cam.x, cam.y, level + .4];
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
    cam.x = (b.x[0] + b.x[1] + 1) / 2; cam.y = (b.y[0] + b.y[1] + 1) / 2;
    const B = basis(), e = eye(), top = Math.max(b.z[0], ui.all ? b.z[1] : Math.min(b.z[1], level)) + 1; let w = 1, h = 1;
    for (const x of [b.x[0], b.x[1] + 1]) for (const y of [b.y[0], b.y[1] + 1]) for (const z of [Math.max(b.z[0], level - 1), top]) {
      const q = [x - e[0], y - e[1], z - e[2]]; w = Math.max(w, Math.abs(dot(q, B.r))); h = Math.max(h, Math.abs(dot(q, B.u)));
    }
    cam.s = Math.max(14, Math.min(110, ((cv.clientWidth || 600) / 2 - 24) / w, ((cv.clientHeight || 300) / 2 - 18) / h)); planS = views.plan.s;
  }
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
      picks.push({b, L: 'cells', k});
    }
    for (const k in d.faces) { const p = parse(k), f = p.rest[0]; if (!shown(p.z)) continue; const s = low.face(p, f); face(p, f, d.faces[k], s); picks.push({b: faceBox(p, f, s ? STUB : 1), L: 'faces', k}); }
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
    const mark = (b, t = .014) => beams(b, t, HOT, out.top), ghost = preview();
    for (const [L, k, it] of ghost) {
      const p = parse(k), b = L === 'cells' ? [p.x, p.y, p.z, p.x + 1, p.y + 1, p.z + 1] : L === 'faces' ? faceBox(p, p.rest[0]) : L === 'devs' ? devSolid(k, it) : lineBox(k, it);
      box(b, rgb(PIECES[it.t].c), {a: .55, edge: null, list: out.ghost}); if (ghost.length < 60 || L === 'devs') mark(b);
    }
    if (hover && !ghost.length) { const p = hover.p; mark([p.x, p.y, p.z, p.x + 1, p.y + 1, p.z + .03]); }
    if (sel?.dev) { if (d.devs[sel.dev]) mark(devSolid(sel.dev, d.devs[sel.dev]), .025); }
    else if (sel) mark([sel.x[0], sel.y[0], sel.z[0], sel.x[1] + 1, sel.y[1] + 1, sel.z[1] + 1], .02);
    upload();
  }
  function upload() {
    for (const n in out) { gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out[n]), gl.DYNAMIC_DRAW); count[n] = out[n].length / 9; }
    out = null;
    if (fresh) { fresh = false; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet); gl.generateMipmap(gl.TEXTURE_2D); }
  }

  /* Lo que obliga a rehacer la base. Toda edición terminada cambia el historial o la hora del plano. */
  const stateKey = () => [doc.id, doc.updated, undo.length, redo.length, level, ui.walls, ui.all, dark.matches, ...['seeE', 'seeP', 'seeC', 'seeZ'].map(i => $(i).checked)].join();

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
    const E = size; far = 20 + Math.hypot(E.x[1] - E.x[0] + 8, E.y[1] - E.y[0] + 8, E.z[1] - E.z[0] + 8) + Math.hypot(cam.x - E.x[0], cam.y - E.y[0], level - E.z[0]);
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
  function pick(mx, my) {
    const B = basis(), a = (mx - cv.clientWidth / 2) / cam.s, b = (cv.clientHeight / 2 - my) / cam.s, o = eye().map((n, i) => n + B.r[i] * a + B.u[i] * b + B.d[i] * 1000); let best = null, t0 = Infinity;
    for (const q of picks) {
      let lo = -Infinity, hi = Infinity;
      for (let i = 0; i < 3; i++) {
        const v = -B.d[i]; if (Math.abs(v) < 1e-9) { if (o[i] < q.b[i] || o[i] > q.b[i + 3]) { lo = Infinity; break; } continue; }
        const p = (q.b[i] - o[i]) / v, s = (q.b[i + 3] - o[i]) / v; lo = Math.max(lo, Math.min(p, s)); hi = Math.min(hi, Math.max(p, s));
      }
      if (lo <= hi && lo < t0) { t0 = lo; best = q; }
    }
    return best;
  }
  function say(q) {
    if (!q || !doc.data[q.L][q.k]) return $('wIso').textContent = 'Arrastra para girar · clic en una máquina para seleccionarla';
    const it = doc.data[q.L][q.k], P = PIECES[it.t], p = parse(q.k), r = [P.n]; if (q.L === 'devs') {
      const b = devBox(q.k, it), low = b.z[0] - p.z * 4, side = [[b.x[0] % 4 === 0, 'x', 0, 'oeste'], [b.x[1] % 4 === 0, 'x', 1, 'este'], [b.y[0] % 4 === 0, 'y', 0, 'norte'], [b.y[1] % 4 === 0, 'y', 1, 'sur']];
      r.push(!low ? 'en el suelo' : b.z[1] % 4 === 0 ? 'junto al techo' : `a ${fmt(low / 2)} m del suelo`);
      const c = devCells(q.k), at = side.filter(([on, a, hi]) => { if (!on) return false; const n = {x: c.x[hi], y: c.y[hi], z: p.z}, out = mod(n, a, n[a] + (hi ? 1 : -1)); return doc.data.cells[key(out)] || doc.data.faces[key(hi ? out : n, a)]; }).map(s => s[3]);
      if (at.length) r.push('contra la pared ' + at.join(' y '));
    }
    r.push(`x ${p.x}, y ${p.y}, planta ${p.z}`); $('wIso').textContent = r.join(' · ');
  }
  const local = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function point(q) { if (q?.k === hot?.k && q?.L === hot?.L) return; hot = q; say(q); render(); renderPlan(); } // la planta resalta lo señalado aquí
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
    cv.addEventListener('pointerdown', e => {
      const [x, y] = local(e); cv.setPointerCapture(e.pointerId); document.activeElement?.blur(); cancelAnimationFrame(anim); goal = null;
      if (e.pointerType === 'touch') { touches.set(e.pointerId, [x, y]); pinch = null; if (touches.size > 1) { drag = null; return; } }
      if (drag) return; if (e.button) e.preventDefault();
      drag = {x, y, x0: x, y0: y, moved: false, pan: e.button === 1 || e.button === 2 || space}; cv.style.cursor = 'grabbing';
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
      if (!drag) return point(pick(x, y));
      if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) < 4) return; drag.moved = true;
      if (drag.pan) { pan(x - drag.x, y - drag.y); draw(); }
      else { cam.yaw -= (x - drag.x) * .008; cam.pitch = Math.min(1.5, Math.max(.2, cam.pitch + (y - drag.y) * .006)); render(); }
      drag.x = x; drag.y = y;
    });
    const up = e => {
      touches.delete(e.pointerId); pinch = null; cv.style.cursor = ''; const d = drag; drag = null;
      if (!d || d.moved || d.pan || e.type === 'pointercancel') return;
      const q = pick(...local(e)); hot = q; say(q);
      if (q?.L === 'devs') { sel = {...devCells(q.k), by: 'plan', dev: q.k}; level = parse(q.k).z; showInPlan(q.k); } else sel = null;
      refresh();
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { inside = false; if (!drag) point(null); });
    say(null); return true;
  }
  /* Si la máquina elegida queda fuera de la planta, la planta va hasta ella. */
  function showInPlan(k) {
    const v = views.plan, b = devBox(k, doc.data.devs[k]), x = v.ox + (b.x[0] + b.x[1]) / 8 * v.s, y = v.oy + (b.y[0] + b.y[1]) / 8 * v.s;
    if (x > 30 && y > 24 && x < v.cv.clientWidth && y < v.cv.clientHeight) return; v.ox += v.cv.clientWidth / 2 - x; v.oy += v.cv.clientHeight / 2 - y; sync(v);
  }
  return {
    init, turn, fit, cam, project, pick,
    get ok() { return !!gl; }, get inside() { return inside && ui.mode === 'iso'; }, get hot() { return ui.mode === 'iso' ? hot : null; }, get picks() { return picks; },
    sync: () => fromPlan(), redraw() { marks = true; if (before !== null || stamped !== stateKey()) dirty = true; if (hot && !doc.data[hot.L][hot.k]) { hot = null; say(null); } render(); },
    arrow(dx, dy) { pan(dx * 60, dy * 60); draw(); }, zoom(f) { zoomAt(cv.clientWidth / 2, cv.clientHeight / 2, f); planS = views.plan.s; draw(); },
  };
})();
