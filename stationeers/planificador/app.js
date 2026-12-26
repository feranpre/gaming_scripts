'use strict';
/* Coordenadas: x hacia el este, y hacia el sur, z hacia arriba. Una casilla = rejilla grande (2 m).
   cells["x,y,z"]           pieza que ocupa la casilla entera (frames)
   faces["x,y,z,eje"]       pieza en una cara: eje x = cara oeste, y = cara norte, z = suelo.
                            La cara este/sur/techo es la oeste/norte/suelo de la casilla vecina.
   devs["x,y,z,a,b,c"]      equipo en la rejilla de 0,5 m (a, b, c de 0 a 3) */
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const AX = ['x', 'y', 'z'], LAYERS = ['cells', 'faces', 'devs'];
const LAYER_OF = {cell: 'cells', face: 'faces', dev: 'devs'};
const FORMAT = 'stationeers-planificador';
const clone = o => JSON.parse(JSON.stringify(o));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const empty = () => ({cells: {}, faces: {}, devs: {}});
const mod = (o, k, v) => ({...o, [k]: v});

/* ---------- Estado ---------- */
let lib = [], doc = null, undo = [], redo = [];
let tool = 'paint', piece = 'frame_steel', stage = 3, level = 0;
let cut = {dir: 'x', x: 0, y: 0};
let depth = {plan: 'low', cut: 'low'}, sel = null, stamp = null, hover = null, drag = null;
const TOOLS = [['paint', 'Colocar', 'B'], ['rect', 'Rectángulo', 'F'], ['erase', 'Borrar', 'E'], ['select', 'Seleccionar', 'S'], ['cut', 'Mover corte', 'C']];

/* ---------- Guardado ---------- */
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
let saveTimer = 0, toastTimer = 0;
function flush() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!store.set('sbp.lib', lib) || !store.set('sbp.active', doc.id))
    toast('El navegador no ha podido guardar. Exporta el plano a un archivo para no perderlo.');
}
function save() { doc.updated = Date.now(); clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); }
addEventListener('pagehide', () => saveTimer && flush());
// Con dos pestañas abiertas, la última en guardar pisaría a la otra: se avisa.
addEventListener('storage', e => e.key === 'sbp.lib' && toast('El planificador está abierto en otra pestaña. Usa solo una para no perder cambios.'));
function toast(t) { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }

/* ---------- Historial ---------- */
let before = null;
const begin = () => { before = JSON.stringify(doc.data); };
function commit() {
  if (before === null) return;
  if (before !== JSON.stringify(doc.data)) { undo.push(before); if (undo.length > 100) undo.shift(); redo = []; save(); }
  before = null; refresh();
}
const edit = fn => { begin(); fn(); commit(); };
function travel(from, to) { if (!from.length || drag) return; to.push(JSON.stringify(doc.data)); doc.data = JSON.parse(from.pop()); save(); refresh(); }

/* ---------- Geometría de datos ---------- */
const parse = k => { const p = k.split(','); return {x: +p[0], y: +p[1], z: +p[2], rest: p.slice(3)}; };
const inBox = (layer, k, b) => {
  const p = parse(k);
  return AX.every(a => p[a] >= b[a][0] && p[a] <= b[a][1] + (layer === 'faces' && p.rest[0] === a ? 1 : 0));
};
function extent(data) {
  const b = {x: [Infinity, -Infinity], y: [Infinity, -Infinity], z: [Infinity, -Infinity]};
  let any = false;
  for (const L of ['cells', 'devs']) for (const k in data[L]) { any = true; const p = parse(k); for (const a of AX) { b[a][0] = Math.min(b[a][0], p[a]); b[a][1] = Math.max(b[a][1], p[a]); } }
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
  return o;
}
const sizeOf = b => AX.map(a => b[a][1] - b[a][0] + 1);
/* Giro de 90° a la derecha visto desde arriba. */
function rotate(s) {
  const [w, h, t] = s.size, o = empty();
  for (const k in s.data.cells) { const p = parse(k); o.cells[[h - 1 - p.y, p.x, p.z].join()] = s.data.cells[k]; }
  for (const k in s.data.faces) {
    const p = parse(k), f = p.rest[0];
    o.faces[(f === 'x' ? [h - 1 - p.y, p.x, p.z, 'y'] : f === 'y' ? [h - p.y, p.x, p.z, 'x'] : [h - 1 - p.y, p.x, p.z, 'z']).join()] = s.data.faces[k];
  }
  for (const k in s.data.devs) { const p = parse(k), r = p.rest.map(Number); o.devs[[h - 1 - p.y, p.x, p.z, 3 - r[1], r[0], r[2]].join()] = s.data.devs[k]; }
  return {...s, data: o, size: [h, w, t]};
}
function* placed(s, at) {
  for (const L of LAYERS) for (const k in s.data[L]) { const p = parse(k); yield [L, [p.x + at.x, p.y + at.y, p.z + at.z, ...p.rest].join(), s.data[L][k]]; }
}

/* ---------- Lectura de archivos ---------- */
function clean(raw) {
  const o = empty(); let lost = 0;
  const shape = {cells: 0, faces: 1, devs: 3};
  for (const L of LAYERS) for (const [k, v] of Object.entries(raw?.[L] ?? {})) {
    const p = k.split(','), r = p.slice(3), def = v && Object.hasOwn(PIECES, v.t) ? PIECES[v.t] : null;
    const ok = def && LAYER_OF[def.layer] === L && r.length === shape[L] && p.slice(0, 3).every(n => /^-?\d{1,4}$/.test(n)) &&
      (L !== 'faces' || AX.includes(r[0])) && (L !== 'devs' || r.every(n => /^[0-3]$/.test(n)));
    if (!ok) { lost++; continue; }
    const s = Number.isInteger(v.s) ? Math.min(def.st.length, Math.max(1, v.s)) : def.st.length;
    o[L][p.map((n, i) => i < 3 ? +n : n).join()] = {t: v.t, s};
  }
  return {data: o, lost};
}
const makeDoc = (kind, name, data = empty()) => ({id: uid(), kind, name, data, updated: Date.now()});
function download(name, obj) {
  const a = el('a', {href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], {type: 'application/json'})), download: name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/ +/g, '_') + '.json'});
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const exportDocs = (name, docs) => download(name, {format: FORMAT, version: 1, items: docs.map(d => ({kind: d.kind, name: d.name, data: d.data}))});
async function importFiles(files) {
  let bases = [], secs = 0, lost = 0, bad = 0;
  for (const f of files) try {
    const j = JSON.parse(await f.text());
    if (j.format !== FORMAT || !Array.isArray(j.items)) throw 0;
    for (const it of j.items) {
      const c = clean(it.data), kind = it.kind === 'seccion' ? 'seccion' : 'base';
      const d = makeDoc(kind, String(it.name || 'Sin nombre').slice(0, 80), c.data);
      lost += c.lost; lib.push(d); kind === 'base' ? bases.push(d) : secs++;
    }
  } catch { bad++; }
  if (bases.length) open(bases[0]);
  flush(); renderSections();
  toast([bases.length && `Planos importados: ${bases.length}.`, secs && `Secciones importadas: ${secs}. Están en «Secciones guardadas».`,
    lost && `Piezas no reconocidas y descartadas: ${lost}.`, bad && `Archivos que no son de este planificador: ${bad}.`].filter(Boolean).join(' ') || 'El archivo está vacío.');
}

/* ---------- Vistas ---------- */
const views = {
  plan: {id: 'plan', cv: $('cPlan'), where: $('wPlan'), s: 56, ox: 0, oy: 0},
  cut: {id: 'cut', cv: $('cCut'), where: $('wCut'), s: 56, ox: 0, oy: 0},
};
function axes(v) {
  if (v.id === 'plan') return {U: 'x', V: 'y', W: 'z', flip: false, w: level, low: 'Suelo', high: 'Techo'};
  return cut.dir === 'x' ? {U: 'x', V: 'z', W: 'y', flip: true, w: cut.y, low: 'Fondo (norte)', high: 'Frente (sur)'}
                         : {U: 'y', V: 'z', W: 'x', flip: true, w: cut.x, low: 'Frente (oeste)', high: 'Fondo (este)'};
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
  const e = [[fu, a.U, false], [1 - fu, a.U, true], [fn, a.V, false], [1 - fn, a.V, true]].sort((q, r) => q[0] - r[0])[0];
  const edge = e[0] < .24, high = (depth[v.id] === 'high') !== !!shift;
  const axis = edge ? e[1] : a.W, hi = edge ? e[2] : high;
  const sub = {[a.U]: Math.min(3, Math.floor(fu * 4)), [a.V]: Math.min(3, Math.floor(fn * 4)), [a.W]: high ? 3 : 0};
  return {v, a, u, n, p, edge, axis, hi, cell: key(p), face: faceKey(p, axis, hi), dev: key(p, sub.x, sub.y, sub.z)};
}
const SIDE = {x: ['Oeste', 'Este'], y: ['Norte', 'Sur'], z: ['Suelo', 'Techo']};
function what(t) {
  const d = doc.data, r = [`x ${t.p.x}, y ${t.p.y}, planta ${t.p.z}`];
  const c = d.cells[t.cell], f = d.faces[t.face];
  if (c) r.push(PIECES[c.t].n + (c.s < PIECES[c.t].st.length ? ` (fase ${c.s})` : ''));
  if (PIECES[piece].layer === 'face' || f) r.push(SIDE[t.axis][+t.hi] + ': ' + (f ? PIECES[f.t].n : 'libre'));
  const dv = Object.keys(d.devs).filter(k => k.startsWith(t.cell + ',')).map(k => PIECES[d.devs[k].t].n);
  if (dv.length) r.push(dv.join(', '));
  return r.join(' · ');
}

/* ---------- Edición ---------- */
const put = (L, k) => { doc.data[L][k] = {t: piece, s: Math.min(stage, PIECES[piece].st.length)}; };
/* Al arrastrar una pared se queda en la línea donde empezó. */
function lockFace(t) {
  const l = drag.lock ??= {edge: t.edge, axis: t.axis, hi: t.hi, at: t.p[t.axis] + (t.hi ? 1 : 0)};
  return l.edge ? key(mod(t.p, l.axis, l.at), l.axis) : faceKey(t.p, l.axis, l.hi);
}
function paint(t) {
  const L = LAYER_OF[PIECES[piece].layer];
  put(L, L === 'cells' ? t.cell : L === 'devs' ? t.dev : lockFace(t));
}
/* Borra lo que se ve bajo el cursor, de lo más pequeño a lo más grande. */
function erase(t) {
  const d = doc.data;
  const near = Object.keys(d.devs).filter(k => k.startsWith(t.cell + ',')).map(k => {
    const r = parse(k).rest, i = AX.indexOf(t.a.U), j = AX.indexOf(t.a.V), q = parse(t.dev).rest;
    return [Math.max(Math.abs(r[i] - q[i]), Math.abs(r[j] - q[j])), k];
  }).sort((a, b) => a[0] - b[0])[0];
  if (near && near[0] === 0) return delete d.devs[near[1]];
  if (t.edge && d.faces[t.face]) return delete d.faces[t.face];
  if (d.cells[t.cell]) return delete d.cells[t.cell];
  if (!t.edge) delete d.faces[t.face];
}
function rectKeys(a, b) {
  const L = LAYER_OF[PIECES[piece].layer], ax = a.a, out = [];
  if (L === 'devs') return [[L, b.dev]];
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
const stampAt = t => { const W = t.a.W, o = stamp.origin; return o ? mod(t.p, W, o.b[W] + t.a.w - o.w[W]) : t.p; };
function placeStamp(t) {
  let n = 0;
  edit(() => { for (const [L, k, val] of placed(stamp, stampAt(t))) { if (doc.data[L][k]) n++; doc.data[L][k] = {...val}; } });
  if (n) toast(`Colocada. Ha sustituido ${n} ${n === 1 ? 'pieza que ya estaba' : 'piezas que ya estaban'}. Deshacer: Ctrl+Z.`);
  if (stamp.once) { stamp = null; }
  refresh();
}
function startStamp(name, data, once = false, box = null) {
  const b = extent(data);
  if (!b) return toast('Esta sección está vacía.');
  stamp = {name, data: extract(data, b), size: sizeOf(b), once,
    origin: box && {b: Object.fromEntries(AX.map(a => [a, box[a][0] + b[a][0]])), w: {x: cut.x, y: cut.y, z: level}}}; sel = null;
  toast(box ? `Haz clic para colocar ${name}. G gira, Esc termina.` : `Haz clic para colocar «${name}». Su suelo irá en la planta ${level}. G gira, Esc termina.`); refresh();
}
function copySel(move) {
  if (!sel) return;
  const data = extract(doc.data, sel);
  if (!extent(data)) return toast('La selección está vacía.');
  if (move) edit(() => removeBox(sel));
  startStamp(move ? 'lo que mueves' : 'la copia', data, move, sel);
}

/* ---------- Entrada ---------- */
let space = false; const touches = new Map(); let pinch = null;
function local(v, e) { const r = v.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function zoom(v, x, y, f) { const s = Math.min(160, Math.max(12, v.s * f)), k = s / v.s; v.ox = x - (x - v.ox) * k; v.oy = y - (y - v.oy) * k; v.s = s; }
/* Un trazo con un dedo se cancela si aparece un segundo dedo: era un gesto de zoom. */
function cancelDrag() { if (!drag) return; if (before !== null) { doc.data = JSON.parse(before); before = null; } drag = null; }
for (const v of Object.values(views)) {
  const c = v.cv;
  c.addEventListener('contextmenu', e => e.preventDefault());
  c.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = local(v, e); zoom(v, x, y, Math.exp(-e.deltaY * (e.deltaMode ? .04 : .0015))); draw(); }, {passive: false});
  c.addEventListener('pointerdown', e => {
    const [x, y] = local(v, e); c.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') { touches.set(e.pointerId, [x, y]); if (touches.size === 2) { cancelDrag(); pinch = null; return refresh(); } if (touches.size > 2) return; }
    if (drag) return;
    const t = target(v, x, y, e.shiftKey); hover = t;
    if (e.button === 1 || space) { e.preventDefault(); drag = {v, mode: 'pan', x, y}; return; }
    if (e.button === 2) { if (stamp) { stamp = null; return refresh(); } begin(); drag = {v, mode: 'erase', x, y}; erase(t); return draw(); }
    if (e.button) return;
    if (stamp) return placeStamp(t);
    if (tool === 'cut') { if (v.id === 'plan') { drag = {v, mode: 'cut'}; cut.x = t.p.x; cut.y = t.p.y; } else setLevel(t.p.z); return refresh(); }
    drag = {v, mode: tool, x, y, from: t, to: t};
    if (tool === 'select') { drag.keepW = sel && drag.v.id !== sel.by ? sel[t.a.W] : null; sel = {...boxFrom(t, t), by: v.id}; }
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
        pinch = {m, d}; return draw();
      }
    }
    if (drag && drag.v !== v) return;
    const t = hover = target(v, x, y, e.shiftKey);
    if (drag?.mode === 'pan') { v.ox += x - drag.x; v.oy += y - drag.y; drag.x = x; drag.y = y; }
    else if (drag?.mode === 'cut') { cut.x = t.p.x; cut.y = t.p.y; renderBars(); }
    else if (drag?.mode === 'select') sel = {...boxFrom(drag.from, t), by: v.id};
    else if (drag?.mode === 'rect') drag.to = t;
    else if (drag) { // Se recorren los puntos intermedios para no dejar huecos al mover rápido.
      const n = Math.max(1, Math.ceil(Math.hypot(x - drag.x, y - drag.y) / (v.s / 5)));
      for (let i = 1; i <= n; i++) { const q = target(v, drag.x + (x - drag.x) * i / n, drag.y + (y - drag.y) * i / n, e.shiftKey); drag.mode === 'erase' ? erase(q) : paint(q); }
      drag.x = x; drag.y = y;
    }
    draw();
  });
  const up = e => {
    touches.delete(e.pointerId); if (touches.size < 2) pinch = null;
    if (!drag || drag.v !== v) return;
    if (e.type === 'pointercancel') { cancelDrag(); return refresh(); }
    if (drag.mode === 'rect') for (const [L, k] of rectKeys(drag.from, drag.to)) put(L, k);
    drag = null; commit(); refresh();
  };
  c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  c.addEventListener('pointerleave', () => { if (!drag) { hover = null; draw(); } });
}
const typing = e => e.target.matches('input:not([type=checkbox]),select,textarea') || $('dDocs').open;
addEventListener('keydown', e => {
  if (typing(e)) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z') { e.preventDefault(); e.shiftKey ? travel(redo, undo) : travel(undo, redo); }
    else if (k === 'y') { e.preventDefault(); travel(redo, undo); }
    else if (k === 'c' && sel) { e.preventDefault(); copySel(false); }
    else if (k === 'x' && sel) { e.preventDefault(); copySel(true); }
    return;
  }
  if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); space = true; }
  else if (k === 'escape') { if (stamp?.once) toast('Movimiento cancelado. Con Ctrl+Z recuperas las piezas.'); stamp ? stamp = null : sel = null; refresh(); }
  else if (k === 'g' && stamp) { stamp = rotate(stamp); draw(); }
  else if ((k === 'delete' || k === 'backspace') && sel) edit(() => removeBox(sel));
  else if (k === 'pageup' || k === 'pagedown') { e.preventDefault(); setLevel(level + (k === 'pageup' ? 1 : -1)); }
  else { const t = TOOLS.find(t => t[2].toLowerCase() === k); if (t) setTool(t[0]); }
});
addEventListener('keyup', e => { if (e.code === 'Space') space = false; });
addEventListener('blur', () => space = false);
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) importFiles([...e.dataTransfer.files]); });

/* ---------- Dibujo ---------- */
const dark = matchMedia('(prefers-color-scheme:dark)'); dark.addEventListener('change', () => draw());
let queued = false;
function draw() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; for (const v of Object.values(views)) render(v); }); }
function render(v) {
  const c = v.cv, r = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
  const g = c.getContext('2d'), a = axes(v), s = v.s, D = dark.matches, d = doc.data;
  const C = D ? {grid: '#2a2f34', sub: '#20242850', ink: '#e8eaec', mute: '#8b949c', hot: '#f08a55', ground: '#3a2a20'} : {grid: '#d8dcdf', sub: '#e9ebed', ink: '#1b1f23', mute: '#747c84', hot: '#b4481a', ground: '#eadfd6'};
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = 'butt'; g.setLineDash([]);
  const X = u => px(v, u), Y = n => py(v, a, n);
  const top = n => Math.min(Y(n), Y(n + 1));       // borde superior de la casilla en pantalla
  const box = (u, n, pad = 0) => [X(u) + pad, top(n) + pad, s - 2 * pad, s - 2 * pad];
  const u0 = Math.floor(-v.ox / s) - 1, u1 = Math.ceil((W - v.ox) / s) + 1;
  const [n0, n1] = a.flip ? [Math.floor((v.oy - H) / s) - 1, Math.ceil(v.oy / s) + 1] : [Math.floor(-v.oy / s) - 1, Math.ceil((H - v.oy) / s) + 1];
  const seen = p => p[a.U] >= u0 && p[a.U] <= u1 && p[a.V] >= n0 && p[a.V] <= n1;

  if (a.flip) { g.fillStyle = C.ground; g.fillRect(0, Y(0), W, Math.max(0, H - Y(0))); }
  g.lineWidth = 1; g.strokeStyle = C.grid; g.beginPath();
  for (let u = u0; u <= u1; u++) { const x = Math.round(X(u)) + .5; g.moveTo(x, 0); g.lineTo(x, H); }
  for (let n = n0; n <= n1; n++) { const y = Math.round(Y(n)) + .5; g.moveTo(0, y); g.lineTo(W, y); }
  g.stroke();
  // Planta o corte activo, visto desde la otra vista
  g.fillStyle = C.hot + '1c';
  if (a.flip) g.fillRect(0, top(level), W, s);
  else if (cut.dir === 'x') g.fillRect(0, top(cut.y), W, s); else g.fillRect(X(cut.x), 0, s, H);

  const frame = (u, n, it, alpha = 1) => {
    const P = PIECES[it.t], full = it.s >= P.st.length, [x, y, w, h] = box(u, n, 1);
    g.globalAlpha = alpha * (full ? 1 : it.s === 2 ? .42 : .14); g.fillStyle = P.c; g.fillRect(x, y, w, h);
    g.globalAlpha = alpha; g.strokeStyle = full ? P.d : P.c; g.lineWidth = full ? 1.5 : 2; g.setLineDash(full ? [] : [5, 4]);
    g.strokeRect(x + 1, y + 1, w - 2, h - 2);
    if (full) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y + h); g.moveTo(x + w, y); g.lineTo(x, y + h); g.stroke(); }
    else if (s > 30) { g.setLineDash([]); g.fillStyle = C.ink; g.font = '600 12px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(`fase ${it.s}`, x + w / 2, y + h / 2); }
    g.setLineDash([]); g.globalAlpha = 1;
  };
  const edgeFace = (p, axis, it, alpha = 1) => {
    const P = PIECES[it.t], full = it.s >= P.st.length, th = Math.max(4, s * (P.k === 'door' ? .15 : .1));
    let x1, y1, x2, y2;
    if (axis === a.U) { x1 = x2 = X(p[a.U]); y1 = top(p[a.V]); y2 = y1 + s; } else { y1 = y2 = Y(p[a.V]); x1 = X(p[a.U]); x2 = x1 + s; }
    g.globalAlpha = alpha; g.setLineDash(full ? [] : [6, 4]);
    g.strokeStyle = D ? '#0c0e10' : '#fff'; g.lineWidth = th + 2; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.strokeStyle = P.c; g.lineWidth = th; g.stroke(); g.setLineDash([]);
    if (P.k === 'win') { g.strokeStyle = '#fff'; g.lineWidth = Math.max(1, th / 4); g.stroke(); }
    if (P.k === 'door') {
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, k = th * .8; g.strokeStyle = '#3d2600'; g.lineWidth = 2; g.beginPath();
      axis === a.U ? (g.moveTo(mx - k, my), g.lineTo(mx + k, my)) : (g.moveTo(mx, my - k), g.lineTo(mx, my + k)); g.stroke();
    }
    g.globalAlpha = 1;
  };
  const device = (u, n, sub, it, alpha = 1) => {
    const P = PIECES[it.t], q = s / 4, z = Math.max(9, q * 1.25), cx = X(u) + (sub[0] + .5) * q, cy = a.flip ? Y(n) - (sub[1] + .5) * q : Y(n) + (sub[1] + .5) * q;
    const img = icons.get(PIECES[it.t].ico ?? ITEMS[P.it].ico);
    g.globalAlpha = alpha; g.fillStyle = D ? '#262b30' : '#fff'; g.strokeStyle = P.c; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(cx - z / 2, cy - z / 2, z, z, 3); g.fill(); g.stroke();
    if (img) g.drawImage(img, cx - z / 2 + 1, cy - z / 2 + 1, z - 2, z - 2);
    else { g.fillStyle = P.c; g.font = `700 ${Math.max(6, z * (P.a.length > 2 ? .4 : .55))}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(P.a, cx, cy + .5); }
    g.globalAlpha = 1;
  };
  // Marca de la cara que queda por delante o por detrás del plano
  const marks = (u, n, high) => {
    const p = pos(a, u, n), nb = d.cells[key(mod(p, a.W, a.w + (high ? 1 : -1)))], fc = d.faces[faceKey(p, a.W, high)];
    if (!nb && !fc) return;
    const P = PIECES[(fc ?? nb).t], z = Math.max(5, s * .17), m = s * .12, x = X(u) + (high ? s - m - z : m), y = top(n) + (high ? m : s - m - z);
    if (!high && fc) { g.fillStyle = P.c + '38'; g.fillRect(...box(u, n, 1)); }
    if (fc) { g.fillStyle = D ? '#181b1f' : '#fff'; g.fillRect(x, y, z, z); g.strokeStyle = P.c; g.lineWidth = Math.max(2, z * .25); g.setLineDash(fc.s < P.st.length ? [3, 2] : []); g.strokeRect(x + 1, y + 1, z - 2, z - 2); g.setLineDash([]); }
    else { const full = nb.s >= P.st.length; g.globalAlpha = full ? 1 : .45; g.fillStyle = P.c; g.fillRect(x, y, z, z); g.globalAlpha = 1; }
  };

  const slice = [], touch = new Map(), mark = (u, n) => touch.set(u + ',' + n, [u, n]);
  for (const k in d.cells) {
    const p = parse(k); if (!seen(p)) continue;
    const dw = p[a.W] - a.w;
    if (!dw) slice.push([p, d.cells[k]]); else if (Math.abs(dw) === 1) mark(p[a.U], p[a.V]);
    if (dw === -1 && v.id === 'plan' && $('ghost').checked) frame(p[a.U], p[a.V], d.cells[k], .2);
  }
  for (const k in d.faces) { const p = parse(k); if (p.rest[0] === a.W && seen(p) && (p[a.W] === a.w || p[a.W] === a.w + 1)) mark(p[a.U], p[a.V]); }
  for (const [u, n] of touch.values()) if (!d.cells[key(pos(a, u, n))]) { marks(u, n, false); marks(u, n, true); }
  for (const [p, it] of slice) frame(p[a.U], p[a.V], it);
  for (const k in d.faces) { const p = parse(k); if (p.rest[0] !== a.W && p[a.W] === a.w && seen(p)) edgeFace(p, p.rest[0], d.faces[k]); }
  const ui = AX.indexOf(a.U), vi = AX.indexOf(a.V);
  for (const k in d.devs) { const p = parse(k); if (p[a.W] === a.w && seen(p)) device(p[a.U], p[a.V], [+p.rest[ui], +p.rest[vi]], d.devs[k]); }

  // Vista previa de lo que se va a colocar
  const ghost = (L, k, it, bad) => {
    const p = parse(k), f = p.rest[0];
    if (L === 'faces' && f === a.W) {
      if (p[a.W] !== a.w && p[a.W] !== a.w + 1) return;
      g.strokeStyle = PIECES[it.t].c; g.lineWidth = 3; g.setLineDash(p[a.W] === a.w ? [] : [6, 4]); g.strokeRect(...box(p[a.U], p[a.V], s * .2)); g.setLineDash([]); return;
    }
    if (p[a.W] !== a.w) return;
    if (L === 'cells') frame(p[a.U], p[a.V], it, .55); else if (L === 'faces') edgeFace(p, f, it, .7); else device(p[a.U], p[a.V], [+p.rest[ui], +p.rest[vi]], it, .8);
    if (bad) { g.fillStyle = '#d3202c55'; g.fillRect(...box(p[a.U], p[a.V], 2)); }
  };
  const mine = hover?.v === v ? hover : null, preview = {t: piece, s: Math.min(stage, PIECES[piece].st.length)};
  if (stamp && hover) {
    const at = stampAt(hover);
    for (const [L, k, it] of placed(stamp, at)) ghost(L, k, it, !!d[L][k]);
    const sz = {x: stamp.size[0], y: stamp.size[1], z: stamp.size[2]};
    g.strokeStyle = C.hot; g.lineWidth = 2; g.setLineDash([7, 4]);
    g.strokeRect(X(at[a.U]), Math.min(Y(at[a.V]), Y(at[a.V] + sz[a.V])), sz[a.U] * s, sz[a.V] * s); g.setLineDash([]);
  } else if (drag?.mode === 'rect' && drag.v === v) for (const [L, k] of rectKeys(drag.from, drag.to)) ghost(L, k, preview);
  else if (mine && !drag && (tool === 'paint' || tool === 'rect')) { const L = LAYER_OF[PIECES[piece].layer]; ghost(L, L === 'cells' ? mine.cell : L === 'faces' ? mine.face : mine.dev, preview); }
  else if (mine && tool === 'erase') { g.strokeStyle = '#d3202c'; g.lineWidth = 2; g.strokeRect(...box(mine.u, mine.n, 2)); }

  if (sel) {
    const [p, q] = sel[a.U], [m, n] = sel[a.V], on = a.w >= sel[a.W][0] && a.w <= sel[a.W][1];
    g.strokeStyle = C.hot; g.fillStyle = C.hot + '18'; g.lineWidth = 2; g.setLineDash(on ? [] : [4, 5]);
    const R = [X(p), Math.min(Y(m), Y(n + 1)), (q - p + 1) * s, (n - m + 1) * s]; g.fillRect(...R); g.strokeRect(...R); g.setLineDash([]);
  }
  // Numeración de los ejes
  g.fillStyle = C.mute; g.font = '12px system-ui'; const step = s < 26 ? 5 : 1;
  g.textAlign = 'center'; g.textBaseline = 'top'; for (let u = u0; u <= u1; u++) if (u % step === 0 && X(u) + s / 2 > 60) g.fillText(u, X(u) + s / 2, 4);
  g.textAlign = 'left'; g.textBaseline = 'middle'; for (let n = n0; n <= n1; n++) if (n % step === 0 && top(n) + s / 2 > 26) g.fillText(a.flip && s >= 40 ? 'Planta ' + n : n, 5, top(n) + s / 2);
  v.where.textContent = mine ? what(mine) : v.id === 'plan' ? 'Norte arriba · casilla de 2 m' : cut.dir === 'x' ? 'Mirando al norte' : 'Mirando al este';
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
function setTool(t) { tool = t; stamp = null; refresh(); }
function setLevel(n) { level = Math.max(-99, Math.min(99, n)); refresh(); }
function setPiece(id) { piece = id; stage = PIECES[id].st.length; stamp = null; if (tool !== 'rect' || PIECES[id].layer === 'dev' || PIECES[id].k === 'door') tool = 'paint'; renderPalette(); refresh(); }
function renderPalette() {
  const box = $('palette'), P = PIECES[piece], st = $('stage'); box.replaceChildren(); let g = '';
  for (const [id, p] of Object.entries(PIECES)) {
    if (p.g !== g) box.append(el('h3', {textContent: g = p.g}));
    box.append(pressed(btn('', () => setPiece(id), {className: 'piece', id: 'p-' + id}), id === piece)); box.lastChild.append(icon(p.ico ?? ITEMS[p.it].ico, p.c), p.n);
  }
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
  $('toast').replaceChildren(`«${d.name}» borrado. `, btn('Recuperar', () => { lib.splice(i, 0, d); $('toast').hidden = true; flush(); renderSections(); renderDocs(); }, {style: 'color:var(--ink)'}));
  toastTimer = setTimeout(() => $('toast').hidden = true, 9000);
}
const addDoc = d => (lib.push(d), d);
function open(d) {
  doc = d; undo = []; redo = []; sel = null; stamp = null; before = null;
  const b = extent(d.data); if (b) { level = Math.max(b.z[0], Math.min(b.z[1], b.z[0] + 1)); cut.x = b.x[0] + b.x[1] >> 1; cut.y = b.y[0] + b.y[1] >> 1; } else { level = 0; cut.x = cut.y = 0; }
  center(); save(); refresh(); renderSections();
}
function center() {
  const b = extent(doc.data) ?? {x: [-1, 1], y: [-1, 1], z: [0, 2]};
  for (const v of Object.values(views)) {
    const a = axes(v), W = v.cv.clientWidth || 600, H = v.cv.clientHeight || 300, w = b[a.U][1] - b[a.U][0] + 1, h = b[a.V][1] - b[a.V][0] + 1;
    v.s = Math.max(14, Math.min(72, W / (w + 2), H / (h + 1)));
    v.ox = W / 2 - (b[a.U][0] + w / 2) * v.s; v.oy = H / 2 - (a.flip ? -1 : 1) * (b[a.V][0] + h / 2) * v.s;
  }
}
function renderDocs() {
  $('docs').replaceChildren(...lib.filter(d => d.kind === 'base').map(d => el('div', {className: 'sec-item'}, el('div', {className: 'nm', textContent: d.name + (d === doc ? ' (abierto)' : '')}),
    el('div', {className: 'row'}, btn('Abrir', () => { open(d); $('dDocs').close(); }), btn('Duplicar', () => { addDoc(makeDoc('base', (d.name + ' (copia)').slice(0, 80), clone(d.data))); flush(); renderDocs(); }), btn('Exportar', () => exportDocs(d.name, [d])), btn('Borrar', () => removeDoc(d))))));
}
const fmt = n => n.toLocaleString('es', {maximumFractionDigits: 1});
function renderMats() {
  const items = {}, ing = {}, unknown = [];
  for (const L of LAYERS) for (const it of Object.values(doc.data[L])) PIECES[it.t].st.slice(0, it.s).forEach(st => { for (const k in st) items[k] = (items[k] ?? 0) + st[k]; });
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
  box.append(el('p', {className: 'note', textContent: 'Costes de la wiki. En paredes y ventanas se cuenta el acabado de un solo lado.'}));
}
function renderSel() {
  $('selBox').hidden = !sel; if (!sel) return;
  const names = {x: 'Oeste a este (x)', y: 'Norte a sur (y)', z: 'Plantas (z)'};
  $('lims').replaceChildren(...AX.flatMap(a => [el('span', {textContent: names[a]}), ...[0, 1].map(i => {
    const n = el('input', {type: 'number', value: sel[a][i], step: 1}); n.setAttribute('aria-label', `${names[a]}, ${i ? 'hasta' : 'desde'}`);
    n.onchange = () => { const q = Math.round(+n.value) || 0; sel[a][i] = i ? Math.max(q, sel[a][0]) : Math.min(q, sel[a][1]); refresh(); }; return n;
  })]));
}
function renderBars() {
  $('lv').textContent = level; $('ct').textContent = cut.dir === 'x' ? 'y ' + cut.y : 'x ' + cut.x;
  $('tools').replaceChildren(...TOOLS.map(([id, n, k]) => pressed(btn(n, () => setTool(id), {title: k}), !stamp && tool === id)));
  $('cutDir').replaceChildren(...[['x', 'Oeste–este'], ['y', 'Norte–sur']].map(([d, n]) => pressed(btn(n, () => { cut.dir = d; center(); refresh(); }), cut.dir === d)));
  document.querySelectorAll('[data-depth]').forEach(s => { const v = s.dataset.depth, a = axes(views[v]); s.title = 'Qué cara se usa al pulsar en el centro de una casilla'; s.replaceChildren(...['low', 'high'].map(d => pressed(btn(a[d], () => { depth[v] = d; refresh(); }), depth[v] === d))); });
  $('bUndo').disabled = !undo.length; $('bRedo').disabled = !redo.length;
  if (document.activeElement !== $('docName')) $('docName').value = doc.name;
  $('docKind').textContent = doc.kind === 'seccion' ? 'Editando una sección' : 'Plano de base'; $('docKind').classList.toggle('sec', doc.kind === 'seccion');
}
function refresh() { renderBars(); renderSel(); renderMats(); draw(); }

$('stage').onchange = () => { stage = +$('stage').value; draw(); };
$('ghost').onchange = draw;
$('lvUp').onclick = () => setLevel(level + 1); $('lvDown').onclick = () => setLevel(level - 1);
const moveCut = n => { cut[cut.dir === 'x' ? 'y' : 'x'] += n; refresh(); };
$('ctUp').onclick = () => moveCut(1); $('ctDown').onclick = () => moveCut(-1);
$('bUndo').onclick = () => travel(undo, redo); $('bRedo').onclick = () => travel(redo, undo);
$('docName').onchange = () => { doc.name = $('docName').value.trim() || 'Sin nombre'; save(); renderSections(); refresh(); };
$('bExport').onclick = () => exportDocs(doc.name, [doc]); $('bBackup').onclick = () => exportDocs('stationeers_todo', lib);
$('bImport').onclick = () => $('fImport').click();
$('fImport').onchange = async e => { await importFiles([...e.target.files]); e.target.value = ''; };
$('bCopy').onclick = () => copySel(false); $('bCutSel').onclick = () => copySel(true); $('bDelSel').onclick = () => edit(() => removeBox(sel)); $('bUnsel').onclick = () => { sel = null; refresh(); };
$('bSaveSec').onclick = () => {
  const data = extract(doc.data, sel); if (!extent(data)) return toast('La selección está vacía.');
  const name = $('secName').value.trim(); if (!name) { $('secName').focus(); return toast('Ponle un nombre a la sección.'); }
  addDoc(makeDoc('seccion', name, data)); $('secName').value = ''; flush(); renderSections(); toast(`«${name}» guardada en tus secciones.`);
};
$('bDocs').onclick = () => { renderDocs(); $('dDocs').showModal(); }; $('bCloseDocs').onclick = () => $('dDocs').close();
$('bNew').onclick = () => { open(addDoc(makeDoc('base', 'Base nueva'))); $('dDocs').close(); $('docName').select(); };
$('bIco').onclick = loadIcons; $('bIcoFiles').onclick = () => $('fIco').click();
$('fIco').onchange = async e => { let n = 0; for (const f of e.target.files) { const k = NAMES.find(q => q.replace(/\.\w+$/, '').toLowerCase() === f.name.replace(/\.\w+$/, '').toLowerCase()); if (k) try { await useBlob(k, f, true); n++; } catch {} } e.target.value = ''; showIcons(); toast(`Iconos cargados: ${n}.`); };
$('split').onpointerdown = e => {
  $('split').setPointerCapture(e.pointerId); const m = document.querySelector('main').getBoundingClientRect();
  $('split').onpointermove = q => { const f = Math.min(.85, Math.max(.15, (q.clientY - m.top) / m.height)); $('vPlan').style.flexGrow = f; $('vCut').style.flexGrow = 1 - f; draw(); };
};
$('split').onpointerup = () => $('split').onpointermove = null;
new ResizeObserver(draw).observe($('cPlan')); new ResizeObserver(draw).observe($('cCut'));

/* ---------- Arranque ---------- */
lib = (Array.isArray(store.get('sbp.lib')) ? store.get('sbp.lib') : []).filter(d => d?.id && d.data).map(d => ({...d, data: clean(d.data).data}));
if (!lib.length) { addDoc(makeDoc('base', 'Mi base')); addDoc(makeDoc('seccion', 'Airlock (ejemplo)', clone(AIRLOCK))); }
renderPalette();
open(lib.find(d => d.id === store.get('sbp.active')) ?? lib.find(d => d.kind === 'base') ?? addDoc(makeDoc('base', 'Mi base')));
navigator.storage?.persist?.();
(async () => {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) try {
    await navigator.serviceWorker.register('sw.js');
    // Los iconos se piden cuando el service worker ya puede guardarlos.
    if (!navigator.serviceWorker.controller) await Promise.race([new Promise(ok => navigator.serviceWorker.addEventListener('controllerchange', ok, {once: true})), new Promise(ok => setTimeout(ok, 4000))]);
  } catch { /* sin service worker sigue funcionando abierto como archivo */ }
  loadIcons();
})();
