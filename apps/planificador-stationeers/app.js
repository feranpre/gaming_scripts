'use strict';
/* Coordenadas: x hacia el este, y hacia el sur, z hacia arriba. Una casilla = rejilla grande (2 m).
   cells["x,y,z"]           pieza que ocupa la casilla entera (frames)
   faces["x,y,z,eje"]       pieza en una cara: eje x = cara oeste, y = cara norte, z = suelo.
                            La cara este/sur/techo es la oeste/norte/suelo de la casilla vecina.
   Rejilla pequeña: sus puntos están cada 0,5 m, y el 0 de cada casilla cae justo en su borde, dentro de la pared.
   Entre dos bordes quedan tres puntos (1, 2 y 3): por eso caben tres equipos pequeños por lado, no cuatro.
   devs["x,y,z,a,b,c"]      equipo en la rejilla pequeña (a, b, c de 0 a 3); los de un solo punto no usan el borde.
                            La clave es la esquina oeste/norte/suelo; r son los giros de 90° (0 = frente al sur).
   lines["x,y,z,a,b,c,eje,k"] tramo de cable o tubería desde ese punto hasta el siguiente en el eje;
                            k = e (eléctrico), g (gas) o l (líquido); p = pintura.
   zones [{id, n, c, h, x, y, z}] zonas con título: nombre, color, oculta y límites [desde, hasta] en casillas. Solo son anotaciones. */
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const AX = ['x', 'y', 'z'], LAYERS = ['cells', 'faces', 'devs', 'lines'];
const LAYER_OF = {cell: 'cells', face: 'faces', dev: 'devs', line: 'lines'};
const FORMAT = 'stationeers-planificador';
const clone = o => JSON.parse(JSON.stringify(o));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const empty = () => ({cells: {}, faces: {}, devs: {}, lines: {}, zones: []});
const mod = (o, k, v) => ({...o, [k]: v});

/* ---------- Estado ---------- */
let lib = [], doc = null, undo = [], redo = [];
// tool: 'paint' o 'rect' = se lleva una pieza en el ratón; 'select' = no se lleva nada.
let tool = 'select', piece = 'frame_steel', stage = 3, rot = 0, color = 6, level = 0;
let cut = {dir: 'x', x: 0, y: 0};
let depth = {plan: 'low', cut: 'low'}, sel = null, stamp = null, hover = null, drag = null;
const TOOLS = [['paint', 'Colocar', 'B'], ['rect', 'Rectángulo', 'F'], ['erase', 'Borrar', 'E'], ['color', 'Pintar', 'P'], ['select', 'Seleccionar', 'S'], ['zone', 'Zona', 'Z'], ['cut', 'Mover corte', 'C']];
const ZONE_C = [['Verde', '#2f9e44'], ['Azul', '#1c7ed6'], ['Naranja', '#e8590c'], ['Morado', '#9c36b5'], ['Turquesa', '#0c8599'], ['Rosa', '#d6336c'], ['Amarillo', '#e0a100'], ['Gris', '#66707a']];
let zone = null; // id de la zona abierta en el panel

/* ---------- Guardado ---------- */
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const ui = {l: 264, r: 272, hl: false, hr: false, split: .5, mode: 'iso', walls: 'cut', all: false, open: ['Frames', 'Paredes', 'Puertas'], ...store.get('sbp.ui')};
let saveTimer = 0, toastTimer = 0;
function flush() {
  if (carry) { saveTimer = setTimeout(flush, 300); return; } // a medio mover: se guarda al soltar
  clearTimeout(saveTimer); saveTimer = 0;
  if (!store.set('sbp.lib', lib) || !store.set('sbp.active', doc.id))
    toast('El navegador no ha podido guardar. Exporta el plano a un archivo para no perderlo.');
}
function save() { doc.updated = Date.now(); clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); }
addEventListener('pagehide', () => { cancelCarry(); if (saveTimer) flush(); });
// Con dos pestañas abiertas, la última en guardar pisaría a la otra: se avisa.
addEventListener('storage', e => e.key === 'sbp.lib' && toast('El planificador está abierto en otra pestaña. Usa solo una para no perder cambios.'));
function toast(t) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }

/* ---------- Historial ---------- */
let before = null;
const begin = () => { cancelCarry(); before = JSON.stringify(doc.data); };
function commit(redraw = refresh) {
  if (before === null) return;
  if (before !== JSON.stringify(doc.data)) { undo.push(before); if (undo.length > 100) undo.shift(); redo = []; save(); }
  before = null; redraw();
}
const edit = fn => { begin(); fn(); commit(); };
function travel(from, to) { if (carry) return letGo(); if (!from.length || drag) return; to.push(JSON.stringify(doc.data)); doc.data = JSON.parse(from.pop()); save(); refresh(); }

/* ---------- Geometría de datos ---------- */
const parse = k => { const p = k.split(','); return {x: +p[0], y: +p[1], z: +p[2], rest: p.slice(3)}; };
const inBox = (layer, k, b) => {
  const p = parse(k);
  if (layer === 'lines') return lineEnds(k).every(q => AX.every(a => Math.floor(q[a] / 4) >= b[a][0] && Math.floor(q[a] / 4) <= b[a][1]));
  return AX.every(a => p[a] >= b[a][0] && p[a] <= b[a][1] + (layer === 'faces' && p.rest[0] === a ? 1 : 0));
};
function extent(data) {
  const b = {x: [Infinity, -Infinity], y: [Infinity, -Infinity], z: [Infinity, -Infinity]};
  let any = false;
  const grow = (a, lo, hi) => { b[a][0] = Math.min(b[a][0], lo); b[a][1] = Math.max(b[a][1], hi); };
  for (const k in data.cells) { any = true; const p = parse(k); for (const a of AX) grow(a, p[a], p[a]); }
  for (const k in data.devs) { any = true; const q = devBox(k, data.devs[k]); for (const a of AX) grow(a, Math.floor(q[a][0] / 4), Math.floor((q[a][1] - 1) / 4)); }
  for (const k in data.lines) { any = true; for (const q of lineEnds(k)) for (const a of AX) grow(a, Math.floor(q[a] / 4), Math.floor(q[a] / 4)); }
  // Una pared en el borde ya queda cubierta por la casilla de al lado; solo amplía si no lo está.
  for (const k in data.faces) {
    any = true; const p = parse(k), f = p.rest[0];
    for (const a of AX) {
      if (a !== f) { b[a][0] = Math.min(b[a][0], p[a]); b[a][1] = Math.max(b[a][1], p[a]); }
      else { if (p[a] < b[a][0] && p[a] > b[a][1]) { b[a] = [p[a], p[a]]; } else { if (p[a] < b[a][0]) b[a][0] = p[a]; if (p[a] > b[a][1] + 1) b[a][1] = p[a] - 1; } }
    }
  }
  return any ? b : null;
}
function extract(data, b) {
  const o = empty();
  for (const L of LAYERS) for (const k in data[L]) if (inBox(L, k, b)) {
    const p = parse(k); o[L][[p.x - b.x[0], p.y - b.y[0], p.z - b.z[0], ...p.rest].join()] = {...data[L][k]};
  }
  o.zones = data.zones.filter(z => AX.every(a => z[a][0] >= b[a][0] && z[a][1] <= b[a][1])).map(z => shiftZone(z, b));
  return o;
}
const shiftZone = (z, b, dir = -1) => ({...clone(z), ...Object.fromEntries(AX.map((a, i) => [a, z[a].map(n => n + dir * b[a][0])]))});
const sizeOf = b => AX.map(a => b[a][1] - b[a][0] + 1);
/* Cables y tuberías: extremos de un tramo en casillas de 0,5 m. */
function lineEnds(k) { const p = parse(k), q = {}; AX.forEach((a, i) => q[a] = p[a] * 4 + +p.rest[i]); return [q, mod(q, p.rest[3], q[p.rest[3]] + 1)]; }
const nodeId = (q, kind) => [q.x, q.y, q.z, kind].join();
const lineKey = (q, axis, kind) => smallKey(q) + ',' + axis + ',' + kind;
/* Una máquina corta la línea: a cada lado hay una red distinta. */
function cutNodes() {
  const s = new Set();
  for (const k in doc.data.devs) { const it = doc.data.devs[k]; if (PIECES[it.t].clamp) continue; const b = devBox(k, it);
    for (let x = b.x[0]; x < b.x[1]; x++) for (let y = b.y[0]; y < b.y[1]; y++) for (let z = b.z[0]; z < b.z[1]; z++) s.add([x, y, z].join()); }
  return s;
}
/* Todos los tramos conectados con uno dado. */
function network(k0) {
  const L = doc.data.lines, stop = cutNodes(), out = new Set([k0]), todo = [k0], kind = k0.slice(-1);
  while (todo.length) for (const q of lineEnds(todo.pop())) {
    if (stop.has([q.x, q.y, q.z].join())) continue;
    for (const a of AX) for (const k of [lineKey(q, a, kind), lineKey(mod(q, a, q[a] - 1), a, kind)]) if (L[k] && !out.has(k)) { out.add(k); todo.push(k); }
  }
  return out;
}
/* Casillas de 0,5 m que ocupa cada tipo de línea, sin contar las que quedan dentro de una máquina. */
function lineCells(keys = Object.keys(doc.data.lines)) {
  const seen = new Map(), stop = cutNodes();
  for (const k of keys) for (const q of lineEnds(k)) if (!stop.has([q.x, q.y, q.z].join())) seen.set(nodeId(q, k.slice(-1)), doc.data.lines[k].t);
  return seen;
}
/* Máquinas: medidas en casillas de 0,5 m según su giro, y volumen que ocupan. */
const dimOf = it => { const [w, d, h] = PIECES[it.t].dim; return it.r % 2 ? {x: d, y: w, z: h} : {x: w, y: d, z: h}; };
function devBox(k, it) { const p = parse(k), m = dimOf(it), o = {}; AX.forEach((a, i) => { const n = p[a] * 4 + +p.rest[i]; o[a] = [n, n + m[a]]; }); return o; }
const isSmall = it => Math.max(...PIECES[it.t].dim) === 1;
/* Lados en los que una máquina toca una pared o un frame. */
function walls(k, it) {
  const p = parse(k), b = devBox(k, it), cells = AX.map(a => [Math.floor(b[a][0] / 4), Math.floor((b[a][1] - 1) / 4)]);
  return [['x', 0, 'oeste'], ['x', 1, 'este'], ['y', 0, 'norte'], ['y', 1, 'sur']].filter(([a, hi]) => {
    if ((b[a][hi] - (hi ? 0 : 1)) % 4) return false;
    const n = {x: cells[0][hi], y: cells[1][hi], z: p.z}, o = mod(n, a, n[a] + (hi ? 1 : -1)); return doc.data.cells[key(o)] || doc.data.faces[key(hi ? o : n, a)];
  });
}
/* Volumen que se dibuja, en pasos de 0,5 m. Una máquina se apoya en el suelo; un equipo pequeño llega hasta el suelo, la pared o el techo que toca. */
function body(k, it) {
  const b = devBox(k, it), o = Object.fromEntries(AX.map(a => [a, [b[a][0] - .5, b[a][1] - .5]])), small = isSmall(it);
  if (b.z[0] % 4 === 1 || b.z[0] % 4 === -3) o.z = [b.z[0] - 1, b.z[1] - (b.z[1] - b.z[0] > 1 ? 1 : .5)];
  else if (small) { const w = walls(k, it)[0]; if (w) o[w[0]][w[1]] += w[1] ? .5 : -.5; else if (b.z[1] % 4 === 0) o.z[1] += .5; }
  return o;
}
/* ¿Atraviesa la máquina una pared o el lateral de un frame? c = primer punto, m = medidas. */
function jams(c, m) {
  const d = doc.data, span = a => { const r = []; for (let n = Math.floor(c[a] / 4); n <= Math.floor((c[a] + m[a] - 1) / 4); n++) r.push(n); return r; };
  for (const [a, o] of [['x', 'y'], ['y', 'x']]) for (const n of span(a)) if (n * 4 >= c[a]) for (const u of span(o)) for (const z of span('z')) {
    const q = {[a]: n, [o]: u, z}; if (d.faces[key(q, a)] || d.cells[key(q)] || d.cells[key(mod(q, a, n - 1))]) return true;
  }
  return false;
}
/* Ajusta el sitio elegido: un equipo pequeño va en uno de los tres puntos de la casilla p; una máquina se aparta de la pared. */
function settle(c, m, p) {
  if (c.z % 4 === 0) c.z++;
  if (Math.max(m.x, m.y, m.z) === 1) { for (const a of AX) c[a] = Math.max(p[a] * 4 + 1, Math.min(p[a] * 4 + 3, c[a])); return c; }
  let best = c, near = 9;
  for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) { const n = Math.abs(x) + Math.abs(y), q = {...c, x: c.x + x, y: c.y + y}; if (n < near && !jams(q, m)) { near = n; best = q; } }
  return best;
}
/* Gira en su sitio una máquina ya colocada. Cuatro giros la devuelven a la misma casilla. */
function turnDev(k) {
  const it = doc.data.devs[k], b = devBox(k, it), [w, d] = PIECES[it.t].dim, n = Math.floor((w - d) / 2) * (it.r % 2 ? -1 : 1);
  const next = {...it, r: ((it.r ?? 0) + 1) % 4}, to = smallKey({x: b.x[0] + n, y: b.y[0] - n, z: b.z[0]});
  if (clashes(to, next).some(q => q !== k)) { toast('No cabe girada: choca con otra máquina.'); return k; }
  delete doc.data.devs[k]; doc.data.devs[to] = next; return to;
}
const devCells = k => { const b = devBox(k, doc.data.devs[k]); return Object.fromEntries(AX.map(a => [a, [Math.floor(b[a][0] / 4), Math.floor((b[a][1] - 1) / 4)]])); };
/* G: gira lo que se lleva en el ratón, la selección o la máquina bajo el cursor, en ese orden. */
function turn() {
  const again = () => { if (V3.inside) V3.rehover(); else { if (hover) hover = target(hover.v, hover.mx, hover.my); draw(); } };
  if (stamp) { stamp = {...rotate(stamp), grab: null, turned: true}; return again(); }
  if (holding() && PIECES[piece].dim) { rot = (rot + 1) % 4; return again(); }
  const under = V3.inside ? V3.hot?.L === 'devs' && V3.hot.k : hover && devAt(hover), one = sel?.one?.L === 'devs' && sel.one.ks[0];
  const ks = one ? [one] : sel ? Object.keys(doc.data.devs).filter(k => inBox('devs', k, sel)) : under ? [under] : [];
  if (ks.length) return edit(() => { for (const k of ks) { const to = turnDev(k); if (one) sel = selOf('devs', to, sel.by); } });
  if (sel) toast('En la selección no hay máquinas que girar.');
}
/* Conexiones de una máquina colocada: casilla del borde (in), casilla de fuera (out), eje y sentido del lado. */
const PORT = {o: ['objetos', '#8b9096'], g: ['gas', '#eab308'], l: ['líquido', '#2f7fe0'], p: ['corriente', '#d9480f'], d: ['datos', '#2f9e44'], x: ['corriente y datos', '#d9480f']};
function portsOf(k, it) {
  const P = PIECES[it.t], b = devBox(k, it), [w, d] = P.dim;
  return (P.ports ?? '').split(' ').filter(Boolean).map(t => {
    const i = +t[3]; let [x, y] = {W: [0, i], E: [w - 1, i], N: [i, 0], S: [i, d - 1]}[t[2]], side = 'NESW'.indexOf(t[2]), W = w, H = d;
    for (let n = it.r ?? 0; n--;) { [x, y, W, H] = [H - 1 - y, x, H, W]; side = (side + 1) % 4; }
    const inn = {x: b.x[0] + x, y: b.y[0] + y, z: b.z[0]}, axis = side % 2 ? 'x' : 'y', dir = side === 1 || side === 2 ? 1 : -1;
    const kind = 'pdx'.includes(t[0]) ? 'e' : t[0], out = mod(inn, axis, inn[axis] + dir);
    return {type: t[0], io: t[1], kind, axis, dir, in: inn, out, link: lineKey(dir > 0 ? inn : out, axis, kind)};
  });
}
const portName = q => ({'>': 'entrada de ', '<': 'salida de ', '.': ''}[q.io]) + PORT[q.type][0];
const smallKey = q => [...AX.map(a => Math.floor(q[a] / 4)), ...AX.map(a => q[a] - Math.floor(q[a] / 4) * 4)].join();
const inSlice = (b, a) => b[a.W][0] < a.w * 4 + 4 && b[a.W][1] > a.w * 4; // b = body()
const clashes = (k, it) => { const b = devBox(k, it); return Object.keys(doc.data.devs).filter(q => { const c = devBox(q, doc.data.devs[q]); return AX.every(a => b[a][0] < c[a][1] && c[a][0] < b[a][1]); }); };
/* Giro de 90° a la derecha visto desde arriba. */
function rotate(s) {
  const [w, h, t] = s.size, o = empty();
  for (const k in s.data.cells) { const p = parse(k); o.cells[[h - 1 - p.y, p.x, p.z].join()] = s.data.cells[k]; }
  for (const k in s.data.faces) {
    const p = parse(k), f = p.rest[0];
    o.faces[(f === 'x' ? [h - 1 - p.y, p.x, p.z, 'y'] : f === 'y' ? [h - p.y, p.x, p.z, 'x'] : [h - 1 - p.y, p.x, p.z, 'z']).join()] = s.data.faces[k];
  }
  for (const k in s.data.devs) { const it = s.data.devs[k], b = devBox(k, it); o.devs[smallKey({x: h * 4 + 1 - b.y[1], y: b.x[0], z: b.z[0]})] = {...it, r: ((it.r ?? 0) + 1) % 4}; }
  for (const k in s.data.lines) {
    const p = parse(k), [q, e] = lineEnds(k), f = p.rest[3], c = f === 'y' ? e : q;
    o.lines[lineKey({x: h * 4 - c.y, y: c.x, z: c.z}, f === 'x' ? 'y' : f === 'y' ? 'x' : 'z', p.rest[4])] = s.data.lines[k];
  }
  o.zones = s.data.zones.map(q => ({...q, x: [h - 1 - q.y[1], h - 1 - q.y[0]], y: q.x}));
  return {...s, data: o, size: [h, w, t]};
}
function* placed(s, at) {
  for (const L of LAYERS) for (const k in s.data[L]) { const p = parse(k); yield [L, [p.x + at.x, p.y + at.y, p.z + at.z, ...p.rest].join(), s.data[L][k]]; }
}

/* ---------- Planos de la rejilla anterior ----------
   Hasta diciembre de 2026 cabían cuatro equipos por lado: el punto n ocupaba de n a n + 1 y se dibujaba 0,25 m más allá.
   Se pasan a la rejilla actual subiendo lo que estaba en el suelo y apartando de los bordes lo que quedaría dentro de una pared.
   Las líneas conectadas se prolongan hasta su máquina. Devuelve cuántas conexiones no se han podido mantener. */
const looseText = n => `Rejilla nueva: revisa ${n === 1 ? 'una conexión que se ha soltado' : `${n} conexiones que se han soltado`}.`;
function regrid(d) {
  const keep = doc, lift = n => n + ((n % 4 + 4) % 4 < 3 ? 1 : 0), lines = {}, links = []; let loose = 0;
  doc = {data: d};
  try {
    const devs = Object.entries(d.devs).sort(([, a], [, b]) => PIECES[b.t].dim.reduce((m, n) => m * n) - PIECES[a.t].dim.reduce((m, n) => m * n));
    for (const [k, it] of devs) portsOf(k, it).forEach((q, i) => { if (d.lines[q.link]) links.push({k, it, i, from: mod(q.out, 'z', lift(q.out.z)), line: d.lines[q.link]}); });
    for (const k in d.lines) {
      const [p, q] = lineEnds(k), {rest} = parse(k);
      if (rest[3] !== 'z') lines[lineKey(mod(p, 'z', lift(p.z)), rest[3], rest[4])] = d.lines[k];
      else for (let z = lift(p.z); z < lift(q.z); z++) lines[lineKey(mod(p, 'z', z), 'z', rest[4])] = d.lines[k];
    }
    d.lines = lines; d.devs = {}; const moved = {}, nodes = new Set(Object.keys(lines).flatMap(k => lineEnds(k).map(q => nodeId(q, ''))));
    for (const [k, it] of devs) {
      const b = devBox(k, it), m = dimOf(it), c = {x: b.x[0], y: b.y[0], z: b.z[1] % 4 === 0 && b.z[0] % 4 ? b.z[0] : lift(b.z[0])}, small = isSmall(it); let best = null, near = Infinity;
      const inside = q => { let n = 0; if (!PIECES[it.t].clamp) for (let x = 0; x < m.x; x++) for (let y = 0; y < m.y; y++) for (let z = 0; z < m.z; z++) if (nodes.has(nodeId({x: q.x + x, y: q.y + y, z: q.z + z}, ''))) n++; return n; };
      for (let R = 3; !best; R *= 2) for (let x = -R; x <= R; x++) for (let y = -R; y <= R; y++) for (let z = -1; z <= 1; z++) {
        const q = {x: c.x + x, y: c.y + y, z: c.z + z}, far = AX.some(a => Math.floor(q[a] / 4) !== Math.floor(b[a][0] / 4)); let n = Math.abs(x) + Math.abs(y) + 2 * Math.abs(z) + (far ? 4 : 0);
        if (n >= near || q.z % 4 === 0 || small && (q.x % 4 === 0 || q.y % 4 === 0) || clashes(smallKey(q), it).length) continue;
        if (!small && jams(q, m)) n += 6; n += inside(q) * .6; if (n < near) { near = n; best = q; }
      }
      moved[k] = smallKey(best); d.devs[moved[k]] = it;
    }
    const cut = cutNodes(), order = ['xyz', 'xzy', 'yxz', 'yzx', 'zxy', 'zyx'];
    for (const {k, it, i, from, line} of links) {
      const p = portsOf(moved[k], it)[i]; if (d.lines[p.link]) continue;
      const mine = new Set(), used = new Set(); for (const q in d.lines) if (q.endsWith(p.kind)) for (const e of lineEnds(q)) used.add(nodeId(e, ''));
      for (const a of AX) for (const q of [lineKey(from, a, p.kind), lineKey(mod(from, a, from[a] - 1), a, p.kind)]) if (d.lines[q]) for (const n of network(q)) for (const e of lineEnds(n)) mine.add(nodeId(e, ''));
      const way = order.map(o => {
        const keys = []; let q = from; const bad = () => cut.has([q.x, q.y, q.z].join()) || used.has(nodeId(q, '')) && !mine.has(nodeId(q, '')); if (cut.has([q.x, q.y, q.z].join())) return null;
        for (const a of o) while (q[a] !== p.out[a]) { const up = p.out[a] > q[a], n = mod(q, a, q[a] + (up ? 1 : -1)); keys.push(lineKey(up ? q : n, a, p.kind)); q = n; if (bad()) return null; }
        return [...keys, p.link];
      }).find(Boolean);
      if (way) for (const q of way) d.lines[q] ??= {...line}; else loose++;
    }
  } finally { doc = keep; }
  return loose;
}

/* ---------- Lectura de archivos ---------- */
function clean(raw, old = false) {
  const o = empty(); let lost = 0;
  const shape = {cells: 0, faces: 1, devs: 3, lines: 5};
  for (const L of LAYERS) for (const [k, v] of Object.entries(raw?.[L] ?? {})) {
    const p = k.split(','), r = p.slice(3), def = v && Object.hasOwn(PIECES, v.t) ? PIECES[v.t] : null;
    const ok = def && LAYER_OF[def.layer] === L && r.length === shape[L] && p.slice(0, 3).every(n => /^-?\d{1,4}$/.test(n)) &&
      (L !== 'faces' || AX.includes(r[0])) && (L !== 'devs' && L !== 'lines' || r.slice(0, 3).every(n => /^[0-3]$/.test(n))) && (L !== 'lines' || AX.includes(r[3]) && r[4] === def.k);
    if (!ok) { lost++; continue; }
    const s = Number.isInteger(v.s) ? Math.min(def.st.length, Math.max(1, v.s)) : def.st.length;
    o[L][p.map((n, i) => i < 3 ? +n : n).join()] = L === 'devs' ? {t: v.t, s, r: [1, 2, 3].includes(v.r) ? v.r : 0} : {t: v.t, s};
    if (L === 'lines' && PAINTS[v.p]) o.lines[p.map((n, i) => i < 3 ? +n : n).join()].p = v.p;
  }
  const range = r => Array.isArray(r) && r.length === 2 && r.every(n => Number.isInteger(n) && Math.abs(n) <= 9999) && r[0] <= r[1];
  for (const z of Array.isArray(raw?.zones) ? raw.zones : []) {
    if (!z || !AX.every(a => range(z[a]))) { lost++; continue; }
    o.zones.push({id: uid(), n: String(z.n ?? '').slice(0, 40) || 'Zona', c: ZONE_C[z.c] ? z.c : 0, h: z.h === true, x: [...z.x], y: [...z.y], z: [...z.z]});
  }
  return {data: o, lost, loose: old ? regrid(o) : 0};
}
const makeDoc = (kind, name, data = empty()) => ({id: uid(), grid: 2, kind, name, data: {...empty(), ...data}, updated: Date.now()});
function download(name, obj) {
  const a = el('a', {href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], {type: 'application/json'})), download: name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/ +/g, '_') + '.json'});
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const exportDocs = (name, docs) => { cancelCarry(); download(name, {format: FORMAT, version: 2, items: docs.map(d => ({kind: d.kind, name: d.name, data: d.data}))}); };
async function importFiles(files) {
  let bases = [], secs = 0, lost = 0, bad = 0, loose = 0;
  for (const f of files) try {
    const j = JSON.parse(await f.text());
    if (j.format !== FORMAT || !Array.isArray(j.items)) throw 0;
    for (const it of j.items) {
      const c = clean(it.data, !(j.version >= 2)), kind = it.kind === 'seccion' ? 'seccion' : 'base';
      const d = makeDoc(kind, String(it.name || 'Sin nombre').slice(0, 80), c.data);
      lost += c.lost; loose += c.loose; lib.push(d); kind === 'base' ? bases.push(d) : secs++;
    }
  } catch { bad++; }
  if (bases.length) open(bases[0]);
  flush(); renderSections();
  toast([bases.length && `Planos importados: ${bases.length}.`, secs && `Secciones importadas: ${secs}. Están en «Secciones guardadas».`,
    lost && `Piezas no reconocidas y descartadas: ${lost}.`, loose && looseText(loose), bad && `Archivos que no son de este planificador: ${bad}.`].filter(Boolean).join(' ') || 'El archivo está vacío.');
}

/* ---------- Vistas ---------- */
const views = {
  plan: {id: 'plan', cv: $('cPlan'), where: $('wPlan'), s: 56, ox: 0, oy: 0},
  cut: {id: 'cut', cv: $('cCut'), where: $('wCut'), s: 56, ox: 0, oy: 0},
};
function axes(v) {
  if (v.id === 'plan') return {U: 'x', V: 'y', W: 'z', flip: false, w: level, low: 'Suelo', high: 'Techo', far: 'low'};
  return cut.dir === 'x' ? {U: 'x', V: 'z', W: 'y', flip: true, w: cut.y, low: 'Fondo (norte)', high: 'Frente (sur)', far: 'low'}
                         : {U: 'y', V: 'z', W: 'x', flip: true, w: cut.x, low: 'Frente (oeste)', high: 'Fondo (este)', far: 'high'};
}
const px = (v, u) => v.ox + u * v.s;
const py = (v, a, n) => v.oy + (a.flip ? -n : n) * v.s;
const pos = (a, u, n, w = a.w) => ({[a.U]: u, [a.V]: n, [a.W]: w});
const key = (p, ...r) => [p.x, p.y, p.z, ...r].join();
const faceKey = (p, axis, high) => key(high ? mod(p, axis, p[axis] + 1) : p, axis);

/* Qué hay bajo el cursor: casilla, cara y punto de la rejilla pequeña. */
function target(v, mx, my, shift) {
  const a = axes(v), U = (mx - v.ox) / v.s, N = (a.flip ? -1 : 1) * (my - v.oy) / v.s;
  const u = Math.floor(U), n = Math.floor(N), fu = U - u, fn = N - n, p = pos(a, u, n);
  // En el corte, una puerta casi siempre va en vertical: el suelo y el techo exigen apuntar más cerca.
  const k = a.flip && PIECES[piece].k === 'door' ? 2 : 1;
  const e = [[fu, a.U, false], [1 - fu, a.U, true], [fn * k, a.V, false], [(1 - fn) * k, a.V, true]].sort((q, r) => q[0] - r[0])[0];
  const edge = e[0] < .24, high = (depth[v.id] === 'high') !== !!shift;
  const axis = edge ? e[1] : a.W, hi = edge ? e[2] : high; // high: cara elegida para el centro
  const at = {[a.U]: U * 4, [a.V]: N * 4}, m = PIECES[piece].dim ? dimOf(made()) : {x: 1, y: 1, z: 1};
  const deep = !carry?.off || !!shift ? high ? Math.max(1, 4 - m[a.W]) : 1 : carry.off[a.W]; // al mover, conserva su sitio en el eje que no se ve
  const dev = smallKey(settle({[a.U]: Math.round(at[a.U] - (m[a.U] - 1) / 2), [a.V]: Math.round(at[a.V] - (m[a.V] - 1) / 2), [a.W]: a.w * 4 + deep}, m, p));
  return {v, a, u, n, p, edge, axis, hi, high, cell: key(p), face: faceKey(p, axis, hi), dev, at, mx, my};
}
/* Máquina bajo el cursor; si hay varias, la más pequeña. */
const devAt = t => Object.keys(doc.data.devs).map(k => [k, body(k, doc.data.devs[k])])
  .filter(([, b]) => inSlice(b, t.a) && [t.a.U, t.a.V].every(x => t.at[x] >= b[x][0] && t.at[x] < b[x][1]))
  .sort((p, q) => AX.reduce((n, x) => n * (p[1][x][1] - p[1][x][0]), 1) - AX.reduce((n, x) => n * (q[1][x][1] - q[1][x][0]), 1))[0]?.[0];
/* Separación entre cables, gas y líquido para que no se tapen si comparten casilla. */
const LANE = {e: -.24, g: 0, l: .24};
/* Posición en pantalla de un punto de la rejilla pequeña. */
const lineXY = (v, a, q, kind) => { const o = LANE[kind] * v.s / 4; return [px(v, q[a.U] / 4) + o, py(v, a, q[a.V] / 4) + o]; };
const lineSeen = (k, a) => lineEnds(k).some(q => Math.floor(q[a.W] / 4) === a.w) && (parse(k).rest[3] === a.W || Math.floor(lineEnds(k)[0][a.W] / 4) === a.w);
const lineShown = k => $(k.endsWith('e') ? 'seeE' : 'seeP').checked;
function lineAt(t) {
  let best = null, d0 = Math.max(6, t.v.s * .09);
  for (const k in doc.data.lines) {
    if (!lineShown(k) || !lineSeen(k, t.a)) continue;
    const [[x1, y1], [x2, y2]] = lineEnds(k).map(q => lineXY(t.v, t.a, q, k.slice(-1))), dx = x2 - x1, dy = y2 - y1, n = dx * dx + dy * dy;
    const f = n ? Math.max(0, Math.min(1, ((t.mx - x1) * dx + (t.my - y1) * dy) / n)) : 0, d = Math.hypot(t.mx - x1 - f * dx, t.my - y1 - f * dy);
    if (d < d0) { d0 = d; best = k; }
  }
  return best;
}
/* Punto del borde de la máquina donde está la conexión, en pantalla. */
function portXY(v, a, q) {
  const at = x => (q.in[x] + (x === q.axis ? q.dir * .5 : 0)) / 4;
  return [px(v, at(a.U)), py(v, a, at(a.V))];
}
function portAt(t, kind, R = Math.max(9, t.v.s * .13)) {
  let best = null;
  for (const k in doc.data.devs) if (inSlice(body(k, doc.data.devs[k]), t.a)) for (const q of portsOf(k, doc.data.devs[k])) {
    if (q.axis === t.a.W || kind && q.kind !== kind) continue;
    const [x, y] = portXY(t.v, t.a, q), d = Math.hypot(x - t.mx, y - t.my); if (d < R) { R = d; best = q; }
  }
  return best;
}
/* Punto de la rejilla pequeña bajo el cursor. Cerca de una conexión del mismo tipo, se engancha a ella. Si ya pasa por ahí una línea del mismo tipo, se engancha a su altura. */
function lineNode(t) {
  const port = portAt(t, PIECES[piece].k); if (port) return {...port.out, hit: true, port};
  const kind = PIECES[piece].k, u = Math.round(t.at[t.a.U]), n = Math.round(t.at[t.a.V]), lo = t.a.w * 4;
  const used = new Set(); for (const k in doc.data.lines) if (k.endsWith(kind)) for (const q of lineEnds(k)) used.add(nodeId(q, ''));
  const base = pos(t.a, u, n, lo + (t.high ? 3 : 1));
  for (const w of t.high ? [3, 2, 1, 0] : [1, 2, 3, 0]) { const q = mod(base, t.a.W, lo + w); if (used.has(nodeId(q, ''))) return {...q, hit: true}; }
  return base;
}
/* Recorrido en L entre dos casillas; si la última es de otra línea a otra altura, sube o baja hasta ella. */
function lineRoute(a, from, to, first, down) {
  const kind = PIECES[piece].k, keys = []; let q = {x: from.x, y: from.y, z: from.z};
  if (from.port && from.port.link === to.port?.link) return keys;
  // Se sale de frente de la conexión de origen, o se llega de frente a la de destino.
  if (from.port) { keys.push(from.port.link); first = from.port.axis; } else if (to.port) first = to.port.axis === a.U ? a.V : a.U;
  if (to.port) keys.push(to.port.link);
  for (const ax of [...(down ? [a.W] : []), ...(first === a.V ? [a.V, a.U] : [a.U, a.V]), ...(to.hit ? [a.W] : [])])
    while (q[ax] !== to[ax]) { const up = to[ax] > q[ax], n = mod(q, ax, q[ax] + (up ? 1 : -1)); keys.push(lineKey(up ? q : n, ax, kind)); q = n; }
  return keys;
}
/* Zonas que se ven en una vista, de mayor a menor para que las pequeñas queden encima. */
const area = (z, a) => (z[a.U][1] - z[a.U][0] + 1) * (z[a.V][1] - z[a.V][0] + 1);
const zonesIn = a => $('seeZ').checked ? doc.data.zones.filter(z => !z.h && a.w >= z[a.W][0] && a.w <= z[a.W][1]).sort((p, q) => area(q, a) - area(p, a)) : [];
const zoneAt = t => zonesIn(t.a).filter(z => t.u >= z[t.a.U][0] && t.u <= z[t.a.U][1] && t.n >= z[t.a.V][0] && t.n <= z[t.a.V][1]).pop();
const dragRoute = () => lineRoute(drag.a, drag.from, drag.to, drag.first, drag.down);
const SIDE = {x: ['Oeste', 'Este'], y: ['Norte', 'Sur'], z: ['Suelo', 'Techo']};
function what(t) {
  const d = doc.data, r = [`x ${t.p.x}, y ${t.p.y}, planta ${t.p.z}`];
  const c = d.cells[t.cell], f = d.faces[t.face];
  if (c) r.push(PIECES[c.t].n + (c.s < PIECES[c.t].st.length ? ` (fase ${c.s})` : ''));
  if (PIECES[piece].layer === 'face' || f) r.push(SIDE[t.axis][+t.hi] + ': ' + (f ? PIECES[f.t].n : 'libre'));
  const dv = devAt(t); if (dv) r.push(PIECES[d.devs[dv].t].n);
  const zn = zoneAt(t); if (zn) r.push(zn.n);
  const pt = $('seeC').checked && portAt(t); if (pt) { r.length = 0; r.push(...(dv ? [PIECES[d.devs[dv].t].n] : []), portName(pt), pt.type === 'o' ? '' : d.lines[pt.link] ? 'conectada' : 'libre'); return r.filter(Boolean).join(' · '); }
  const ln = lineAt(t);
  if (ln) { const it = d.lines[ln], P = PIECES[it.t], n = lineCells(network(ln)).size; r.length = 0; r.push(P.n + (P.info ? `, ${P.info}` : ''), `línea de ${fmt(n / 2)} m`, it.p === undefined ? 'sin pintar' : PAINTS[it.p][0].toLowerCase()); }
  return r.join(' · ');
}

/* ---------- Edición ---------- */
const made = () => { const P = PIECES[piece], o = {t: piece, s: Math.min(stage, P.st.length)}; if (P.dim) o.r = rot; return o; };
const put = (L, k) => { doc.data[L][k] = made(); };
/* Al arrastrar una pared se queda en la línea donde empezó. */
function lockFace(t) {
  const l = drag.lock ??= {edge: t.edge, axis: t.axis, hi: t.hi, at: t.p[t.axis] + (t.hi ? 1 : 0)};
  return l.edge ? key(mod(t.p, l.axis, l.at), l.axis) : faceKey(t.p, l.axis, l.hi);
}
function paint(t) {
  const L = LAYER_OF[PIECES[piece].layer];
  if (L !== 'devs') return put(L, L === 'cells' ? t.cell : lockFace(t));
  if (drag.done) return; drag.done = true; // una máquina por clic, sin arrastre
  if (clashes(t.dev, made()).some(k => k !== t.dev || doc.data.devs[k].t !== piece)) return toast('Ahí ya hay una máquina. Bórrala antes o busca otro hueco.');
  put(L, t.dev);
}
/* Lo que se ve bajo el cursor, de lo más pequeño a lo más grande. */
function itemAt(t) {
  const d = doc.data, m = devAt(t); if (m) return {L: 'devs', k: m};
  const ln = lineAt(t); if (ln) return {L: 'lines', k: ln};
  if (t.edge && d.faces[t.face]) return {L: 'faces', k: t.face};
  if (d.cells[t.cell]) return {L: 'cells', k: t.cell};
  return !t.edge && d.faces[t.face] ? {L: 'faces', k: t.face} : null;
}
function erase(t) { const q = itemAt(t); if (q) delete doc.data[q.L][q.k]; }
function rectKeys(a, b) {
  const L = LAYER_OF[PIECES[piece].layer], ax = a.a, out = [];
  if (L === 'devs') return clashes(b.dev, made()).length ? [] : [[L, b.dev]];
  const [u0, u1] = [a.u, b.u].sort((p, q) => p - q), [n0, n1] = [a.n, b.n].sort((p, q) => p - q);
  // En una sola fila que sigue el borde pulsado se traza una línea; si no, el perímetro.
  const line = a.edge && (a.axis === ax.U ? u0 === u1 : n0 === n1);
  for (let u = u0; u <= u1; u++) for (let n = n0; n <= n1; n++) {
    const p = pos(ax, u, n);
    if (L === 'cells') out.push([L, key(p)]);
    else if (!a.edge || line) out.push([L, faceKey(p, a.axis, a.hi)]);
    else {
      if (u === u0) out.push([L, faceKey(p, ax.U, false)]);
      if (u === u1) out.push([L, faceKey(p, ax.U, true)]);
      if (n === n0) out.push([L, faceKey(p, ax.V, false)]);
      if (n === n1) out.push([L, faceKey(p, ax.V, true)]);
    }
  }
  return out;
}
function boxFrom(a, b) {
  const ax = a.a, all = extent(doc.data), o = {};
  o[ax.U] = [a.u, b.u].sort((p, q) => p - q); o[ax.V] = [a.n, b.n].sort((p, q) => p - q);
  // El eje que no se ve conserva lo elegido en la otra vista o abarca todo el contenido.
  o[ax.W] = drag.keepW ?? (all ? [Math.min(all[ax.W][0], ax.w), Math.max(all[ax.W][1], ax.w)] : [ax.w, ax.w]);
  return o;
}
function removeBox(b) { for (const L of LAYERS) for (const k in doc.data[L]) if (inBox(L, k, b)) delete doc.data[L][k]; }
/* La sección se coloca con el cursor en su esquina: en planta, arriba a la izquierda; en corte, abajo a la izquierda.
   Lo copiado o movido conserva además su posición en el eje que no se ve (la altura, al colocar en planta). */
const stampAt = t => {
  const {W, U, V} = t.a, o = stamp.origin, g = stamp.grab, p = {...t.p}; if (g) for (const a of [U, V]) p[a] -= g[a];
  return o ? mod(p, W, o.b[W] + t.a.w - o.w[W]) : p;
};
/* Escribe en el plano lo que se lleva; devuelve cuántas piezas ha sustituido. */
function lay(t) {
  let n = 0; const at = stampAt(t);
  for (const [L, k, val] of placed(stamp, at)) {
    if (L === 'devs') for (const q of clashes(k, val)) { delete doc.data.devs[q]; n++; }
    if (doc.data[L][k]) n++; doc.data[L][k] = {...val};
  }
  const b = Object.fromEntries(AX.map(a => [a, [at[a]]]));
  for (const z of stamp.data.zones) doc.data.zones.push({...shiftZone(z, b, 1), id: uid()});
  return n;
}
const swapped = n => n && toast(`Colocada. Ha sustituido ${n} ${n === 1 ? 'pieza que ya estaba' : 'piezas que ya estaban'}. Deshacer: Ctrl+Z.`);
function placeStamp(t) { let n = 0; edit(() => { n = lay(t); }); swapped(n); follow(t); refresh(); }
function makeStamp(name, data, box = null) {
  const b = extent(data);
  return {name, data: {...extract(data, b), zones: data.zones.map(z => shiftZone(z, b))}, size: sizeOf(b),
    origin: box && {b: Object.fromEntries(AX.map(a => [a, box[a][0] + b[a][0]])), w: {x: cut.x, y: cut.y, z: level}}};
}
function startStamp(name, data, box = null) {
  cancelCarry(); if (!extent(data)) return toast('Esta sección está vacía.');
  stamp = makeStamp(name, data, box); sel = null; tool = 'select'; renderPalette();
  toast(box ? `Haz clic para colocar ${name}. G gira, clic derecho suelta.` : `Haz clic para colocar «${name}». Su suelo irá en la planta ${level}. G gira, clic derecho suelta.`); refresh();
}

/* ---------- Selección ----------
   sel son los límites en casillas. Con sel.one = {L, ks} es una sola pieza (o una línea entera de cable o tubería);
   sin él, todo lo que cabe en la zona. */
function selOf(L, k, by) {
  const ks = L === 'lines' ? [...network(k)] : [k], b = L === 'devs' ? devCells(k) : L === 'lines' ? extent({...empty(), lines: Object.fromEntries(ks.map(q => [q, 1]))}) : Object.fromEntries(AX.map(a => [a, [parse(k)[a], parse(k)[a]]]));
  return {...b, by, one: {L, ks}};
}
const isSel = q => !!q && !!sel?.one && sel.one.L === q.L && sel.one.ks.includes(q.k);
const oneData = () => ({...empty(), [sel.one.L]: Object.fromEntries(sel.one.ks.map(k => [k, doc.data[sel.one.L][k]]))});
const selData = () => extract(sel.one ? oneData() : doc.data, sel);
function removeSel() { if (sel.one) { for (const k of sel.one.ks) delete doc.data[sel.one.L][k]; sel = null; } else removeBox(sel); }
function copySel(move) {
  if (!sel) return; if (move) { if (pickUp()) toast('Haz clic donde lo quieras. G gira, clic derecho cancela.'); return refresh(); }
  if (sel.one && sel.one.L !== 'lines') { const it = doc.data[sel.one.L][sel.one.ks[0]]; setPiece(it.t); stage = it.s; rot = it.r ?? rot; sel = null; renderPalette(); return refresh(); }
  const data = selData(); if (!extent(data)) return toast('La selección está vacía.');
  startStamp('la copia', data, sel);
}

/* ---------- Mover ----------
   Al coger algo sale del plano y se lleva en el ratón. Una pieza suelta se coloca con las mismas reglas que una nueva;
   una zona o una línea, en bloque. Todo es un solo paso del historial, y cancelar lo deja donde estaba. */
let carry = null;
const holding = () => tool === 'paint' || tool === 'rect';
function pickUp() {
  if (!extent(selData())) { toast('La selección está vacía.'); return false; }
  const s = sel, saved = {piece, rot, stage, tool: 'select', high: depth.plan};
  begin();
  if (s.one && s.one.L !== 'lines') {
    const {L, ks: [k]} = s.one, it = doc.data[L][k], p = parse(k); let high = L !== 'devs' && p.z === level + 1 && (L === 'cells' || p.rest[0] === 'z'), off = null;
    if (L === 'devs') { const b = devBox(k, it); off = {x: +p.rest[0], y: +p.rest[1], z: +p.rest[2]}; high = off.z > 1 && b.z[1] % 4 === 0; }
    carry = {L, k, it, off, saved, sel: s, dx: 0, dy: 0}; delete doc.data[L][k];
    piece = it.t; rot = it.r ?? 0; stage = it.s; depth.plan = high ? 'high' : 'low'; tool = 'paint';
  } else {
    // Las zonas que caben enteras en la selección se mueven con ella; al borrar piezas, se quedan.
    const st = makeStamp('lo que mueves', selData(), s); removeSel(); if (!s.one) doc.data.zones = doc.data.zones.filter(z => !AX.every(a => z[a][0] >= s[a][0] && z[a][1] <= s[a][1]));
    carry = {L: null, saved, sel: s, line: s.one?.L === 'lines', dx: 0, dy: 0}; stamp = st; tool = 'select';
  }
  sel = null; return true;
}
function putBack() { const c = carry; ({piece, rot, stage, tool} = c.saved); depth.plan = c.saved.high; carry = null; stamp = null; drag = null; return c; }
function cancelCarry() { if (!carry) return; doc.data = JSON.parse(before); before = null; sel = putBack().sel; }
/* Suelta lo que se lleva. keep: si no cabe, se sigue llevando (al mover con dos clics). */
function dropCarry(t, keep) {
  const c = carry, by = t.v.id, same = () => { cancelCarry(); refresh(); }; // en su sitio: no cuenta como cambio
  if (c.L) {
    const k = c.L === 'cells' ? t.cell : c.L === 'faces' ? t.face : t.dev, it = {...c.it}; if (c.L === 'devs') it.r = rot;
    if (k === c.k && it.r === c.it.r) return same();
    if (c.L === 'devs' && clashes(k, it).length) { toast('Ahí ya hay una máquina.' + (keep ? '' : ' Se queda donde estaba.')); if (!keep) { cancelCarry(); refresh(); } return; }
    if (doc.data[c.L][k]) swapped(1);
    doc.data[c.L][k] = it; putBack(); sel = selOf(c.L, k, by);
  } else {
    const at = stampAt(t), size = stamp.size, first = [...placed(stamp, at)][0]; if (!stamp.turned && AX.every(a => at[a] === stamp.origin.b[a])) return same(); swapped(lay(t)); putBack();
    sel = c.line ? selOf('lines', first[1], by) : {...Object.fromEntries(AX.map((a, i) => [a, [at[a], at[a] + size[i] - 1]])), by};
  }
  if (t.solid) V3.raise(t); else follow(t);
  commit();
}
/* Clic derecho, Esc o «Soltar»: deja lo que se lleva en el ratón; si no se lleva nada, quita la selección. */
function letGo() {
  if (carry) cancelCarry(); else if (stamp) stamp = null; else if (tool !== 'select') tool = 'select'; else sel = null;
  renderPalette(); refresh(); if (V3.inside) V3.rehover();
}

/* ---------- Entrada ---------- */
let space = false; const touches = new Map(); let pinch = null; const wheel = {t: 0, mouse: false};
// Una rueda de ratón empieza con un salto grande (120, o una fracción si la pantalla está escalada) y sin desplazamiento lateral; un panel táctil, poco a poco.
const isMouseWheel = e => e.deltaMode > 0 || !e.deltaX && Math.abs(e.wheelDeltaY ?? 0) >= 50;
function local(v, e) { const r = v.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function zoom(v, x, y, f) { const s = Math.min(160, Math.max(12, v.s * f)), k = s / v.s; v.ox = x - (x - v.ox) * k; v.oy = y - (y - v.oy) * k; v.s = s; }
/* Vistas enlazadas: mismo zoom, y con el corte oeste–este también las mismas columnas. */
function sync(v) {
  if (!$('link').checked) return;
  if (ui.mode === 'iso') return V3.sync();
  const o = v.id === 'plan' ? views.cut : views.plan;
  zoom(o, o.cv.clientWidth / 2, o.cv.clientHeight / 2, v.s / o.s); if (cut.dir === 'x') o.ox = v.ox;
}
/* La otra vista pasa por el punto que se acaba de editar. */
function follow(t) {
  if (!$('link').checked) return;
  if (t.v.id === 'plan') { cut.x = t.p.x; cut.y = t.p.y; } else { level = t.p.z; cut[t.a.U] = t.p[t.a.U]; }
}
/* Un trazo con un dedo se cancela si aparece un segundo dedo: era un gesto de zoom. */
function cancelDrag() { if (!drag) return; if (drag.mode === 'carry') return cancelCarry(); if (before !== null) { doc.data = JSON.parse(before); before = null; } drag = null; }
/* Aplica el rectángulo o la línea que se acaba de arrastrar, en la planta, en el corte o en 3D. */
function applyDrag() {
  if (drag.mode === 'rect') for (const [L, k] of rectKeys(drag.from, drag.to)) put(L, k);
  if (drag.mode === 'line') {
    const keys = dragRoute(), L = doc.data.lines, kind = PIECES[piece].k;
    if (!keys.length) toast('Arrastra para trazar la línea.');
    // Prolongar una línea pintada mantiene su color.
    const from = AX.flatMap(a => [lineKey(drag.from, a, kind), lineKey(mod(drag.from, a, drag.from[a] - 1), a, kind)]).find(k => L[k]), p = from && L[from].p;
    for (const k of keys) { const q = L[k]?.p ?? p; L[k] = {t: piece, s: 1}; if (q !== undefined) L[k].p = q; }
  }
}
function paintLine(k) { edit(() => { for (const q of network(k)) color === null ? delete doc.data.lines[q].p : doc.data.lines[q].p = color; }); }
/* Lo que se mueve no salta al cogerlo: se apunta con su centro, no con el punto por donde se cogió. */
const aimed = (v, x, y, shift) => target(v, x + (carry?.dx ?? 0), y + (carry?.dy ?? 0), shift);
function middle(v, {L, k, it}) {
  const a = axes(v), p = parse(k), b = L === 'devs' ? devBox(k, it) : null, at = x => b ? (b[x][0] + b[x][1] - 1) / 8 : p[x] + (L === 'faces' && p.rest[0] === x ? 0 : .5);
  return [px(v, at(a.U)), py(v, a, at(a.V))];
}
for (const v of Object.values(views)) {
  const c = v.cv;
  c.addEventListener('contextmenu', e => e.preventDefault());
  c.addEventListener('wheel', e => {
    e.preventDefault(); const [x, y] = local(v, e), now = e.timeStamp;
    // Se decide al empezar el gesto.
    if (now - wheel.t > 250) wheel.mouse = isMouseWheel(e);
    wheel.t = now;
    if (e.ctrlKey) zoom(v, x, y, Math.exp(-Math.max(-30, Math.min(30, e.deltaY)) * .01)); // pellizco
    else if (wheel.mouse && !e.shiftKey) zoom(v, x, y, Math.exp(-Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 30 : 1))) * .0015));
    else { v.ox -= e.deltaX || (e.shiftKey ? e.deltaY : 0); v.oy -= e.shiftKey ? 0 : e.deltaY; }
    sync(v); draw();
  }, {passive: false});
  // Pellizco en Safari
  let g0 = 1; c.addEventListener('gesturestart', e => { e.preventDefault(); g0 = 1; });
  c.addEventListener('gesturechange', e => { e.preventDefault(); const [x, y] = local(v, e); zoom(v, x, y, e.scale / g0); g0 = e.scale; sync(v); draw(); });
  c.addEventListener('pointerdown', e => {
    const [x, y] = local(v, e); c.setPointerCapture(e.pointerId); document.activeElement?.blur(); // que las teclas actúen sobre el plano
    if (e.pointerType === 'touch') { touches.set(e.pointerId, [x, y]); if (touches.size === 2) { cancelDrag(); pinch = null; return refresh(); } if (touches.size > 2) return; }
    if (drag) return;
    const t = aimed(v, x, y, e.shiftKey); hover = t;
    if (e.button === 1 || e.button === 2 || space) { e.preventDefault(); drag = {v, mode: 'pan', x, y, x0: x, y0: y, right: e.button === 2}; c.style.cursor = 'grabbing'; return; }
    if (e.button) return;
    if (carry) return dropCarry(t, true);
    if (stamp) return placeStamp(t);
    if (tool === 'cut') { if (v.id === 'plan') { drag = {v, mode: 'cut'}; cut.x = t.p.x; cut.y = t.p.y; } else setLevel(t.p.z); return refresh(); }
    if (tool === 'color') { const k = lineAt(t); if (!k) return toast('Pulsa sobre un cable o una tubería para pintar toda su línea.'); return paintLine(k); }
    if (PIECES[piece].layer === 'line' && (tool === 'paint' || tool === 'rect')) { const n = lineNode(t); begin(); drag = {v, mode: 'line', a: t.a, from: n, to: n, high: t.high}; return draw(); }
    drag = {v, mode: tool, x, y, from: t, to: t};
    if (tool === 'select') { // sobre una máquina o sobre lo seleccionado, arrastrar mueve; en otro sitio, marca una zona
      const q = itemAt(t), mine = sel && (sel.one ? isSel(q) : AX.every(a => t.p[a] >= sel[a][0] && t.p[a] <= sel[a][1]));
      Object.assign(drag, {item: q, mine, grab: mine || q?.L === 'devs', keepW: sel && !sel.one && v.id !== sel.by ? sel[t.a.W] : null});
    }
    else { begin(); if (tool === 'paint') paint(t); if (tool === 'erase') erase(t); }
    draw();
  });
  c.addEventListener('pointermove', e => {
    const [x, y] = local(v, e);
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, [x, y]);
      if (touches.size === 2) {
        const [p, q] = [...touches.values()], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], d = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
        if (pinch) { v.ox += m[0] - pinch.m[0]; v.oy += m[1] - pinch.m[1]; zoom(v, m[0], m[1], d / pinch.d); }
        pinch = {m, d}; sync(v); return draw();
      }
    }
    if (drag && drag.v !== v) return;
    if (drag?.mode === 'select') {
      if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 4) return; drag.moved = true;
      if (drag.grab) {
        if (!drag.mine) sel = selOf(drag.item.L, drag.item.k, v.id);
        const from = drag.from, x0 = drag.x, y0 = drag.y; if (!pickUp()) { drag = null; return refresh(); } drag = {v, mode: 'carry'};
        if (carry.L) { const [cx, cy] = middle(v, carry); carry.dx = cx - x0; carry.dy = cy - y0; } else stamp.grab = Object.fromEntries(AX.map(a => [a, from.p[a] - stamp.origin.b[a]]));
        renderSel();
      }
    }
    const t = hover = aimed(v, x, y, e.shiftKey);
    if (drag?.mode === 'pan') { if (Math.hypot(x - drag.x0, y - drag.y0) >= 4) drag.moved = true; v.ox += x - drag.x; v.oy += y - drag.y; drag.x = x; drag.y = y; sync(v); }
    else if (drag?.mode === 'cut') { cut.x = t.p.x; cut.y = t.p.y; renderBars(); }
    else if (drag?.mode === 'select') sel = {...boxFrom(drag.from, t), by: v.id};
    else if (drag?.mode === 'line') {
      const n = lineNode(t), a = drag.a; drag.to = n.hit ? n : mod(n, a.W, drag.from[a.W]);
      const du = Math.abs(n[a.U] - drag.from[a.U]), dn = Math.abs(n[a.V] - drag.from[a.V]);
      if (!du && !dn) drag.first = null; else drag.first ??= dn > du ? a.V : a.U;
    }
    else if (drag?.mode === 'rect' || drag?.mode === 'zone') drag.to = t;
    else if (drag && (drag.mode === 'paint' || drag.mode === 'erase')) { // Se recorren los puntos intermedios para no dejar huecos al mover rápido.
      const n = Math.max(1, Math.ceil(Math.hypot(x - drag.x, y - drag.y) / (v.s / 5)));
      for (let i = 1; i <= n; i++) { const q = target(v, drag.x + (x - drag.x) * i / n, drag.y + (y - drag.y) * i / n, e.shiftKey); drag.mode === 'erase' ? erase(q) : paint(q); }
      drag.x = x; drag.y = y;
    }
    draw();
  });
  const up = e => {
    touches.delete(e.pointerId); if (touches.size < 2) pinch = null;
    if (!drag || drag.v !== v) return;
    c.style.cursor = '';
    if (drag.right && !drag.moved) { drag = null; return letGo(); } // clic derecho sin arrastrar
    if (e.type === 'pointercancel') { cancelDrag(); return refresh(); }
    applyDrag();
    if (drag.mode === 'carry') {
      const [x, y] = local(v, e); if (x < 0 || y < 0 || x > c.clientWidth || y > c.clientHeight) { cancelCarry(); return refresh(); }
      return dropCarry(aimed(v, x, y, e.shiftKey));
    }
    if (drag.mode === 'select' && !drag.moved) sel = drag.item ? selOf(drag.item.L, drag.item.k, v.id) : null;
    if (hover && ['paint', 'erase', 'rect', 'line'].includes(drag.mode)) follow(hover);
    let made = null;
    if (drag.mode === 'zone') {
      const {from: p, to: q} = drag, moved = Math.hypot(...local(v, e).map((n, i) => n - [drag.x, drag.y][i])) >= 4, old = !moved && zoneAt(p);
      if (old) zone = old.id;
      else if (moved) made = addZone(pos(p.a, [Math.min(p.u, q.u), Math.max(p.u, q.u)], [Math.min(p.n, q.n), Math.max(p.n, q.n)], [p.a.w, p.a.w]));
      else toast('Arrastra para marcar una zona, o pulsa sobre una para editarla.');
    }
    drag = null; commit(); refresh(); if (made) nameZone(made);
  };
  c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  c.addEventListener('pointerleave', () => { if (!drag) { hover = null; draw(); } });
}
const typing = e => e.target.matches('input:not([type=checkbox]),select,textarea') || $('dDocs').open;
addEventListener('keydown', e => {
  if (typing(e) || e.defaultPrevented) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z') { e.preventDefault(); e.shiftKey ? travel(redo, undo) : travel(undo, redo); }
    else if (k === 'y') { e.preventDefault(); travel(redo, undo); }
    else if (k === 'c' && sel) { e.preventDefault(); copySel(false); }
    else if (k === 'x' && sel) { e.preventDefault(); copySel(true); }
    return;
  }
  const arrow = {arrowleft: [1, 0], arrowright: [-1, 0], arrowup: [0, 1], arrowdown: [0, -1]}[k], v = hover?.v ?? views.plan;
  if (ui.mode === 'iso' && (k === ',' || k === '.')) return V3.turn(k === ',' ? -1 : 1);
  if (arrow && V3.inside) { e.preventDefault(); return V3.arrow(...arrow); }
  if ('+=-_'.includes(k) && V3.inside) { e.preventDefault(); return V3.zoom('+='.includes(k) ? 1.2 : 1 / 1.2); }
  if (arrow) { e.preventDefault(); const n = Math.max(40, v.s); v.ox += arrow[0] * n; v.oy += arrow[1] * n; sync(v); return draw(); }
  if ('+=-_'.includes(k)) { e.preventDefault(); zoom(v, v.cv.clientWidth / 2, v.cv.clientHeight / 2, '+='.includes(k) ? 1.2 : 1 / 1.2); sync(v); return draw(); }
  if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); space = true; }
  else if (k === 'escape') letGo();
  else if (k === 'g') turn();
  else if (k === 'h') { $('seeZ').checked = !$('seeZ').checked; draw(); }
  else if (k === '[') toggleSide('l'); else if (k === ']') toggleSide('r');
  else if ((k === 'delete' || k === 'backspace') && sel) edit(removeSel);
  else if (k === 'pageup' || k === 'pagedown') { e.preventDefault(); setLevel(level + (k === 'pageup' ? 1 : -1)); }
  else { const t = tools().find(t => t[2].toLowerCase() === k); if (k === 'b') setTool('paint'); else if (k === 's') setTool('select'); else if (t && (t[0] !== 'rect' || holding())) setTool(tool === t[0] ? t[0] === 'rect' ? 'paint' : 'select' : t[0]); }
});
addEventListener('keyup', e => { if (e.code === 'Space') space = false; });
addEventListener('blur', () => space = false);
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); const f = [...e.dataTransfer.files], im = f.filter(q => q.type.startsWith('image/')), ot = f.filter(q => !im.includes(q)); if (im.length) loadIconFiles(im); if (ot.length) importFiles(ot); });

/* ---------- Dibujo ---------- */
const dark = matchMedia('(prefers-color-scheme:dark)'); dark.addEventListener('change', () => draw());
let queued = false;
function draw() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; for (const v of Object.values(views)) render(v); if (ui.mode === 'iso') V3.redraw(); }); }
const renderPlan = () => render(views.plan);
/* Lo que se vería al pulsar ahora, para enseñarlo también en 3D. */
function preview() {
  if (!hover || drag && !['rect', 'line', 'carry'].includes(drag.mode)) return [];
  if (stamp) return [...placed(stamp, stampAt(hover))];
  if (drag?.mode === 'line') return dragRoute().map(k => ['lines', k, made()]);
  if (drag?.mode === 'rect') return rectKeys(drag.from, drag.to).map(([L, k]) => [L, k, made()]);
  const L = LAYER_OF[PIECES[piece].layer]; if (tool !== 'paint' && tool !== 'rect' || L === 'lines') return [];
  return [[L, L === 'cells' ? hover.cell : L === 'faces' ? hover.face : hover.dev, made()]];
}
function render(v) {
  const c = v.cv, r = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
  const g = c.getContext('2d'), a = axes(v), s = v.s, D = dark.matches, d = doc.data;
  const C = D ? {bg: '#181b1f', grid: '#30363c', sub: '#22262a', ink: '#e8eaec', mute: '#8b949c', hot: '#f08a55', ground: '#2b231d'}
              : {bg: '#fafbfb', grid: '#d3d8dc', sub: '#ebeef0', ink: '#1b1f23', mute: '#6b737b', hot: '#b4481a', ground: '#efe7e0'};
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = 'butt'; g.setLineDash([]);
  const X = u => px(v, u), Y = n => py(v, a, n);
  const top = n => Math.min(Y(n), Y(n + 1));       // borde superior de la casilla en pantalla
  const box = (u, n, pad = 0) => [X(u) + pad, top(n) + pad, s - 2 * pad, s - 2 * pad];
  const line = (...p) => { g.beginPath(); for (let i = 0; i < p.length; i += 4) { g.moveTo(p[i], p[i + 1]); g.lineTo(p[i + 2], p[i + 3]); } g.stroke(); };
  const text = (t, x, y, size, color, align = 'center', weight = 600) => { g.fillStyle = color; g.font = `${weight} ${size}px system-ui`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(t, x, y); };
  const u0 = Math.floor(-v.ox / s) - 1, u1 = Math.ceil((W - v.ox) / s) + 1;
  const [n0, n1] = a.flip ? [Math.floor((v.oy - H) / s) - 1, Math.ceil(v.oy / s) + 1] : [Math.floor(-v.oy / s) - 1, Math.ceil((H - v.oy) / s) + 1];
  const seen = p => p[a.U] >= u0 && p[a.U] <= u1 && p[a.V] >= n0 && p[a.V] <= n1;
  const complete = it => it.s >= PIECES[it.t].st.length;

  if (a.flip) { g.fillStyle = C.ground; g.fillRect(0, Y(0), W, Math.max(0, H - Y(0))); }
  const grid = (k, color) => {
    g.lineWidth = 1; g.strokeStyle = color; g.beginPath();
    for (let u = u0 * k; u <= u1 * k; u++) { const x = Math.round(X(u / k)) + .5; g.moveTo(x, 0); g.lineTo(x, H); }
    for (let n = n0 * k; n <= n1 * k; n++) { const y = Math.round(Y(n / k)) + .5; g.moveTo(0, y); g.lineTo(W, y); }
    g.stroke();
  };
  if (s >= 44) grid(4, C.sub);
  grid(1, C.grid);

  /* Frame cortado por la vista: masa continua, con contorno solo donde termina. */
  const frame = (u, n, it, alpha = 1) => {
    const P = PIECES[it.t], [x, y, w, h] = box(u, n);
    if (!complete(it)) {
      g.globalAlpha = alpha * (it.s === 2 ? .4 : .12); g.fillStyle = P.c; g.fillRect(x + 2, y + 2, w - 4, h - 4);
      g.globalAlpha = alpha; g.strokeStyle = P.c; g.lineWidth = 2; g.setLineDash([5, 4]); g.strokeRect(x + 3, y + 3, w - 6, h - 6); g.setLineDash([]);
      if (s > 40) text(`fase ${it.s}`, x + w / 2, y + h / 2, 12, C.ink);
    } else {
      g.globalAlpha = alpha; g.fillStyle = P.c; g.fillRect(x, y, w, h); g.strokeStyle = P.d; g.lineWidth = 1;
      line(x + w / 2, y, x, y + h / 2, x + w, y, x, y + h, x + w, y + h / 2, x + w / 2, y + h);
      g.strokeStyle = C.ink; g.lineWidth = 2;
      const solid = (du, dn) => { const q = d.cells[key(pos(a, u + du, n + dn))]; return alpha === 1 && q && complete(q); };
      const lo = Y(n), hi = Y(n + 1);
      if (!solid(-1, 0)) line(x, y, x, y + h); if (!solid(1, 0)) line(x + w, y, x + w, y + h);
      if (!solid(0, -1)) line(x, lo, x + w, lo); if (!solid(0, 1)) line(x, hi, x + w, hi);
    }
    g.globalAlpha = 1;
  };
  const ends = (p, axis) => {
    if (axis === a.U) { const x = X(p[a.U]), y = top(p[a.V]); return [x, y, x, y + s]; }
    const y = Y(p[a.V]), x = X(p[a.U]); return [x, y, x + s, y];
  };
  const thick = Math.max(4, s * .1);
  const wallBack = (p, axis) => { g.strokeStyle = C.ink; g.lineWidth = thick + 3; g.lineCap = 'square'; line(...ends(p, axis)); g.lineCap = 'butt'; };
  const edgeFace = (p, axis, it, alpha = 1) => {
    const P = PIECES[it.t], [x1, y1, x2, y2] = ends(p, axis), vert = axis === a.U, full = complete(it);
    // t: posición a lo largo de la cara (0 a 1); o: distancia perpendicular
    const seg = (t0, t1, o0 = 0, o1 = o0) => vert ? line(x1 + o0, y1 + s * t0, x1 + o1, y1 + s * t1) : line(x1 + s * t0, y1 + o0, x1 + s * t1, y1 + o1);
    g.globalAlpha = alpha; g.setLineDash(full ? [] : [6, 4]);
    if (P.k === 'wall') { g.strokeStyle = P.c; g.lineWidth = thick; g.lineCap = full ? 'square' : 'butt'; line(x1, y1, x2, y2); g.lineCap = 'butt'; }
    else if (P.k === 'win') {
      g.setLineDash([]); g.strokeStyle = C.bg; g.lineWidth = thick + 3; seg(.06, .94); g.setLineDash(full ? [] : [6, 4]);
      g.strokeStyle = C.ink; g.lineWidth = 1.5; const o = (thick + 1) / 2; seg(0, 1, -o); seg(0, 1, o);
      g.strokeStyle = P.c; g.lineWidth = Math.max(2, thick * .4); seg(0, 1);
    } else {
      g.setLineDash([]); g.strokeStyle = C.bg; g.lineWidth = thick + 4; seg(.02, .98);
      g.strokeStyle = C.ink; g.lineWidth = Math.max(3, s * .07); const j = Math.max(6, s * .13);
      for (const t of [.04, .96]) vert ? line(x1 - j, y1 + s * t, x1 + j, y1 + s * t) : line(x1 + s * t, y1 - j, x1 + s * t, y1 + j);
      g.setLineDash(full ? [] : [4, 3]); g.strokeStyle = P.c; g.lineWidth = Math.max(4, s * .1); seg(.08, .46); seg(.54, .92);
    }
    g.setLineDash([]); g.globalAlpha = 1;
  };
  /* Pieza vista de frente: suelo o techo en planta, fondo o frente en el corte. */
  const faceOn = (u, n, it, dashed) => {
    const P = PIECES[it.t], [x, y, w, h] = box(u, n), m = s * .14;
    if (P.k === 'wall') {
      g.globalAlpha = .1; g.fillStyle = P.c; g.fillRect(x, y, w, h); g.globalAlpha = .75; g.strokeStyle = P.c; g.lineWidth = 1.2;
      line(x, y + h / 3, x + w, y + h / 3, x, y + h * 2 / 3, x + w, y + h * 2 / 3); g.globalAlpha = 1; return;
    }
    if (!dashed) { g.globalAlpha = P.k === 'win' ? .25 : .5; g.fillStyle = P.c; g.fillRect(x + m, y + m, w - 2 * m, h - 2 * m); g.globalAlpha = 1; }
    g.strokeStyle = dashed ? P.c : C.ink; g.lineWidth = 2; g.setLineDash(dashed || !complete(it) ? [5, 4] : []); g.strokeRect(x + m, y + m, w - 2 * m, h - 2 * m);
    P.k === 'door' ? line(x + w / 2, y + m, x + w / 2, y + h - m) : line(x + m, y + h - m, x + w - m, y + m); g.setLineDash([]);
  };
  const backdrop = (u, n) => {
    const p = pos(a, u, n), far = a.far === 'high', nb = d.cells[key(mod(p, a.W, a.w + (far ? 1 : -1)))], fc = d.faces[faceKey(p, a.W, far)];
    if (fc) return faceOn(u, n, fc, false);
    if (nb) { g.globalAlpha = complete(nb) ? .2 : .09; g.fillStyle = PIECES[nb.t].c; g.fillRect(...box(u, n)); g.globalAlpha = 1; }
  };
  const front = (u, n) => {
    const p = pos(a, u, n), far = a.far === 'high', nb = d.cells[key(mod(p, a.W, a.w + (far ? -1 : 1)))], fc = d.faces[faceKey(p, a.W, !far)];
    if (!nb && !fc) return;
    if (fc && PIECES[fc.t].k !== 'wall') return faceOn(u, n, fc, true);
    const P = PIECES[(fc ?? nb).t], z = Math.max(6, s * .16), x = X(u) + s * .88 - z, y = top(n) + s * .12;
    if (fc) { g.fillStyle = C.bg; g.fillRect(x, y, z, z); g.strokeStyle = P.c; g.lineWidth = Math.max(2, z * .22); g.setLineDash(complete(fc) ? [] : [3, 2]); g.strokeRect(x + 1, y + 1, z - 2, z - 2); g.setLineDash([]); }
    else { g.globalAlpha = complete(nb) ? 1 : .45; g.fillStyle = P.c; g.fillRect(x, y, z, z); g.globalAlpha = 1; }
  };
  const device = (k, it, alpha = 1) => {
    const P = PIECES[it.t], b = body(k, it);
    // Junto al borde de una casilla se deja sitio para el grosor de la pared.
    const inset = n => n % 4 ? 1.5 : thick / 2 + 2, [uA, uB] = b[a.U], [nA, nB] = a.flip ? [b[a.V][1], b[a.V][0]] : b[a.V];
    const x = X(uA / 4) + inset(uA), y = Y(nA / 4) + inset(nA), w = X(uB / 4) - inset(uB) - x, h = Y(nB / 4) - inset(nB) - y, img = icons.get(P.ico ?? ITEMS[P.it].ico);
    g.globalAlpha = alpha; g.fillStyle = C.bg; g.fillRect(x, y, w, h); g.globalAlpha = alpha * .14; g.fillStyle = P.c; g.fillRect(x, y, w, h);
    g.globalAlpha = alpha; g.strokeStyle = P.c; g.lineWidth = Math.min(2, s * .03 + .6); g.strokeRect(x, y, w, h);
    if (Math.max(...P.dim) > 1) { // lado grueso = frente
      const f = ['y1', 'x0', 'y0', 'x1'][it.r ?? 0], t = Math.max(2.5, s * .055); g.fillStyle = P.c;
      if (f[0] === a.U) g.fillRect(f[1] === '1' ? x + w - t : x, y, t, h); else if (f[0] === a.V) g.fillRect(x, f[1] === '1' ? y + h - t : y, w, t);
    }
    const label = w > 46 && h > 40, z = Math.min(w, h - (label ? 14 : 0)) * .8;
    if (img) {
      const q = Math.min(z / img.width, z / img.height) || 0, iw = img.width ? img.width * q : z, ih = img.height ? img.height * q : z;
      g.drawImage(img, x + (w - iw) / 2, y + (h - (label ? 14 : 0) - ih) / 2, iw, ih);
      if (label) text(P.a, x + w / 2, y + h - 11, 11, C.ink);
    } else { const f = Math.min(14, h * .62, w / (P.a.length * .68)); if (f >= 5) text(P.a, x + w / 2, y + h / 2, f, D ? C.ink : P.c, 'center', 700); }
    g.globalAlpha = 1;
  };

  /* Conexiones: flecha que entra o sale, rombo si no tiene sentido fijo, y punto para corriente y datos. */
  const ports = (k, it, alpha = 1) => {
    const R = Math.max(3.5, Math.min(8, s * .062));
    for (const q of portsOf(k, it)) {
      const facing = q.axis === a.W; if (facing && (q.dir > 0) === (a.far === 'high')) continue; // detrás de la máquina
      const [x, y] = portXY(v, a, q), col = PORT[q.type][1], on = !!d.lines[q.link], io = q.io === '>' ? -1 : 1;
      let dx = 0, dy = 0; if (q.axis === a.U) dx = q.dir * io; else dy = q.dir * io * (a.flip ? -1 : 1);
      g.globalAlpha = alpha; g.beginPath();
      if (facing || q.type === 'd' || q.io === '.' && q.kind === 'e') g.arc(x, y, R * .85, 0, 7);
      else if (q.io === '.') { g.moveTo(x + R, y); g.lineTo(x, y + R); g.lineTo(x - R, y); g.lineTo(x, y - R); }
      else { g.moveTo(x + dx * R * 1.25, y + dy * R * 1.25); g.lineTo(x - dx * R * .85 + dy * R, y - dy * R * .85 + dx * R); g.lineTo(x - dx * R * .85 - dy * R, y - dy * R * .85 - dx * R); }
      g.closePath(); g.lineJoin = 'round'; g.strokeStyle = on ? C.ink : C.bg; g.lineWidth = on ? 3 : 2.5; g.stroke(); g.fillStyle = col; g.fill();
      if (q.type === 'x') { g.save(); g.clip(); g.fillStyle = PORT.d[1]; g.fillRect(x, y - 2 * R, 2 * R, 4 * R); g.restore(); } // mitad corriente, mitad datos
      g.globalAlpha = 1;
    }
  };

  /* Tramo de línea. Cable: trazo fino. Gas: tubo. Líquido: tubo con guiones blancos. Aislada: funda exterior. */
  const lineSeg = (k, it, pass, glow) => {
    const P = PIECES[it.t], kind = k.slice(-1), z = Math.max(.55, Math.min(1.5, s / 60)), w = P.w * z, ends = lineEnds(k), pts = ends.map(q => lineXY(v, a, q, kind));
    const col = it.p === undefined ? P.c : PAINTS[it.p][1]; g.lineCap = 'round';
    if (parse(k).rest[3] === a.W) { // cambia de altura: círculo con punto
      if (pass !== 4) return; const R = w / 2 + 3.5 * z; g.beginPath(); g.arc(...pts[0], R, 0, 7); g.fillStyle = col; g.fill(); g.strokeStyle = C.ink; g.lineWidth = 1.2; g.stroke();
      g.beginPath(); g.arc(...pts[0], R * .35, 0, 7); g.fillStyle = C.bg; g.fill();
    } else {
      const go = (width, color) => { g.lineWidth = width; g.strokeStyle = color; line(...pts[0], ...pts[1]); };
      if (pass === 0) { if (glow) go(w + 9, C.hot); go(w + (P.ins ? 6 * z : 0) + 2, C.ink); }
      if (pass === 1 && P.ins) go(w + 6 * z, C.bg);
      if (pass === 2 && P.ins) go(w + 1.5, C.ink);
      if (pass === 3) go(w, col);
      if (pass === 4 && kind === 'l') { g.setLineDash([3 * z, 5 * z]); go(1.6 * z, '#fff'); g.setLineDash([]); }
    }
    g.lineCap = 'butt';
  };
  const drawLines = (list, glow) => { for (const kind of 'lge') for (const pass of [0, 1, 2, 3, 4]) for (const [k, it] of list) if (k.endsWith(kind)) lineSeg(k, it, pass, glow?.has(k)); };

  /* De lo más lejano a lo más cercano */
  const slice = [], touch = new Map(), faces = [];
  for (const k in d.cells) {
    const p = parse(k); if (!seen(p)) continue;
    if (p[a.W] === a.w) slice.push([p, d.cells[k]]); else if (Math.abs(p[a.W] - a.w) === 1) touch.set(p[a.U] + ',' + p[a.V], [p[a.U], p[a.V]]);
  }
  for (const k in d.faces) {
    const p = parse(k); if (!seen(p)) continue;
    if (p.rest[0] !== a.W) { if (p[a.W] === a.w) faces.push([p, p.rest[0], d.faces[k]]); }
    else if (p[a.W] === a.w || p[a.W] === a.w + 1) touch.set(p[a.U] + ',' + p[a.V], [p[a.U], p[a.V]]);
  }
  const open = [...touch.values()].filter(([u, n]) => !d.cells[key(pos(a, u, n))]);
  for (const [u, n] of open) backdrop(u, n);
  for (const [p, it] of slice) frame(p[a.U], p[a.V], it);
  for (const [p, f, it] of faces) if (PIECES[it.t].k !== 'door' && complete(it)) wallBack(p, f);
  for (const door of [false, true]) for (const [p, f, it] of faces) if ((PIECES[it.t].k === 'door') === door) edgeFace(p, f, it);
  const pointed = tool === 'color' && !stamp && hover ? lineAt(hover) : null;
  drawLines(Object.entries(d.lines).filter(([k]) => lineShown(k) && lineSeen(k, a) && lineEnds(k).some(q => q[a.U] >= u0 * 4 && q[a.U] <= u1 * 4 && q[a.V] >= n0 * 4 && q[a.V] <= n1 * 4)), pointed && network(pointed));
  for (const k in d.devs) if (inSlice(body(k, d.devs[k]), a)) device(k, d.devs[k]);
  if ($('seeC').checked && s >= 34) for (const k in d.devs) if (inSlice(body(k, d.devs[k]), a)) ports(k, d.devs[k]);
  if (v.id === 'cut' || $('ceil').checked) for (const [u, n] of open) front(u, n);

  /* Zonas con título, por encima de todo lo construido */
  const zoneBox = (z, c, dash) => {
    const x = X(z[a.U][0]), y = Math.min(Y(z[a.V][0]), Y(z[a.V][1] + 1)), w = (z[a.U][1] - z[a.U][0] + 1) * s, h = (z[a.V][1] - z[a.V][0] + 1) * s;
    g.globalAlpha = D ? .45 : .38; g.fillStyle = c; g.fillRect(x, y, w, h); g.globalAlpha = 1;
    g.strokeStyle = c; g.lineWidth = dash || tool === 'zone' && z.id === zone ? 4 : 2; g.setLineDash(dash ? [7, 4] : []); g.strokeRect(x + 1, y + 1, w - 2, h - 2); g.setLineDash([]);
    return [x, y, w, h];
  };
  const titles = zonesIn(a).map(z => [z, zoneBox(z, ZONE_C[z.c][1])]);
  if (drag?.mode === 'zone' && drag.v === v) { const {from: p, to: q} = drag; zoneBox(pos(a, [Math.min(p.u, q.u), Math.max(p.u, q.u)], [Math.min(p.n, q.n), Math.max(p.n, q.n)]), ZONE_C[nextColor()][1], true); }

  /* Línea de corte de la otra vista, con la flecha hacia donde mira */
  if (ui.mode === 'cut') {
    const mid = a.flip ? top(level) + s / 2 : cut.dir === 'x' ? top(cut.y) + s / 2 : X(cut.x) + s / 2, vert = !a.flip && cut.dir === 'y';
    g.globalAlpha = .6; g.strokeStyle = g.fillStyle = C.hot; g.lineWidth = 1.5; g.setLineDash([14, 4, 3, 4]);
    vert ? line(mid, 0, mid, H) : line(0, mid, W, mid); g.setLineDash([]); g.globalAlpha = 1;
    const arrow = (x, y, dx, dy) => { g.beginPath(); g.moveTo(x + dx * 12, y + dy * 12); g.lineTo(x + dy * 7, y + dx * 7); g.lineTo(x - dy * 7, y - dx * 7); g.fill(); };
    if (vert) { arrow(mid, 26, 1, 0); arrow(mid, H - 10, 1, 0); } else { const dy = a.flip ? 1 : -1; arrow(W - 14, mid, 0, dy); arrow(a.flip ? 74 : 40, mid, 0, dy); }
  }

  for (const [z, [x, y, w, h]] of titles) {
    // El título va en el centro de la parte visible, así se lee aunque la zona no quepa en pantalla.
    const L = Math.max(x, a.flip ? 60 : 26), R = Math.min(x + w, W), T = Math.max(y, 20), B = Math.min(y + h, H); if (R - L < 12 || B - T < 12) continue;
    g.font = '700 100px system-ui'; const size = Math.max(12, Math.min(26, (R - L - 16) / g.measureText(z.n).width * 100, (B - T) * .5));
    g.font = `700 ${size}px system-ui`; const tw = g.measureText(z.n).width + size * .7, th = size * 1.5, cx = (L + R) / 2, cy = (T + B) / 2;
    g.fillStyle = C.bg; g.strokeStyle = ZONE_C[z.c][1]; g.lineWidth = 2; g.beginPath(); g.roundRect(cx - tw / 2, cy - th / 2, tw, th, 5); g.fill(); g.stroke();
    text(z.n, cx, cy + 1, size, C.ink, 'center', 700);
  }

  /* Vista previa de lo que se va a colocar */
  const red = R => { g.fillStyle = '#d3202c55'; g.fillRect(...R); };
  const ghost = (L, k, it) => {
    const p = parse(k), f = p.rest[0];
    if (L === 'devs') {
      const b = body(k, it); if (!inSlice(b, a)) return; device(k, it, .75); if ($('seeC').checked) ports(k, it, .85);
      if (clashes(k, it).length) red([X(b[a.U][0] / 4), Math.min(Y(b[a.V][0] / 4), Y(b[a.V][1] / 4)), (b[a.U][1] - b[a.U][0]) * s / 4, (b[a.V][1] - b[a.V][0]) * s / 4]); return;
    }
    if (L === 'lines') { if (lineSeen(k, a)) { g.globalAlpha = .7; drawLines([[k, it]]); g.globalAlpha = 1; } return; }
    if (L === 'faces' && f === a.W) {
      const far = p[a.W] === a.w + (a.far === 'high' ? 1 : 0); if (p[a.W] !== a.w && p[a.W] !== a.w + 1) return;
      g.strokeStyle = PIECES[it.t].c; g.lineWidth = 3; g.setLineDash(far ? [] : [6, 4]); g.strokeRect(...box(p[a.U], p[a.V], s * .2)); g.setLineDash([]); return;
    }
    if (p[a.W] !== a.w) return;
    if (L === 'cells') frame(p[a.U], p[a.V], it, .55); else edgeFace(p, f, it, .7);
    if (stamp && d[L][k]) red(box(p[a.U], p[a.V], 2));
  };
  const mine = hover?.v === v ? hover : null, preview = made();
  if (stamp && hover) {
    const at = stampAt(hover);
    for (const [L, k, it] of placed(stamp, at)) ghost(L, k, it);
    const sz = {x: stamp.size[0], y: stamp.size[1], z: stamp.size[2]};
    g.strokeStyle = C.hot; g.lineWidth = 2; g.setLineDash([7, 4]);
    g.strokeRect(X(at[a.U]), Math.min(Y(at[a.V]), Y(at[a.V] + sz[a.V])), sz[a.U] * s, sz[a.V] * s); g.setLineDash([]);
  } else if (drag?.mode === 'line') { if (drag.v === v) drawLines(dragRoute().filter(k => lineSeen(k, a)).map(k => [k, preview])); }
  else if (mine && PIECES[piece].layer === 'line' && (tool === 'paint' || tool === 'rect')) {
    const n = lineNode(mine), [x, y] = n.port ? portXY(v, a, n.port) : lineXY(v, a, n, PIECES[piece].k); g.beginPath(); g.arc(x, y, n.hit ? 7 : 4, 0, 7); g.fillStyle = PIECES[piece].c; g.fill(); if (n.hit) { g.strokeStyle = C.ink; g.lineWidth = 2; g.stroke(); }
  } else if (drag?.mode === 'rect' && drag.v === v) for (const [L, k] of rectKeys(drag.from, drag.to)) ghost(L, k, preview);
  else if (mine && (!drag || drag.mode === 'carry') && (tool === 'paint' || tool === 'rect')) { const L = LAYER_OF[PIECES[piece].layer]; ghost(L, L === 'cells' ? mine.cell : L === 'faces' ? mine.face : mine.dev, preview); }
  else if (mine && tool === 'erase') { g.strokeStyle = '#d3202c'; g.lineWidth = 2; g.strokeRect(...box(mine.u, mine.n, 2)); }

  const pointed3 = v.id === 'plan' && V3.hot; // lo señalado en la vista 3D
  if (pointed3 && d[pointed3.L][pointed3.k]) {
    const p = parse(pointed3.k), q = pointed3.L === 'devs' ? body(pointed3.k, d.devs[pointed3.k]) : null;
    if (q ? inSlice(q, a) : p.z === level || p.z === level - 1) {
      const [x0, y0, w, h] = q ? [q.x[0] / 4, q.y[0] / 4, (q.x[1] - q.x[0]) / 4, (q.y[1] - q.y[0]) / 4] : p.rest[0] === 'x' ? [p.x, p.y, 0, 1] : p.rest[0] === 'y' ? [p.x, p.y, 1, 0] : [p.x, p.y, 1, 1];
      g.strokeStyle = C.hot; g.lineWidth = 2.5; g.strokeRect(X(x0) - 3, Y(y0) - 3, w * s + 6, h * s + 6);
    }
  }
  if (sel?.one?.L === 'lines') {
    g.strokeStyle = C.hot; g.lineWidth = 3; for (const k of sel.one.ks) if (d.lines[k] && lineSeen(k, a)) { const [p, q] = lineEnds(k).map(q => lineXY(v, a, q, k.slice(-1))); g.globalAlpha = .5; g.lineWidth = 12; line(...p, ...q); g.globalAlpha = 1; }
  } else if (sel?.one) {
    const {L, ks: [k]} = sel.one, it = d[L][k], p = parse(k), b = it && (L === 'devs' ? body(k, it) : Object.fromEntries(AX.map(x => [x, [p[x] * 4, p[x] * 4 + (L === 'faces' && p.rest[0] === x ? 0 : 4)]])));
    if (b && (L === 'devs' ? inSlice(b, a) : p[a.W] === a.w || L === 'faces' && p.rest[0] === a.W && p[a.W] === a.w + 1)) { const y = Math.min(Y(b[a.V][0] / 4), Y(b[a.V][1] / 4)); g.strokeStyle = C.hot; g.lineWidth = 3; g.strokeRect(X(b[a.U][0] / 4) - 5, y - 5, (b[a.U][1] - b[a.U][0]) * s / 4 + 10, (b[a.V][1] - b[a.V][0]) * s / 4 + 10); }
  } else if (sel) {
    const [p, q] = sel[a.U], [m, n] = sel[a.V], on = a.w >= sel[a.W][0] && a.w <= sel[a.W][1];
    g.strokeStyle = C.hot; g.fillStyle = C.hot + '18'; g.lineWidth = 2; g.setLineDash(on ? [] : [4, 5]);
    const R = [X(p), Math.min(Y(m), Y(n + 1)), (q - p + 1) * s, (n - m + 1) * s]; g.fillRect(...R); g.strokeRect(...R); g.setLineDash([]);
  }
  /* Regla: numeración de los ejes */
  const rule = a.flip ? 60 : 26, step = s < 26 ? 5 : 1; g.globalAlpha = .9; g.fillStyle = C.bg; g.fillRect(0, 0, W, 20); g.fillRect(0, 0, rule, H); g.globalAlpha = 1;
  for (let u = u0; u <= u1; u++) if (u % step === 0 && X(u) + s / 2 > rule + 8) text(u, X(u) + s / 2, 11, 12, C.mute, 'center', 400);
  for (let n = n0; n <= n1; n++) if (n % step === 0 && top(n) + s / 2 > 28) text(a.flip ? 'Planta ' + n : n, 5, top(n) + s / 2, 12, n === level && a.flip ? C.hot : C.mute, 'left', n === level && a.flip ? 600 : 400);
  v.where.textContent = drag?.mode === 'line' && drag.v === v ? `${fmt(dragRoute().length / 2)} m` : mine ? what(mine) : v.id === 'plan' ? 'Norte arriba · casilla de 2 m' : cut.dir === 'x' ? 'Mirando al norte' : 'Mirando al este';
}

/* ---------- Iconos: se descargan de la wiki una vez y se guardan en el navegador ---------- */
const icons = new Map(), saved = new Set(), NAMES = Object.keys(ICON_DIR);
let idb = null, icoBusy = false;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const openDb = () => { const r = indexedDB.open('sbp-iconos', 1); r.onupgradeneeded = () => r.result.createObjectStore('i'); return req(r); };
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.referrerPolicy = 'no-referrer'; i.src = src; });
async function useBlob(name, blob, keep) {
  icons.set(name, await loadImg(URL.createObjectURL(blob)));
  if (keep && idb) await req(idb.transaction('i', 'readwrite').objectStore('i').put(blob, name));
  if (!keep || idb) saved.add(name);
}
async function getIcon(name) {
  try { icons.set(name, await loadImg('iconos/' + encodeURIComponent(name))); saved.add(name); return; } catch { /* no está en la carpeta iconos/ */ }
  const url = WIKI + ICON_DIR[name] + name;
  try {
    const r = await fetch(url, {referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000)});
    if (r.ok) return await useBlob(name, await r.blob(), true);
  } catch { /* La wiki no deja leer el archivo desde otra web: se prueba como imagen normal. */ }
  try { icons.set(name, await loadImg(url)); }
  catch (e) { // Si llegó una página de error en vez de la imagen, no debe quedarse guardada.
    if (self.caches) await (await caches.open('planificador-iconos-v1')).delete(url);
    throw e;
  }
  if (navigator.serviceWorker?.controller) saved.add(name); // el service worker guarda la copia
}
async function loadIcons() {
  if (icoBusy) return; icoBusy = true;
  try { idb ??= await openDb(); } catch { /* sin almacenamiento: solo en línea */ }
  if (idb) await Promise.all(NAMES.filter(n => !icons.has(n)).map(async n => { try { const b = await req(idb.transaction('i').objectStore('i').get(n)); if (b) await useBlob(n, b, false); } catch {} }));
  for (const n of NAMES) if (!icons.has(n) && globalThis.ICONOS?.[n]) try { icons.set(n, await loadImg(globalThis.ICONOS[n])); saved.add(n); } catch {} // incluidos en el HTML
  showIcons();
  const todo = NAMES.filter(n => !saved.has(n)); let done = 0;
  const work = async () => { for (let n; (n = todo.shift());) { try { await getIcon(n); } catch {} $('icoState').textContent = `Descargando iconos: ${++done}…`; } };
  await Promise.all([1, 2, 3, 4].map(work));
  icoBusy = false; showIcons();
}
function showIcons() {
  document.querySelectorAll('img[data-i],svg[data-i]').forEach(e => { if (icons.has(e.dataset.i)) e.replaceWith(icon(e.dataset.i, e.dataset.c)); });
  const miss = NAMES.length - icons.size, online = icons.size - saved.size;
  $('icoState').textContent = !miss && !online ? `Los ${NAMES.length} iconos están guardados. Ya puedes usarlo sin conexión.`
    : [`Guardados: ${saved.size} de ${NAMES.length}.`, online && `${online} solo se ven con conexión.`, miss && `Faltan ${miss}; mientras tanto se usa un símbolo de color.`].filter(Boolean).join(' ');
  const gone = NAMES.filter(n => !icons.has(n)); $('icoMiss').hidden = !gone.length;
  $('icoList').replaceChildren(...gone.map(n => el('div', {}, el('a', {href: 'https://stationeers-wiki.com/File:' + n, target: '_blank', rel: 'noreferrer', textContent: n}))));
  draw();
}
function icon(name, color) {
  const i = icons.get(name);
  if (i) return el('img', {className: 'ico', src: i.src, alt: '', referrerPolicy: 'no-referrer'});
  const w = el('span'); w.innerHTML = '<svg class="ico" viewBox="0 0 28 28" aria-hidden="true"><rect x="4" y="4" width="20" height="20" rx="4"/></svg>';
  const s = w.firstChild; s.dataset.i = name; s.dataset.c = color; s.style.fill = color; return s;
}

/* ---------- Paneles ---------- */
const pressed = (b, on) => (b.setAttribute('aria-pressed', on), b);
const btn = (text, fn, props) => { const b = el('button', {textContent: text, ...props}); b.onclick = fn; return b; };
function setTool(t) { cancelCarry(); tool = t; stamp = null; renderPalette(); refresh(); }
/* La línea de corte solo existe con la vista de corte. */
const tools = () => TOOLS.filter(t => !['paint', 'select'].includes(t[0]) && (t[0] !== 'cut' || ui.mode === 'cut'));
function setMode(m) { cancelCarry(); ui.mode = m; if (m === 'iso' && tool === 'cut') tool = 'select'; store.set('sbp.ui', ui); renderBars(); center(); refresh(); }
function setLevel(n) { level = Math.max(-99, Math.min(99, n)); V3.lift(); refresh(); }
function setPiece(id) { cancelCarry(); sel = null; piece = id; stage = PIECES[id].st.length; stamp = null; if (tool !== 'rect' || PIECES[id].layer === 'dev' || PIECES[id].layer === 'line' || PIECES[id].k === 'door') tool = 'paint'; renderPalette(); refresh(); }
function renderPalette() {
  const box = $('palette'), P = PIECES[piece], st = $('stage'), q = $('find').value.trim().toLowerCase(), groups = new Map(); box.replaceChildren();
  for (const [id, p] of Object.entries(PIECES)) {
    if (q && !(p.n + ' ' + ITEMS[p.it].n + ' ' + p.g).toLowerCase().includes(q)) continue;
    if (!groups.has(p.g)) {
      const d = el('details', {className: 'grp', open: !!q || ui.open.includes(p.g)}, el('summary', {textContent: p.g}));
      d.ontoggle = () => { if (q || !d.isConnected) return; ui.open = ui.open.filter(n => n !== p.g).concat(d.open ? p.g : []); store.set('sbp.ui', ui); };
      groups.set(p.g, d); box.append(d);
    }
    const b = pressed(btn('', () => id === piece && holding() && !stamp ? letGo() : setPiece(id), {className: 'piece', id: 'p-' + id}), id === piece && holding() && !stamp); b.append(icon(p.ico ?? ITEMS[p.it].ico, p.c), p.n);
    if (p.dim) b.title = `${p.dim.map(n => fmt(n / 2)).join(' × ')} m (ancho × fondo × alto)${p.aprox ? ', medida aproximada' : ''}. G gira.`;
    groups.get(p.g).append(b);
  }
  if (!groups.size) box.append(el('p', {className: 'note', textContent: 'Ninguna pieza coincide.'}));
  st.replaceChildren(...P.st.map((_, i) => el('option', {value: i + 1, textContent: i + 1 === P.st.length ? 'Completo' : `Fase ${i + 1} de ${P.st.length}`})).reverse());
  st.value = stage; st.disabled = P.st.length < 2;
}
function renderSections() {
  const secs = lib.filter(d => d.kind === 'seccion');
  $('sections').replaceChildren(...secs.map(d => {
    const b = extent(d.data), z = b ? sizeOf(b).join(' × ') : 'vacía';
    return el('div', {className: 'sec-item'}, el('div', {className: 'nm', textContent: d.name}), el('div', {className: 'note', textContent: b ? `${z} casillas` : 'Vacía'}),
      el('div', {className: 'row'}, btn('Colocar', () => startStamp(d.name, d.data), {disabled: d === doc}), btn('Editar', () => open(d)), btn('Exportar', () => exportDocs(d.name, [d])), btn('Borrar', () => removeDoc(d))));
  }));
}
function removeDoc(d) {
  const i = lib.indexOf(d), wasOpen = d === doc; lib.splice(i, 1);
  if (wasOpen) open(lib.find(q => q.kind === 'base') ?? addDoc(makeDoc('base', 'Mi base')));
  flush(); renderSections(); renderDocs();
  $('toast').hidden = false; clearTimeout(toastTimer);
  $('toast').replaceChildren(`«${d.name}» borrado. `, btn('Recuperar', () => { lib.splice(i, 0, d); $('toast').hidden = true; if (wasOpen) open(d); flush(); renderSections(); renderDocs(); }, {style: 'color:var(--ink)'}));
  toastTimer = setTimeout(() => $('toast').hidden = true, 9000);
}
const addDoc = d => (lib.push(d), d);
function open(d) {
  cancelCarry(); tool = 'select'; renderPalette();
  doc = d; undo = []; redo = []; sel = null; stamp = null; before = null;
  const b = extent(d.data); if (b) { level = Math.max(b.z[0], Math.min(b.z[1], b.z[0] + 1)); cut.x = b.x[0] + b.x[1] >> 1; cut.y = b.y[0] + b.y[1] >> 1; } else { level = 0; cut.x = cut.y = 0; }
  center(); save(); refresh(); renderSections();
}
function center() {
  const parts = [extent(doc.data), ...doc.data.zones].filter(Boolean);
  const b = parts.length ? Object.fromEntries(AX.map(a => [a, [Math.min(...parts.map(p => p[a][0])), Math.max(...parts.map(p => p[a][1]))]])) : {x: [-1, 1], y: [-1, 1], z: [0, 2]}, linked = $('link').checked;
  const fit = (ui.mode === 'iso' ? [views.plan] : Object.values(views)).map(v => {
    const a = axes(v), W = v.cv.clientWidth || 600, H = v.cv.clientHeight || 300, w = b[a.U][1] - b[a.U][0] + 1, h = b[a.V][1] - b[a.V][0] + 1;
    return {v, a, W, H, w, h, s: Math.max(14, Math.min(96, (W - 60) / (w + 1), (H - 20) / (h + .6)))};
  });
  const s = Math.min(...fit.map(f => f.s));
  for (const f of fit) {
    const {v, a} = f; v.s = linked ? s : f.s;
    v.ox = 30 + f.W / 2 - (b[a.U][0] + f.w / 2) * v.s; v.oy = 10 + f.H / 2 - (a.flip ? -1 : 1) * (b[a.V][0] + f.h / 2) * v.s;
  }
  if (ui.mode === 'iso') V3.fit(b);
}
const bases = () => lib.filter(d => d.kind === 'base').sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
const when = d => d.updated ? new Date(d.updated).toLocaleString('es', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
function freeName(n) { let name = n, i = 2; while (lib.some(d => d.name === name)) name = `${n.slice(0, 74)} ${i++}`; return name; }
function newPlan() { $('dDocs').close(); $('menu').hidePopover(); open(addDoc(makeDoc('base', freeName('Base nueva')))); $('docName').select(); toast('Plano nuevo. El anterior sigue guardado en el menú «Plano».'); }
function renderMenu() {
  const others = bases().filter(d => d !== doc).slice(0, 5);
  $('recent').replaceChildren(...(others.length ? [el('h3', {textContent: 'Abrir uno anterior'})] : []), ...others.map(d => { const b = btn(d.name, () => { $('menu').hidePopover(); open(d); }); b.append(el('kbd', {textContent: when(d)})); return b; }));
}
function renderDocs() {
  $('docs').replaceChildren(...bases().map(d => el('div', {className: 'sec-item'}, el('div', {className: 'nm', textContent: d.name + (d === doc ? ' (abierto)' : '')}), el('div', {className: 'note', textContent: 'Último uso: ' + when(d)}),
    el('div', {className: 'row'}, btn('Abrir', () => { open(d); $('dDocs').close(); }), btn('Duplicar', () => { addDoc(makeDoc('base', freeName((d.name + ' (copia)').slice(0, 80)), clone(d.data))); flush(); renderDocs(); }), btn('Guardar en archivo', () => exportDocs(d.name, [d])), btn('Borrar', () => removeDoc(d))))));
}
const fmt = n => n.toLocaleString('es', {maximumFractionDigits: 1});
function renderMats() {
  const items = {}, ing = {}, unknown = [];
  for (const t of lineCells().values()) items[PIECES[t].it] = (items[PIECES[t].it] ?? 0) + 1;
  for (const L of LAYERS) if (L !== 'lines') for (const it of Object.values(doc.data[L])) PIECES[it.t].st.slice(0, it.s).forEach(st => { for (const k in st) items[k] = (items[k] ?? 0) + st[k]; });
  for (const k in items) if (ITEMS[k].ing) for (const i in ITEMS[k].ing) ing[i] = (ing[i] ?? 0) + ITEMS[k].ing[i] * items[k]; else unknown.push(ITEMS[k].n);
  const table = rows => el('table', {}, el('tbody', {}, ...rows.map(([i, n, q]) => el('tr', {}, el('td', {}, icon(i, '#8a939b')), el('td', {textContent: n}), el('td', {textContent: q})))));
  const ore = Object.keys(ing).filter(i => INGOTS[i].ore).map(i => { const o = ORES[INGOTS[i].ore]; return [o.ico, o.n, fmt(ing[i]) + ' g']; });
  const box = $('mats'); box.replaceChildren();
  if (!Object.keys(items).length) return box.append(el('p', {className: 'note', textContent: 'Coloca piezas y aquí verás qué tienes que fabricar.'}));
  box.append(el('h3', {textContent: 'Para fabricar'}), table(Object.entries(items).map(([k, q]) => [ITEMS[k].ico, ITEMS[k].n, fmt(q)])),
    el('h3', {textContent: 'Lingotes'}), table(Object.entries(ing).map(([k, q]) => [INGOTS[k].ico, INGOTS[k].n, fmt(q) + ' g'])));
  if (ore.length) box.append(el('h3', {textContent: 'Mena para los lingotes simples'}), table(ore));
  if (ing.steel) box.append(el('p', {className: 'note'}, icon(ORES.coal.ico, '#444'), 'El acero se funde aparte, con 3 partes de mena de hierro y 1 de carbón.'));
  if (unknown.length) box.append(el('p', {className: 'note', textContent: 'Sin coste en lingotes en la wiki: ' + unknown.join(', ') + '.'}));
  box.append(el('p', {className: 'note', textContent: 'Costes de la wiki. En paredes y ventanas se cuenta el acabado de un solo lado, y en las máquinas solo el kit. En cables y tuberías se cuenta una unidad por casilla de 0,5 m.'}));
}
function renderSel() {
  if (sel?.one && !sel.one.ks.every(k => doc.data[sel.one.L][k])) sel = null; // borrada o deshecha
  $('selBox').hidden = !sel; if (!sel) return;
  const one = sel.one, dev = one?.L === 'devs';
  $('selWhat').textContent = !one ? 'Todo lo que hay en la zona. Arrástrala para moverla.' : one.L === 'lines' ? 'Toda la línea conectada. Arrástrala para moverla.' : `${PIECES[doc.data[one.L][one.ks[0]].t].n}. Arrástrala para moverla.${dev ? ' G la gira.' : ''}`;
  $('bTurn').hidden = one ? !dev : !Object.keys(doc.data.devs).some(k => inBox('devs', k, sel)); for (const id of ['lims', 'bZone']) $(id).hidden = !!one;
  $('lims').replaceChildren(...limits(sel, (a, i, q) => { sel[a][i] = q; refresh(); }));
}
/* ---------- Zonas ---------- */
const nextColor = () => { const n = ZONE_C.map((_, i) => doc.data.zones.filter(z => z.c === i).length); return n.indexOf(Math.min(...n)); };
function addZone(b) {
  let i = 1; while (doc.data.zones.some(z => z.n === 'Zona ' + i)) i++;
  const z = {id: uid(), n: 'Zona ' + i, c: nextColor(), h: false, x: [...b.x], y: [...b.y], z: [...b.z]};
  doc.data.zones.push(z); zone = z.id; $('seeZ').checked = true; return z.id;
}
/* Abre el panel y deja el nombre listo para escribir. */
function nameZone(id) { if (ui.hr) toggleSide('r'); const n = document.querySelector(`[data-zone="${id}"] input[type=text]`); n?.focus(); n?.select(); }
function goZone(z) {
  if (level < z.z[0] || level > z.z[1]) level = z.z[0];
  V3.lift();
  for (const a of ['x', 'y']) if (cut[a] < z[a][0] || cut[a] > z[a][1]) cut[a] = z[a][0] + z[a][1] >> 1;
  for (const v of Object.values(views)) { const a = axes(v); v.ox = v.cv.clientWidth / 2 - (z[a.U][0] + z[a.U][1] + 1) / 2 * v.s; v.oy = v.cv.clientHeight / 2 - (a.flip ? -1 : 1) * (z[a.V][0] + z[a.V][1] + 1) / 2 * v.s; }
  sync(views.plan);
  z.h = false; $('seeZ').checked = true; save(); refresh();
}
const LIMS = {x: 'Oeste a este (x)', y: 'Norte a sur (y)', z: 'Plantas (z)'};
function limits(b, set) {
  return AX.flatMap(a => [el('span', {textContent: LIMS[a]}), ...[0, 1].map(i => {
    const n = el('input', {type: 'number', value: b[a][i], step: 1}); n.setAttribute('aria-label', `${LIMS[a]}, ${i ? 'hasta' : 'desde'}`);
    n.onchange = () => { const q = Math.max(-9999, Math.min(9999, Math.round(+n.value) || 0)); set(a, i, i ? Math.max(q, b[a][0]) : Math.min(q, b[a][1])); }; return n;
  })]);
}
function renderZones() {
  const Z = doc.data.zones, rows = new Map();
  const show = id => { zone = id; for (const [k, r] of rows) r.hidden = k !== id; draw(); };
  $('zoneHelp').hidden = !!Z.length;
  $('zones').replaceChildren(...Z.map(z => {
    const name = el('input', {type: 'text', value: z.n, maxLength: 40, ariaLabel: 'Nombre de la zona'}); name.setAttribute('list', 'zoneNames');
    name.onfocus = () => { begin(); show(z.id); };
    name.oninput = () => { z.n = name.value.trim() || 'Zona'; draw(); };
    // Sin rehacer el panel: si se está pulsando un botón, seguiría siendo el mismo.
    name.onblur = () => { name.value = z.n; commit(() => { renderBars(); draw(); }); };
    name.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') name.blur(); };
    const see = el('input', {type: 'checkbox', checked: !z.h, title: 'Mostrar u ocultar esta zona', ariaLabel: `Mostrar ${z.n}`}); see.onchange = () => edit(() => { z.h = !see.checked; });
    const more = el('div', {hidden: z.id !== zone},
      el('div', {className: 'row'}, ...ZONE_C.map(([n, c], i) => pressed(btn('', () => edit(() => { z.c = i; }), {className: 'sw', title: n, ariaLabel: n, style: `--c:${c}`}), z.c === i))),
      el('div', {className: 'lims'}, ...limits(z, (a, i, q) => edit(() => { z[a][i] = q; }))),
      el('div', {className: 'row'}, btn('Ir a la zona', () => goZone(z)), btn('Borrar zona', () => { edit(() => { Z.splice(Z.indexOf(z), 1); }); toast(`Zona «${z.n}» borrada. Deshacer: Ctrl+Z.`); })));
    rows.set(z.id, more);
    const d = el('div', {className: 'zone', style: `--c:${ZONE_C[z.c][1]}`}, el('div', {className: 'row'}, see, name), more); d.dataset.zone = z.id; return d;
  }));
}
function renderBars() {
  $('lv').textContent = level; $('ct').textContent = cut.dir === 'x' ? 'y ' + cut.y : 'x ' + cut.x;
  $('tools').replaceChildren(...tools().map(([id, n, k]) => pressed(btn(n, () => setTool(tool === id ? id === 'rect' ? 'paint' : 'select' : id), {title: id === 'rect' ? 'F. Con una pieza en el ratón, arrastra para colocar varias' : k, disabled: id === 'rect' && (!holding() || !!carry)}), !stamp && tool === id)));
  const held = stamp ? stamp.name : holding() ? PIECES[piece].n : ''; $('bDrop').hidden = !held; $('bDrop').textContent = carry ? 'Cancelar el movimiento' : `Soltar ${held}`;
  $('colors').hidden = tool !== 'color' || !!stamp;
  $('colors').replaceChildren(el('span', {textContent: 'Color de la línea:'}), ...[...PAINTS.keys(), null].map(i => pressed(btn(i === null ? 'Sin pintar' : '', () => { color = i; refresh(); }, i === null ? {} : {className: 'sw', title: PAINTS[i][0], ariaLabel: PAINTS[i][0], style: `--c:${PAINTS[i][1]}`}), color === i)));
  document.querySelectorAll('[data-in]').forEach(e => { e.hidden = e.dataset.in !== ui.mode; });
  $('mode').replaceChildren(...[['iso', '3D'], ['cut', 'Corte']].map(([m, n]) => pressed(btn(n, () => setMode(m), m === 'iso' && !V3.ok ? {disabled: true, title: 'Este navegador no tiene WebGL'} : {}), ui.mode === m)));
  $('walls').replaceChildren(...[['cut', 'Bajar las que tapan'], ['up', 'Enteras'], ['down', 'Bajadas']].map(([m, n]) => pressed(btn(n, () => { ui.walls = m; store.set('sbp.ui', ui); refresh(); }), ui.walls === m)));
  $('allUp').checked = ui.all;
  $('cutDir').replaceChildren(...[['x', 'Oeste–este'], ['y', 'Norte–sur']].map(([d, n]) => pressed(btn(n, () => { cut.dir = d; center(); refresh(); }), cut.dir === d)));
  document.querySelectorAll('[data-depth]').forEach(s => { const v = s.dataset.depth, a = axes(views[v]); s.title = 'Qué cara se usa al pulsar en el centro de una casilla'; s.replaceChildren(...['low', 'high'].map(d => pressed(btn(a[d], () => { depth[v] = d; refresh(); }), depth[v] === d))); });
  $('bUndo').disabled = !undo.length; $('bRedo').disabled = !redo.length;
  if (document.activeElement !== $('docName')) $('docName').value = doc.name;
  $('docKind').textContent = doc.kind === 'seccion' ? 'Editando una sección' : ''; $('docKind').classList.toggle('sec', doc.kind === 'seccion');
}
function refresh() { renderBars(); renderSel(); renderZones(); renderMats(); draw(); }

$('stage').onchange = () => { stage = +$('stage').value; draw(); };
$('ceil').onchange = $('seeE').onchange = $('seeC').onchange = $('seeP').onchange = $('seeZ').onchange = draw; $('find').oninput = renderPalette;
$('link').onchange = () => { sync(views.plan); draw(); };
const zoomBy = f => { const v = views.plan; zoom(v, v.cv.clientWidth / 2, v.cv.clientHeight / 2, f); if ($('link').checked) sync(v); draw(); };
$('zIn').onclick = () => zoomBy(1.25); $('zOut').onclick = () => zoomBy(.8); $('zFit').onclick = () => { center(); draw(); };
$('lvUp').onclick = () => setLevel(level + 1); $('lvDown').onclick = () => setLevel(level - 1);
const moveCut = n => { cut[cut.dir === 'x' ? 'y' : 'x'] += n; refresh(); };
$('turnL').onclick = () => V3.turn(-1); $('turnR').onclick = () => V3.turn(1);
$('allUp').onchange = () => { ui.all = $('allUp').checked; store.set('sbp.ui', ui); draw(); };
$('ctUp').onclick = () => moveCut(1); $('ctDown').onclick = () => moveCut(-1);
$('bUndo').onclick = () => travel(undo, redo); $('bRedo').onclick = () => travel(redo, undo);
$('docName').onchange = () => { doc.name = $('docName').value.trim() || 'Sin nombre'; save(); renderSections(); refresh(); };
$('bExport').onclick = () => exportDocs(doc.name, [doc]); $('bBackup').onclick = () => exportDocs('stationeers_todo', lib);
$('bImport').onclick = () => $('fImport').click();
$('fImport').onchange = async e => { await importFiles([...e.target.files]); e.target.value = ''; };
$('bTurn').onclick = turn; $('bCopy').onclick = () => copySel(false); $('bCutSel').onclick = () => copySel(true); $('bDelSel').onclick = () => edit(removeSel); $('bUnsel').onclick = () => { sel = null; refresh(); }; $('bDrop').onclick = letGo;
$('bZone').onclick = () => { let id; edit(() => { id = addZone(sel); }); nameZone(id); };
$('bSaveSec').onclick = () => {
  const data = selData(); if (!extent(data)) return toast('La selección está vacía.');
  const name = $('secName').value.trim(); if (!name) { $('secName').focus(); return toast('Ponle un nombre a la sección.'); }
  addDoc(makeDoc('seccion', name, data)); $('secName').value = ''; flush(); renderSections(); toast(`«${name}» guardada en tus secciones.`);
};
$('bDocs').onclick = () => { renderDocs(); $('dDocs').showModal(); }; $('bCloseDocs').onclick = () => $('dDocs').close();
$('bNew').onclick = $('bNew2').onclick = newPlan;
$('bDup').onclick = () => { open(addDoc(makeDoc(doc.kind, freeName((doc.name + ' (copia)').slice(0, 80)), clone(doc.data)))); toast(`Ahora editas «${doc.name}».`); };
$('bDelDoc').onclick = () => removeDoc(doc);
$('menu').addEventListener('beforetoggle', e => { if (e.newState !== 'open') return; renderMenu(); const r = $('bMenu').getBoundingClientRect(); $('menu').style.left = Math.max(8, Math.min(r.left, innerWidth - 300)) + 'px'; $('menu').style.top = r.bottom + 4 + 'px'; });
$('menu').addEventListener('click', e => e.target.closest('button') && $('menu').hidePopover());
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || $('dDocs').open) return;
  const b = {s: 'bExport', o: 'bImport'}[e.key.toLowerCase()];
  if (b) { e.preventDefault(); document.activeElement?.blur(); $(b).click(); } // blur: confirma el nombre a medio escribir
});
$('bIco').onclick = loadIcons; $('bIcoFiles').onclick = () => $('fIco').click();
/* Admite los nombres de la wiki con sus variantes: «32px-ItemKitTank.png», «StructureTank.webp», «ItemKitTank (1).png». */
const stem = n => decodeURI(n.replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/\.\w+$/, '').replace(/^\d+px-/i, '').replace(/ ?\(\d+\)$/, '').replace(/[ _-]/g, '').toLowerCase();
const loose = n => stem(n).replace(/^(item|structure)(kit)?/, '');
async function loadIconFiles(files) {
  const other = []; let n = 0;
  const exact = f => NAMES.find(q => stem(q) === stem(f.name));
  for (const f of [...files].sort((a, b) => !!exact(a) - !!exact(b))) { // los nombres exactos, al final, tienen prioridad
    const ks = exact(f) ? [exact(f)] : NAMES.filter(q => loose(q) === loose(f.name));
    try { if (!ks.length) throw 0; for (const k of ks) await useBlob(k, f, true); n++; } catch { other.push(f.name); }
  }
  renderPalette(); renderMats(); showIcons();
  toast(`Iconos cargados: ${n}.` + (other.length ? ` Sin usar: ${other.slice(0, 4).join(', ')}${other.length > 4 ? ` y ${other.length - 4} más` : ''}.` : ''));
}
$('fIco').onchange = async e => { await loadIconFiles(e.target.files); e.target.value = ''; };

/* ---------- Barras laterales ---------- */
function applyUi() {
  const b = document.body; b.style.setProperty('--lw', ui.l + 'px'); b.style.setProperty('--rw', ui.r + 'px');
  if (ui.hl) b.style.removeProperty('--lw'); if (ui.hr) b.style.removeProperty('--rw');
  b.classList.toggle('noL', ui.hl); b.classList.toggle('noR', ui.hr);
  pressed($('bLeft'), !ui.hl); pressed($('bRight'), !ui.hr);
  $('vPlan').style.flexGrow = ui.split; $('vCut').style.flexGrow = 1 - ui.split; store.set('sbp.ui', ui); draw();
}
function toggleSide(k) { ui['h' + k] = !ui['h' + k]; applyUi(); }
$('bLeft').onclick = () => toggleSide('l'); $('bRight').onclick = () => toggleSide('r');
for (const [id, k] of [['gripL', 'l'], ['gripR', 'r']]) {
  const g = $(id), set = w => { ui['h' + k] = w < 110; if (w >= 110) ui[k] = Math.round(Math.min(560, innerWidth * .4, Math.max(170, w))); applyUi(); };
  g.onpointerdown = e => { g.setPointerCapture(e.pointerId); const x0 = e.clientX; g.onpointermove = q => { if (Math.abs(q.clientX - x0) > 3) set(k === 'l' ? q.clientX - 3 : innerWidth - q.clientX - 3); }; };
  g.onpointerup = g.onpointercancel = () => g.onpointermove = null;
  g.ondblclick = () => toggleSide(k);
  g.onkeydown = e => { const dx = {ArrowLeft: -16, ArrowRight: 16}[e.key]; if (dx) { e.preventDefault(); set((ui['h' + k] ? 100 : ui[k]) + (k === 'l' ? dx : -dx)); } else if (e.key === 'Enter') toggleSide(k); };
}
$('split').onpointerdown = e => {
  $('split').setPointerCapture(e.pointerId); const m = document.querySelector('main').getBoundingClientRect();
  $('split').onpointermove = q => { const f = Math.min(.85, Math.max(.15, (q.clientY - m.top) / m.height)); ui.split = f; applyUi(); };
};
$('split').onpointerup = () => $('split').onpointermove = null;
new ResizeObserver(draw).observe($('cPlan')); new ResizeObserver(draw).observe($('cCut')); new ResizeObserver(draw).observe($('c3d'));

/* ---------- Arranque ---------- */
let undone = 0, old = false;
lib = (Array.isArray(store.get('sbp.lib')) ? store.get('sbp.lib') : []).filter(d => d?.id && d.data).map(d => { const c = clean(d.data, !(d.grid >= 2)); undone += c.loose; old ||= !(d.grid >= 2); return {...d, grid: 2, data: c.data}; });
if (!lib.length) { addDoc(makeDoc('base', 'Mi base')); addDoc(makeDoc('seccion', 'Airlock (ejemplo)', clone(AIRLOCK))); }
if (!V3.init()) ui.mode = 'cut'; else if (ui.mode !== 'cut') ui.mode = 'iso';
applyUi(); renderPalette();
open(lib.find(d => d.id === store.get('sbp.active')) ?? lib.find(d => d.kind === 'base') ?? addDoc(makeDoc('base', 'Mi base')));
if (old) { // copia de los planos tal como estaban, por si hiciera falta volver
  store.set('sbp.lib.rejilla1', store.get('sbp.lib')); flush(); toast(`Tus planos se han pasado a la rejilla de tres equipos por lado. ${undone ? looseText(undone) : ''}`);
}
navigator.storage?.persist?.();
(async () => {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) try {
    await navigator.serviceWorker.register('sw.js');
    // Los iconos se piden cuando el service worker ya puede guardarlos.
    if (!navigator.serviceWorker.controller) await Promise.race([new Promise(ok => navigator.serviceWorker.addEventListener('controllerchange', ok, {once: true})), new Promise(ok => setTimeout(ok, 4000))]);
  } catch { /* sin service worker sigue funcionando abierto como archivo */ }
  loadIcons();
})();
