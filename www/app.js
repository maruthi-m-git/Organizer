/* ---------- tiny IndexedDB wrapper ---------- */
let _db;
function openDB() {
  return new Promise((res, rej) => {
    if (_db) return res(_db);
    const r = indexedDB.open('studyhub', 1);
    r.onupgradeneeded = () => {
      ['subjects', 'files', 'notes', 'todos'].forEach(s =>
        r.result.createObjectStore(s, { keyPath: 'id' }));
    };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return openDB().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const rq = fn(t.objectStore(store));
    t.oncomplete = () => res(rq && rq.result);
    t.onerror = () => rej(t.error);
  }));
}
const DB = {
  all: s => tx(s, 'readonly', o => o.getAll()),
  get: (s, id) => tx(s, 'readonly', o => o.get(id)),
  put: (s, v) => tx(s, 'readwrite', o => o.put(v)),
  del: (s, id) => tx(s, 'readwrite', o => o.delete(id))
};

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LEVELS = [0, 25, 50, 75, 100];
const main = $('#main'), title = $('#title'), backBtn = $('#back');
let tab = 'subjects', curSubject = null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1600);
}
function ask(label, value = '') {
  return new Promise(res => {
    $('#mtitle').textContent = label;
    const i = $('#minput'); i.value = value;
    $('#modal').hidden = false; i.focus();
    const done = v => { $('#modal').hidden = true; res(v); };
    $('#mok').onclick = () => done(i.value.trim());
    $('#mcancel').onclick = () => done(null);
  });
}

/* ---------- navigation ---------- */
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  tab = b.dataset.tab; curSubject = null;
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  render();
});
backBtn.onclick = () => { curSubject = null; render(); };

function render() {
  backBtn.hidden = !curSubject;
  if (tab === 'subjects') return curSubject ? renderFiles() : renderSubjects();
  if (tab === 'notes') return renderNotes();
  if (tab === 'todo') return renderTodo();
}

/* ---------- subjects ---------- */
async function renderSubjects() {
  title.textContent = 'Subjects';
  const [subs, files] = await Promise.all([DB.all('subjects'), DB.all('files')]);
  subs.sort((a, b) => a.created - b.created);
  let h = `<button class="btn full" data-a="addSubject">+ Add Subject</button>`;
  if (!subs.length) h += `<p class="empty">No subjects yet.<br>Add one to start uploading notes.</p>`;
  for (const s of subs) {
    const fs = files.filter(f => f.subjectId === s.id);
    const p = fs.length ? Math.round(fs.reduce((a, f) => a + f.progress, 0) / fs.length) : 0;
    h += `<div class="card" data-a="openSubject" data-id="${s.id}">
      <div class="row"><b>${esc(s.name)}</b><span class="chip">${p}%</span>
      <button class="x" data-a="delSubject" data-id="${s.id}">✕</button></div>
      <small>${fs.length} file(s)</small>
      <div class="bar"><i style="width:${p}%"></i></div></div>`;
  }
  main.innerHTML = h;
}

async function renderFiles() {
  const s = await DB.get('subjects', curSubject);
  if (!s) { curSubject = null; return render(); }
  title.textContent = s.name;
  const files = (await DB.all('files')).filter(f => f.subjectId === curSubject).sort((a, b) => a.added - b.added);
  let h = `<button class="btn full" data-a="upload">+ Upload PDF / Image</button>`;
  if (!files.length) h += `<p class="empty">No files in this subject yet.</p>`;
  for (const f of files) {
    h += `<div class="card">
      <div class="row" data-a="openFile" data-id="${f.id}">
        <span class="ico">${f.type === 'pdf' ? 'PDF' : 'IMG'}</span>
        <b>${esc(f.name)}</b>
        <span class="chip">${f.progress}%</span>
        <button class="x" data-a="delFile" data-id="${f.id}">✕</button>
      </div>
      <div class="bar"><i style="width:${f.progress}%"></i></div>
      <div class="lv">${LEVELS.map(l =>
        `<button class="${f.progress === l ? 'on' : ''}" data-a="setP" data-id="${f.id}" data-v="${l}">${l}%</button>`).join('')}</div>
      <button class="btn sm" data-a="openFile" data-id="${f.id}">Open</button>
    </div>`;
  }
  main.innerHTML = h;
}

$('#picker').onchange = async e => {
  const list = [...e.target.files];
  let n = 0;
  for (const file of list) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const isImg = file.type.startsWith('image/');
    if (!isPdf && !isImg) continue;
    await DB.put('files', {
      id: uid(), subjectId: curSubject, name: file.name,
      type: isPdf ? 'pdf' : 'image', progress: 0, blob: file, added: Date.now()
    });
    n++;
  }
  e.target.value = '';
  toast(n + ' file(s) added');
  render();
};

/* ---------- viewer ---------- */
let zoom = 1, viewToken = 0, objUrl = null;
function applyZoom() {
  document.querySelectorAll('#vbody canvas, #vbody img').forEach(el => el.style.width = (zoom * 100) + '%');
}
$('#zin').onclick = () => { zoom = Math.min(4, zoom + 0.25); applyZoom(); };
$('#zout').onclick = () => { zoom = Math.max(0.5, zoom - 0.25); applyZoom(); };
function closeViewer() {
  viewToken++;
  $('#viewer').hidden = true; $('#vbody').innerHTML = '';
  if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
}
$('#vclose').onclick = closeViewer;

async function openFile(id) {
  const f = await DB.get('files', id);
  if (!f) return;
  zoom = 1; const token = ++viewToken;
  $('#vname').textContent = f.name;
  const box = $('#vbody'); box.innerHTML = '';
  $('#viewer').hidden = false;
  if (f.type === 'image') {
    objUrl = URL.createObjectURL(f.blob);
    const img = document.createElement('img');
    img.src = objUrl; img.style.width = '100%';
    box.appendChild(img);
    return;
  }
  if (typeof pdfjsLib === 'undefined') { box.innerHTML = '<p class="empty">PDF viewer not loaded.</p>'; return; }
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
    const buf = await f.blob.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 1; i <= pdf.numPages; i++) {
      if (token !== viewToken) return;
      const page = await pdf.getPage(i);
      const v0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: (box.clientWidth / v0.width) * dpr });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      c.style.width = (zoom * 100) + '%';
      box.appendChild(c);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    }
  } catch (err) {
    box.innerHTML = '<p class="empty">Could not open this PDF.</p>';
  }
}

/* ---------- notes (handwriting) ---------- */
const W = 900, H = 1300;
const pad = $('#pad');
let ed = null, drawing = false, last = null;

async function renderNotes() {
  title.textContent = 'Handwritten Notes';
  const notes = (await DB.all('notes')).sort((a, b) => b.updated - a.updated);
  let h = `<button class="btn full" data-a="newNote">+ New Note</button>`;
  if (!notes.length) h += `<p class="empty">No notes yet.<br>Tap New Note and write on screen.</p>`;
  for (const n of notes) {
    h += `<div class="card" data-a="openNote" data-id="${n.id}">
      ${n.img ? `<img class="thumb" src="${n.img}">` : ''}
      <div class="row"><b>${esc(n.title)}</b>
      <button class="x" data-a="delNote" data-id="${n.id}">✕</button></div>
      <small>${new Date(n.updated).toLocaleString()}</small></div>`;
  }
  main.innerHTML = h;
}

async function openNote(id) {
  const n = id ? await DB.get('notes', id) : null;
  ed = { id: n ? n.id : uid(), created: n ? n.created : Date.now(), tool: 'pen', color: '#ffffff', size: 4, undo: [] };
  pad.width = W; pad.height = H;
  ed.ctx = pad.getContext('2d');
  ed.ctx.lineCap = 'round'; ed.ctx.lineJoin = 'round';
  $('#ntitle').value = n ? n.title : '';
  $('#size').value = 4;
  pad.classList.remove('scroll');
  document.querySelectorAll('.tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === 'pen'));
  document.querySelectorAll('.colors i').forEach(i => i.classList.toggle('on', i.dataset.c === '#ffffff'));
  $('#editor').hidden = false;
  if (n && n.img) {
    const im = new Image();
    im.onload = () => ed.ctx.drawImage(im, 0, 0, W, H);
    im.src = n.img;
  }
}
async function saveNote(silent) {
  if (!ed) return;
  await DB.put('notes', {
    id: ed.id, title: $('#ntitle').value.trim() || 'Untitled',
    created: ed.created, updated: Date.now(), img: pad.toDataURL('image/png')
  });
  if (!silent) toast('Note saved');
}
async function closeEditor() {
  await saveNote(true);
  $('#editor').hidden = true; ed = null;
  render();
}
$('#eclose').onclick = closeEditor;
$('#esave').onclick = () => saveNote(false);

function pos(e) {
  const r = pad.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
function stroke(a, b) {
  const c = ed.ctx;
  c.globalCompositeOperation = ed.tool === 'eraser' ? 'destination-out' : 'source-over';
  c.strokeStyle = ed.color;
  c.lineWidth = ed.tool === 'eraser' ? ed.size * 4 : ed.size;
  c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
}
function snap() {
  ed.undo.push(ed.ctx.getImageData(0, 0, W, H));
  if (ed.undo.length > 10) ed.undo.shift();
}
pad.addEventListener('pointerdown', e => {
  if (!ed || ed.tool === 'scroll') return;
  pad.setPointerCapture(e.pointerId);
  snap(); drawing = true; last = pos(e);
  stroke(last, { x: last.x + 0.01, y: last.y });
});
pad.addEventListener('pointermove', e => {
  if (!drawing) return;
  const p = pos(e); stroke(last, p); last = p;
});
['pointerup', 'pointercancel'].forEach(t => pad.addEventListener(t, () => drawing = false));

document.querySelectorAll('.tools [data-tool]').forEach(b => b.onclick = () => {
  ed.tool = b.dataset.tool;
  document.querySelectorAll('.tools [data-tool]').forEach(x => x.classList.toggle('on', x === b));
  pad.classList.toggle('scroll', ed.tool === 'scroll');
});
document.querySelectorAll('.colors i').forEach(i => i.onclick = () => {
  ed.color = i.dataset.c;
  document.querySelectorAll('.colors i').forEach(x => x.classList.toggle('on', x === i));
  if (ed.tool !== 'pen') document.querySelector('[data-tool=pen]').click();
});
$('#size').oninput = e => ed.size = +e.target.value;
$('#undo').onclick = () => { const s = ed.undo.pop(); if (s) ed.ctx.putImageData(s, 0, 0); };
$('#clear').onclick = () => { if (confirm('Clear the whole page?')) { snap(); ed.ctx.clearRect(0, 0, W, H); } };

/* ---------- to-do ---------- */
async function renderTodo() {
  title.textContent = 'To-Do List';
  const todos = (await DB.all('todos')).sort((a, b) => a.created - b.created);
  const left = todos.filter(t => !t.done).length;
  let h = `<div class="row" style="margin-bottom:14px">
    <input id="tinput" placeholder="Add a task..." maxlength="120">
    <button class="btn" data-a="addTodo">Add</button></div>
    <p><small>${left} pending · ${todos.length - left} done</small></p>`;
  if (!todos.length) h += `<p class="empty">Nothing to do. Add your first task.</p>`;
  for (const t of todos) {
    h += `<div class="card todo ${t.done ? 'done' : ''}">
      <input type="checkbox" data-a="toggleTodo" data-id="${t.id}" ${t.done ? 'checked' : ''}>
      <span>${esc(t.text)}</span>
      <button class="x" data-a="delTodo" data-id="${t.id}">✕</button></div>`;
  }
  if (todos.some(t => t.done)) h += `<button class="btn ghost full" data-a="clearDone">Clear completed</button>`;
  main.innerHTML = h;
}

/* ---------- click handling ---------- */
main.addEventListener('click', async e => {
  const el = e.target.closest('[data-a]');
  if (!el) return;
  const a = el.dataset.a, id = el.dataset.id;
  if (el.type === 'checkbox' && a === 'toggleTodo') {
    const t = await DB.get('todos', id); t.done = el.checked;
    await DB.put('todos', t); return renderTodo();
  }
  switch (a) {
    case 'addSubject': {
      const n = await ask('Subject name');
      if (n) { await DB.put('subjects', { id: uid(), name: n, created: Date.now() }); render(); }
      break;
    }
    case 'openSubject': curSubject = id; render(); break;
    case 'delSubject':
      if (confirm('Delete this subject and all its files?')) {
        const fs = (await DB.all('files')).filter(f => f.subjectId === id);
        for (const f of fs) await DB.del('files', f.id);
        await DB.del('subjects', id); render();
      }
      break;
    case 'upload': $('#picker').click(); break;
    case 'openFile': openFile(id); break;
    case 'delFile':
      if (confirm('Delete this file?')) { await DB.del('files', id); render(); }
      break;
    case 'setP': {
      const f = await DB.get('files', id); f.progress = +el.dataset.v;
      await DB.put('files', f); render(); break;
    }
    case 'newNote': openNote(null); break;
    case 'openNote': openNote(id); break;
    case 'delNote':
      if (confirm('Delete this note?')) { await DB.del('notes', id); render(); }
      break;
    case 'addTodo': {
      const i = $('#tinput'); const v = i.value.trim();
      if (v) { await DB.put('todos', { id: uid(), text: v, done: false, created: Date.now() }); renderTodo(); }
      break;
    }
    case 'delTodo': await DB.del('todos', id); renderTodo(); break;
    case 'clearDone':
      for (const t of (await DB.all('todos')).filter(t => t.done)) await DB.del('todos', t.id);
      renderTodo(); break;
  }
});

/* ---------- Android back button ---------- */
try {
  const A = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App;
  if (A) A.addListener('backButton', () => {
    if (!$('#modal').hidden) $('#mcancel').click();
    else if (!$('#viewer').hidden) closeViewer();
    else if (!$('#editor').hidden) closeEditor();
    else if (curSubject) { curSubject = null; render(); }
    else A.exitApp();
  });
} catch (e) {}

render();
