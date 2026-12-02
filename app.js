import { CONFIG } from './config.js';

/* ---------- Helfer ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').trim().toLowerCase();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const NAMES = { M: 'Malte', L: 'Lucy' };
const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const SLOTS = { mittag: 'Mittag', abend: 'Abend' };
const BASICS = ['salz', 'pfeffer', 'öl', 'olivenöl', 'rapsöl', 'wasser', 'zucker', 'mehl'];
const isBasic = z => BASICS.includes(norm(z));
const av = w => `<span class="av sm ${w === 'M' ? 'm' : 'p'}">${w}</span>`;
let tt; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2200); };
const spin = el => { el.classList.remove('roll'); void el.offsetWidth; el.classList.add('roll'); };

/* Datum (lokal, nicht UTC) */
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); };
const kw = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7); };
const todayStr = () => ymd(new Date());

/* ---------- Daten ---------- */
const TABLES = ['items', 'dishes', 'plan', 'fridge'];
const db = Object.fromEntries(TABLES.map(t => [t, new Map()]));
const online = !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY);
let sb = null;
let me = localStorage.getItem('schlemmer.me');

const SEED = [
  ['Shakshuka', 'Eier, Tomaten, Zwiebeln, Paprika, Feta'],
  ['Gemüse-Curry', 'Reis, Zwiebeln, Paprika, Kokosmilch, Currypaste, Spinat'],
  ['Pasta Pesto', 'Nudeln, Pesto, Parmesan'],
  ['Chili sin Carne', 'Kidneybohnen, Mais, Tomaten, Zwiebeln, Paprika, Reis'],
  ['Linsen-Dal', 'Rote Linsen, Kokosmilch, Zwiebeln, Tomaten, Reis'],
  ['Ofenkartoffeln', 'Kartoffeln, Quark, Schnittlauch'],
  ['Wraps', 'Tortillas, Paprika, Mais, Kidneybohnen, Käse'],
  ['Risotto', 'Risottoreis, Zwiebeln, Parmesan, Weißwein, Pilze'],
  ['Pfannkuchen', 'Eier, Milch, Mehl'],
];

function saveLocal() {
  localStorage.setItem('schlemmer.data', JSON.stringify(Object.fromEntries(TABLES.map(t => [t, [...db[t].values()]]))));
}
function loadLocal() {
  const s = JSON.parse(localStorage.getItem('schlemmer.data') || 'null');
  if (!s) { SEED.forEach(([name, z]) => { const id = uid(); db.dishes.set(id, { id, name, ingredients: z.split(', ') }); }); saveLocal(); return; }
  TABLES.forEach(t => (s[t] || []).forEach(r => db[t].set(r.id, r)));
}
const fail = e => { console.error(e); toast('Speichern fehlgeschlagen. Internet?'); };

async function put(t, rows) {
  rows = [].concat(rows); if (!rows.length) return;
  rows.forEach(r => db[t].set(r.id, r)); render();
  if (!online) return saveLocal();
  const { error } = await sb.from(t).upsert(rows); if (error) fail(error);
}
async function del(t, ids) {
  ids = [].concat(ids); if (!ids.length) return;
  ids.forEach(id => db[t].delete(id)); render();
  if (!online) return saveLocal();
  const { error } = await sb.from(t).delete().in('id', ids); if (error) fail(error);
}

let fetching = false;
async function fetchAll() {
  if (!online || fetching) return; fetching = true;
  try {
    const since = ymd(addDays(new Date(), -120));
    const res = await Promise.all(TABLES.map(t => {
      let q = sb.from(t).select('*').limit(5000);
      if (t === 'plan') q = q.gte('day', since);
      return q;
    }));
    res.forEach(({ data, error }, i) => {
      if (error) throw error;
      const m = db[TABLES[i]]; const draft = TABLES[i] === 'dishes' && editId && m.get(editId);
      m.clear(); data.forEach(r => m.set(r.id, r)); if (draft && !m.has(editId)) m.set(editId, draft);
    });
    setSync(true); render();
  } catch (e) { console.error(e); setSync(false); }
  fetching = false;
}
function setSync(ok) { $('#sync').textContent = online ? (ok ? 'synchronisiert' : 'offline') : 'nur dieses Gerät'; }

function subscribe() {
  sb.channel('alles')
    .on('postgres_changes', { event: '*', schema: 'public' }, p => {
      const m = db[p.table]; if (!m) return;
      if (p.eventType === 'DELETE') m.delete(p.old.id);
      else {
        const isNew = p.eventType === 'INSERT' && !m.has(p.new.id);
        m.set(p.new.id, p.new);
        if (isNew && p.table === 'items' && p.new.who && p.new.who !== me) toast(`${NAMES[p.new.who] || ''}: ${p.new.text}`);
      }
      render();
    })
    .subscribe(s => { if (s === 'SUBSCRIBED') fetchAll(); if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') setSync(false); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchAll(); });
  addEventListener('online', fetchAll);
}

/* ---------- Gerichte-Logik ---------- */
const dishList = () => [...db.dishes.values()].filter(d => d.name).sort((a, b) => a.name.localeCompare(b.name, 'de'));
const findDish = name => dishList().find(d => norm(d.name) === norm(name));
const allIngredients = () => {
  const s = new Map();
  db.dishes.forEach(d => (d.ingredients || []).forEach(z => s.set(norm(z), z)));
  db.fridge.forEach(f => s.set(norm(f.name), f.name));
  db.items.forEach(i => s.set(norm(i.text), i.text));
  return [...s.values()].sort((a, b) => a.localeCompare(b, 'de'));
};
/* Wann zuletzt gegessen (aus dem Plan bis heute) */
function lastEaten() {
  const t = todayStr(), m = new Map();
  db.plan.forEach(p => { if (p.dish && p.day <= t) { const k = norm(p.dish); if (!m.has(k) || m.get(k) < p.day) m.set(k, p.day); } });
  return m;
}
const daysAgo = day => Math.round((new Date(todayStr()) - new Date(day)) / 864e5);
/* Zufall: lange nicht Gegessenes kommt öfter dran */
function randomDish(exclude = []) {
  const ex = exclude.map(norm), le = lastEaten();
  let pool = dishList().filter(d => !ex.includes(norm(d.name)));
  if (!pool.length) pool = dishList();
  if (!pool.length) return null;
  const w = pool.map(d => { const l = le.get(norm(d.name)); return l ? Math.min(daysAgo(l), 30) + 1 : 31; });
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i].name; }
  return pool[pool.length - 1].name;
}
async function ensureDish(name) {
  name = name.trim(); if (!name) return;
  if (findDish(name)) return;
  await put('dishes', { id: uid(), name, ingredients: [] });
  toast(`„${name}“ gespeichert`);
}

/* ---------- Einkaufsliste ---------- */
async function addItems(texts) {
  const add = [], reopen = [];
  for (let t of texts) {
    t = t.trim(); if (!t) continue;
    const ex = [...db.items.values()].find(i => norm(i.text) === norm(t));
    if (!ex) { if (!add.some(a => norm(a.text) === norm(t))) add.push({ id: uid(), text: t, done: false, who: me, created_at: new Date().toISOString() }); }
    else if (ex.done) reopen.push({ ...ex, done: false });
  }
  await put('items', [...add, ...reopen]);
  if (add.length && online && CONFIG.VAPID_PUBLIC_KEY) sb.functions.invoke('notify', { body: { ids: add.map(a => a.id) } }).catch(() => {});
  return add.length + reopen.length;
}
const openTexts = () => [...db.items.values()].filter(i => !i.done).map(i => norm(i.text));

/* ---------- Rendern ---------- */
let weekStart = monday(new Date());
function render() {
  renderWeek(); renderList(); renderDishes(); renderFridge();
  if ($('#sheet').classList.contains('on')) renderSheet();
  if ($('#dsheet').classList.contains('on')) renderDishSheet();
  $('#ings').innerHTML = allIngredients().map(z => `<option value="${esc(z)}">`).join('');
}

const planId = (day, slot, part) => `${day}|${slot}|${part}`;
function renderWeek() {
  const t = todayStr(), end = addDays(weekStart, 6);
  $('#kw').textContent = `KW ${kw(weekStart)}`;
  $('#range').textContent = `${weekStart.getDate()}.${weekStart.getMonth() + 1}. – ${end.getDate()}.${end.getMonth() + 1}.`;
  let h = `<div></div><div class="wh"><svg><use href="#i-sun"/></svg>Mittag</div><div class="wh"><svg><use href="#i-moon"/></svg>Abend</div>`;
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i), day = ymd(d), cls = (day === t ? ' today' : '') + (day < t ? ' past' : '');
    h += `<div class="day${cls}">${DAYS[i]}<small>${d.getDate()}.${d.getMonth() + 1}.</small></div>`;
    for (const slot of ['mittag', 'abend']) {
      const at = `data-day="${day}" data-slot="${slot}" data-i="${i}"`;
      if (slot === 'mittag' && i < 5) {
        h += `<div class="split${cls}">` + ['M', 'L'].map(p => {
          const r = db.plan.get(planId(day, slot, p));
          return `<button class="meal${cls}${r ? '' : ' none'}" ${at} data-part="${p}">${av(p)}<b>${r ? esc(r.dish) : '+'}</b></button>`;
        }).join('') + `</div>`;
      } else {
        const r = db.plan.get(planId(day, slot, ''));
        h += r ? `<button class="meal${cls}" ${at} data-part=""><b>${esc(r.dish)}</b>${r.who && r.who !== 'ML' ? `<span class="ppl">${av(r.who)}</span>` : ''}</button>`
               : `<button class="meal empty${cls}" ${at} data-part="" aria-label="${DAYS[i]} ${SLOTS[slot]} eintragen">+</button>`;
      }
    }
  }
  $('#week').innerHTML = h;
}

function renderList() {
  const items = [...db.items.values()].sort((a, b) => (a.done - b.done) || String(b.created_at).localeCompare(String(a.created_at)));
  $('#list').innerHTML = items.length ? items.map(it => `<div class="it${it.done ? ' done' : ''}" data-id="${it.id}"><button class="ck" aria-label="${esc(it.text)} abhaken"><svg viewBox="0 0 24 24"><use href="#i-ok"/></svg></button><span class="t">${esc(it.text)}</span>${it.who ? av(it.who) : ''}</div>`).join('')
    : `<div class="empty-note">Alles da. Nichts zu kaufen.</div>`;
  const n = items.filter(i => !i.done).length;
  $('#cnt').textContent = n; $('#cnt').hidden = !n;
  $('#clear').hidden = !items.some(i => i.done);
}

let dicePick = null;
function renderDishes() {
  const le = lastEaten(), ds = dishList();
  if (!dicePick || !findDish(dicePick)) dicePick = randomDish();
  $('#pick').textContent = dicePick || 'Noch keine Gerichte';
  $('#roll').hidden = ds.length < 2;
  $('#dishes').innerHTML = ds.map(d => {
    const l = le.get(norm(d.name)), n = (d.ingredients || []).length;
    const when = l ? (daysAgo(l) === 0 ? 'heute' : daysAgo(l) === 1 ? 'gestern' : `vor ${daysAgo(l)} Tagen`) : '';
    const info = [n ? `${n} Zutat${n > 1 ? 'en' : ''}` : 'keine Zutaten', when].filter(Boolean).join(' · ');
    return `<button class="dish" data-id="${d.id}"><b>${esc(d.name)}</b><span>${info}</span></button>`;
  }).join('') || `<div class="empty-note">Tippe auf „Neu“ oder trag im Wochenplan etwas ein.</div>`;
}

function renderFridge() {
  const have = [...db.fridge.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  $('#have').innerHTML = have.map(f => `<button class="chip" data-id="${f.id}" aria-label="${esc(f.name)} entfernen">${esc(f.name)} <i>×</i></button>`).join('');
  $('#fclear').hidden = !have.length;
  const hs = have.map(f => norm(f.name));
  if (!hs.length) { $('#sugs').innerHTML = `<div class="empty-note">Tippe ein, was im Kühlschrank ist.<br>Dann zeige ich, was ihr kochen könnt.</div>`; return; }
  const r = dishList().map(d => {
    const z = (d.ingredients || []).filter(x => !isBasic(x));
    const miss = z.filter(x => !hs.includes(norm(x)));
    return { d, p: z.length ? Math.round((z.length - miss.length) / z.length * 100) : 0, miss, hit: z.length - miss.length };
  }).filter(x => x.hit > 0).sort((a, b) => b.p - a.p || a.miss.length - b.miss.length).slice(0, 12);
  const open = openTexts();
  $('#sugs').innerHTML = r.map(x => {
    const need = x.miss.filter(m => !open.includes(norm(m)));
    return `<div class="sug"><h3>${esc(x.d.name)}</h3><span class="pct">${x.p}%</span><div class="meter"><i style="width:${x.p}%"></i></div><div class="miss">${x.miss.length
      ? `<span class="mute">Fehlt:</span>${x.miss.map(m => `<span class="chip">${esc(m)}</span>`).join('')}${need.length ? `<button class="btn g sm" data-miss="${esc(need.join('|'))}"><svg><use href="#i-cart"/></svg>Auf Liste</button>` : `<span class="mute" style="margin-left:auto">steht auf der Liste</span>`}`
      : `<span class="mute">Alles da, los geht's!</span>`}</div></div>`;
  }).join('') || `<div class="empty-note">Kein Gericht passt. Bei Gerichten Zutaten eintragen hilft.</div>`;
}

/* ---------- Mahlzeit-Blatt ---------- */
let cur = null, who = 'ML', rp = null;
function openSheet(day, slot, part, i) {
  cur = { day, slot, part, i };
  const r = db.plan.get(planId(day, slot, part));
  who = part || (r && r.who) || 'ML';
  $('#stt').textContent = `${DAYS[i]} · ${SLOTS[slot]}${part ? ' · ' + NAMES[part] : ''}`;
  rp = randomDish(r ? [r.dish] : []);
  $('#si').value = '';
  renderSheet();
  $('#sheet').classList.add('on');
  if (matchMedia('(min-width: 721px)').matches) setTimeout(() => $('#si').focus(), 50);
}
function renderSheet() {
  const r = db.plan.get(planId(cur.day, cur.slot, cur.part));
  $('.rbox').hidden = !rp;
  $('#rpick').textContent = rp || '';
  $('#swho').hidden = !!cur.part;
  $$('[data-w]').forEach(b => b.classList.toggle('on', b.dataset.w === who));
  $('#sclear').hidden = !r;
  const raw = $('#si').value.trim(), q = norm(raw);
  const hits = dishList().filter(d => !q || norm(d.name).includes(q)).slice(0, q ? 8 : 12);
  const isNew = q && !findDish(raw);
  $('#shits').innerHTML = (isNew ? `<button class="btn" data-pick="${esc(raw)}"><svg><use href="#i-plus"/></svg>${esc(raw)}</button>` : '')
    + hits.map(d => `<button class="btn g${r && norm(r.dish) === norm(d.name) ? ' on' : ''}" data-pick="${esc(d.name)}">${esc(d.name)}</button>`).join('');
}
const closeSheet = () => { $('#sheet').classList.remove('on'); $('#si').blur(); };
async function choose(name) {
  name = name.trim(); if (!name) return;
  const known = findDish(name); if (known) name = known.name;
  const { day, slot, part } = cur;
  closeSheet();
  await put('plan', { id: planId(day, slot, part), day, slot, part, dish: name, who: part || who });
  if (!known) await ensureDish(name);
}

/* ---------- Gericht-Blatt ---------- */
let editId = null;
function openDish(id) {
  editId = id; const d = db.dishes.get(id);
  $('#dname').value = d ? d.name : '';
  $('#di').value = '';
  renderDishSheet();
  $('#dsheet').classList.add('on');
  if (!d || !d.name) setTimeout(() => $('#dname').focus(), 50);
}
function renderDishSheet() {
  const d = db.dishes.get(editId);
  if (!d) { $('#dsheet').classList.remove('on'); return; }
  $('#dings').innerHTML = (d.ingredients || []).map((z, i) => `<button class="chip" data-i="${i}" aria-label="${esc(z)} entfernen">${esc(z)} <i>×</i></button>`).join('') || `<span class="mute">Optional. Hilft beim Kühlschrank und der Einkaufsliste.</span>`;
}
function saveDishName() {
  const d = db.dishes.get(editId); if (!d) return;
  const n = $('#dname').value.trim();
  if (n && n !== d.name) {
    const other = findDish(n);
    if (other && other.id !== d.id) { toast('Gibt es schon'); $('#dname').value = d.name; return; }
    put('dishes', { ...d, name: n });
  }
}
function closeDish() {
  const d = db.dishes.get(editId);
  if (d) { saveDishName(); if (!$('#dname').value.trim() && !d.name) del('dishes', d.id); }
  $('#dsheet').classList.remove('on'); editId = null;
}

/* ---------- Mitteilungen ---------- */
const pushOK = () => online && CONFIG.VAPID_PUBLIC_KEY && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64u = s => { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function savePushSub(sub) {
  const j = sub.toJSON();
  const { error } = await sb.from('push_subs').upsert({ endpoint: j.endpoint, person: me, sub: j });
  if (error) throw error;
}
async function refreshPush() {
  $('#pushbtn').hidden = true;
  if (!pushOK()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') await savePushSub(sub);
    else $('#pushbtn').hidden = Notification.permission === 'denied';
  } catch (e) { console.error(e); }
}
async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Mitteilungen nicht erlaubt'); return refreshPush(); }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(CONFIG.VAPID_PUBLIC_KEY) });
    await savePushSub(sub);
    toast(`Du bekommst Bescheid, wenn ${me === 'M' ? 'Lucy' : 'Malte'} etwas aufschreibt`);
  } catch (e) { console.error(e); toast('Klappt nicht. Auf dem iPhone erst zum Home-Bildschirm hinzufügen.'); }
  refreshPush();
}

/* ---------- Ansichten ---------- */
function show() {
  const v = (location.hash.slice(1) || 'woche');
  const ok = ['woche', 'einkauf', 'gerichte', 'kuehl'].includes(v) ? v : 'woche';
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + ok));
  $$('.nav').forEach(n => n.classList.toggle('on', n.dataset.v === ok));
  scrollTo(0, 0);
}
function setMe(p) {
  me = p; localStorage.setItem('schlemmer.me', p);
  $('#meav').className = `av ${p === 'M' ? 'm' : 'p'}`; $('#meav').textContent = p;
}

/* ---------- Ereignisse ---------- */
function wire() {
  addEventListener('hashchange', show);
  $('#mebtn').addEventListener('click', () => { $('#app').hidden = true; $('#whoami').hidden = false; });

  // Woche
  $('#prev').addEventListener('click', () => { weekStart = addDays(weekStart, -7); renderWeek(); });
  $('#next').addEventListener('click', () => { weekStart = addDays(weekStart, 7); renderWeek(); });
  $('#wkt').addEventListener('click', () => { weekStart = monday(new Date()); renderWeek(); });
  $('#week').addEventListener('click', e => {
    const x = e.target.closest('[data-slot]');
    if (x) openSheet(x.dataset.day, x.dataset.slot, x.dataset.part, +x.dataset.i);
  });
  $('#fill').addEventListener('click', async () => {
    if (!db.dishes.size) return toast('Erst ein paar Gerichte anlegen');
    const t = todayStr(), rows = [], used = [];
    for (let i = 0; i < 7; i++) {
      const day = ymd(addDays(weekStart, i)); if (day < t) continue;
      for (const slot of ['mittag', 'abend']) {
        const parts = slot === 'mittag' && i < 5 ? ['M', 'L'] : [''];
        for (const part of parts) {
          const ex = db.plan.get(planId(day, slot, part)); if (ex) { used.push(ex.dish); continue; }
          const dish = randomDish(used); used.push(dish);
          rows.push({ id: planId(day, slot, part), day, slot, part, dish, who: part || 'ML' });
        }
      }
    }
    if (!rows.length) return toast('Alles schon geplant');
    await put('plan', rows); toast(`${rows.length} Mahlzeiten gewürfelt`);
  });
  $('#tolist').addEventListener('click', async () => {
    const start = ymd(weekStart), end = ymd(addDays(weekStart, 6)), t = todayStr();
    const fr = [...db.fridge.values()].map(f => norm(f.name)), need = new Map(); let noIng = 0;
    db.plan.forEach(p => {
      if (p.day < start || p.day > end || p.day < t) return;
      const d = findDish(p.dish); if (!d || !(d.ingredients || []).length) { noIng++; return; }
      d.ingredients.forEach(z => { if (!isBasic(z) && !fr.includes(norm(z))) need.set(norm(z), z); });
    });
    const open = openTexts(), add = [...need.values()].filter(z => !open.includes(norm(z)));
    if (!add.length) return toast(need.size ? 'Steht schon alles auf der Liste' : noIng ? 'Bei den Gerichten sind keine Zutaten eingetragen' : 'Noch nichts geplant');
    const n = await addItems(add); toast(`${n} Zutat${n > 1 ? 'en' : ''} auf die Liste`);
  });

  // Mahlzeit-Blatt
  $('#si').addEventListener('input', renderSheet);
  $('#sform').addEventListener('submit', e => { e.preventDefault(); const v = $('#si').value.trim(); if (v) choose(v); });
  $('#shits').addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) choose(b.dataset.pick); });
  $('#reroll').addEventListener('click', () => { rp = randomDish([rp]); renderSheet(); spin($('#rdice')); });
  $('#rtake').addEventListener('click', () => rp && choose(rp));
  $('#swho').addEventListener('click', e => {
    const b = e.target.closest('[data-w]'); if (!b) return;
    who = b.dataset.w;
    const r = db.plan.get(planId(cur.day, cur.slot, cur.part));
    if (r) put('plan', { ...r, who }); else renderSheet();
  });
  $('#sclear').addEventListener('click', () => { del('plan', planId(cur.day, cur.slot, cur.part)); closeSheet(); });
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet' || e.target.closest('#sx')) closeSheet(); });

  // Einkauf
  $('#addf').addEventListener('submit', async e => {
    e.preventDefault(); const v = $('#addi').value.trim(); if (!v) return;
    $('#addi').value = '';
    if (!(await addItems([v]))) toast('Steht schon drauf');
  });
  $('#list').addEventListener('click', e => {
    const row = e.target.closest('.it'); if (!row) return;
    const it = db.items.get(row.dataset.id); if (it) put('items', { ...it, done: !it.done });
  });
  $('#clear').addEventListener('click', () => del('items', [...db.items.values()].filter(i => i.done).map(i => i.id)));
  $('#pushbtn').addEventListener('click', enablePush);

  // Gerichte
  $('#roll').addEventListener('click', () => { dicePick = randomDish([dicePick]); $('#pick').textContent = dicePick; spin($('#dd')); });
  $('#newdish').addEventListener('click', async () => { const id = uid(); db.dishes.set(id, { id, name: '', ingredients: [] }); openDish(id); });
  $('#dishes').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) openDish(b.dataset.id); });
  $('#dname').addEventListener('change', () => {
    const d = db.dishes.get(editId); if (!d) return;
    if (!d.name) { const n = $('#dname').value.trim(); if (!n) return; if (findDish(n)) { toast('Gibt es schon'); return; } put('dishes', { ...d, name: n }); }
    else saveDishName();
  });
  $('#dname').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#di').focus(); } });
  $('#dform').addEventListener('submit', e => {
    e.preventDefault(); const d = db.dishes.get(editId); if (!d) return;
    const vs = $('#di').value.split(',').map(s => s.trim()).filter(Boolean); $('#di').value = '';
    if (!d.name) { const n = $('#dname').value.trim(); if (!n) { toast('Erst einen Namen eingeben'); return; } d.name = n; }
    const ing = [...(d.ingredients || [])]; vs.forEach(v => { if (!ing.some(z => norm(z) === norm(v))) ing.push(v); });
    put('dishes', { ...d, ingredients: ing });
  });
  $('#dings').addEventListener('click', e => {
    const b = e.target.closest('[data-i]'); const d = db.dishes.get(editId); if (!b || !d) return;
    put('dishes', { ...d, ingredients: d.ingredients.filter((_, i) => i !== +b.dataset.i) });
  });
  $('#ddel').addEventListener('click', () => {
    const d = db.dishes.get(editId); if (!d) return;
    $('#dsheet').classList.remove('on'); editId = null;
    if (d.name) { del('dishes', d.id); toast(`„${d.name}“ gelöscht`); } else { db.dishes.delete(d.id); render(); }
  });
  $('#dx').addEventListener('click', closeDish);
  $('#dsheet').addEventListener('click', e => { if (e.target.id === 'dsheet') closeDish(); });

  // Kühlschrank
  $('#ff').addEventListener('submit', e => {
    e.preventDefault(); const vs = $('#fi').value.split(',').map(s => s.trim()).filter(Boolean); $('#fi').value = '';
    const have = [...db.fridge.values()].map(f => norm(f.name));
    put('fridge', vs.filter((v, i) => !have.includes(norm(v)) && vs.findIndex(x => norm(x) === norm(v)) === i).map(name => ({ id: uid(), name })));
  });
  $('#have').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) del('fridge', b.dataset.id); });
  $('#fclear').addEventListener('click', () => del('fridge', [...db.fridge.keys()]));
  $('#sugs').addEventListener('click', async e => {
    const b = e.target.closest('[data-miss]'); if (!b) return;
    const n = await addItems(b.dataset.miss.split('|')); toast(`${n} auf die Einkaufsliste`);
  });

  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); if (editId) closeDish(); } });

  // Login & Person
  $('#loginf').addEventListener('submit', async e => {
    e.preventDefault(); $('#lerr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: CONFIG.LOGIN_EMAIL, password: $('#lp').value });
    if (error) { $('#lerr').textContent = 'Falsches Passwort.'; return; }
    $('#login').hidden = true; start();
  });
  $$('[data-me]').forEach(b => b.addEventListener('click', () => {
    setMe(b.dataset.me); $('#whoami').hidden = true; $('#app').hidden = false; refreshPush();
  }));
}

/* ---------- Start ---------- */
let started = false;
async function start() {
  if (!me) { $('#whoami').hidden = false; }
  else { setMe(me); $('#app').hidden = false; }
  if (started) return; started = true;
  show(); setSync(true);
  if (online) { subscribe(); await fetchAll(); refreshPush(); }
  else { loadLocal(); render(); }
}

async function boot() {
  wire();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
  if (online) {
    sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data } = await sb.auth.getSession();
    if (!data.session) { $('#le').value = CONFIG.LOGIN_EMAIL; $('#login').hidden = false; return; }
  }
  start();
}
boot();
