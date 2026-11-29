/* 4. JS: tidak ada framework. Tiga tugas: render diff, bangun sidebar dari DOM, pasang shortcut */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let split = false;

/* a) Parse unified diff (teks biasa) menjadi baris bernomor. Ini format yang sama dengan `git diff`. */
function parseDiff(text) {
  const rows = []; let o = 0, n = 0;
  const lines = text.split('\n'); if (lines[lines.length - 1] === '') lines.pop();
  for (const l of lines) {
    const m = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (m) { o = +m[1]; n = +m[2]; rows.push({ t: 'h', x: l }); continue; }
    const c = l[0], x = l.slice(1);
    if (c === '-') rows.push({ t: 'd', o: o++, x });
    else if (c === '+') rows.push({ t: 'a', n: n++, x });
    else rows.push({ t: 'c', o: o++, n: n++, x });
  }
  return rows;
}
const cell = (r, side) => r
  ? `<div class="c ${r.t === 'c' ? '' : r.t}"><i>${r[side] ?? ''}</i><code>${esc(r.x)}</code></div>`
  : '<div class="c e"><i></i><code></code></div>';

function draw(box) {
  const rows = box._rows;
  box.classList.toggle('split', split);
  box.style.removeProperty('--w');
  if (!split) {
    box.innerHTML = '<div class="dw">' + rows.map(r => r.t === 'h' ? `<div class="r h"><span>${esc(r.x)}</span></div>`
      : `<div class="r ${r.t === 'c' ? '' : r.t}"><i>${r.o ?? ''}</i><i>${r.n ?? ''}</i><b>${{ a: '+', d: '-', c: '' }[r.t]}</b><code>${esc(r.x)}</code></div>`).join('') + '</div>';
    return;
  }
  let L = '', R = '', i = 0;
  while (i < rows.length) {
    const r = rows[i];
    if (r.t === 'h') { L += `<div class="r h"><span>${esc(r.x)}</span></div>`; R += '<div class="r h"><span>&nbsp;</span></div>'; i++; }
    else if (r.t === 'c') { L += cell(r, 'o'); R += cell(r, 'n'); i++; }
    else {
      const ds = [], as = [];
      while (rows[i] && rows[i].t === 'd') ds.push(rows[i++]);
      while (rows[i] && rows[i].t === 'a') as.push(rows[i++]);
      for (let k = 0; k < Math.max(ds.length, as.length); k++) { L += cell(ds[k], 'o'); R += cell(as[k], 'n'); }
    }
  }
  box.innerHTML = '<div class="sp2"><div class="pane"><div class="dw">' + L + '</div></div><div class="pane"><div class="dw">' + R + '</div></div></div>';
  /* samakan lebar scroll kedua sisi, lalu sinkronkan scrollLeft dua arah */
  const [a, b] = box.querySelectorAll('.pane');
  box.style.setProperty('--w', Math.max(a.firstChild.scrollWidth, b.firstChild.scrollWidth) + 'px');
  [[a, b], [b, a]].forEach(([s, t]) => s.addEventListener('scroll', () => { if (t.scrollLeft !== s.scrollLeft) t.scrollLeft = s.scrollLeft; }));
}

const stats = {};
$$('.diffsrc').forEach((pre, idx) => {
  const rows = parseDiff(pre.textContent);
  const add = rows.filter(r => r.t === 'a').length, del = rows.filter(r => r.t === 'd').length;
  const box = document.createElement('div');
  box.className = 'diffbox'; box.id = 'diff' + idx; box._rows = rows;
  pre.replaceWith(box); draw(box);
  const card = box.closest('.tool');
  $('.stat', card).innerHTML = `<span class="ad">+${add}</span> <span class="dl">-${del}</span>`;
  const f = pre.dataset.file;
  (stats[f] ||= { add: 0, del: 0, id: box.id }); stats[f].add += add; stats[f].del += del;
});

/* b) Sidebar dibangun dari DOM transkrip, jadi export tetap satu sumber kebenaran */
const turns = $$('.turn');
const tickClass = { think: 't-think', tool: 't-tool', diff: 't-diff', term: 't-term' };
$('#outline').innerHTML = turns.map(t => {
  const ticks = $$('[data-ev]', t).map(e => `<i class="${tickClass[e.dataset.ev]}"></i>`).join('');
  const isUser = t.dataset.label === 'You';
  const block = t.querySelector('.say.markdown') || t.querySelector('.user .markdown');
  const first = block ? (block.querySelector(':scope > p') || block.querySelector(':scope > h1, :scope > h2, :scope > h3')) : null;
  const raw = (first ? first.textContent : (t.dataset.label || '')).replace(/\s+/g, ' ').trim();
  const title = raw.length > 72 ? raw.slice(0, 70).trimEnd() + '…' : (raw || t.dataset.label);
  const prefix = isUser ? 'Kamu · ' : '';
  return `<li><button data-go="${t.id}"><span class="lbl">${prefix}${esc(title)}</span><div class="ticks">${ticks}</div></button></li>`;
}).join('');
$('#files').innerHTML = Object.entries(stats).map(([f, s]) =>
  `<li><a href="#${s.id}"><span>${f}</span><span class="n"><span class="ad">+${s.add}</span> <span class="dl">-${s.del}</span></span></a></li>`).join('');

$('#outline').addEventListener('click', e => {
  const b = e.target.closest('[data-go]'); if (!b) return;
  document.getElementById(b.dataset.go).scrollIntoView(); $('#rail').classList.remove('open');
});
$('#files').addEventListener('click', () => $('#rail').classList.remove('open'));

/* scrollspy: tandai turn yang sedang dibaca */
const spy = new IntersectionObserver(es => es.forEach(en => {
  if (en.isIntersecting) $$('#outline button').forEach(b => b.setAttribute('aria-current', b.dataset.go === en.target.id));
}), { rootMargin: '-20% 0px -70% 0px' });
turns.forEach(t => spy.observe(t));

/* c) Kontrol */
$$('#filters input').forEach(cb => cb.addEventListener('change', () => document.body.classList.toggle('hide-' + cb.dataset.f, !cb.checked)));

function setMode(v) {
  split = v; $('#mode').setAttribute('aria-pressed', v); $('#mode').textContent = v ? 'Unified diff' : 'Split diff';
  $$('.diffbox').forEach(draw);
}
$('#mode').onclick = () => setMode(!split);

function toggleTheme() {
  const root = document.documentElement;
  const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.dataset.theme = cur === 'dark' ? 'light' : 'dark';
}
$('#theme').onclick = toggleTheme;
$('#menu').onclick = () => $('#rail').classList.toggle('open');

$('#q').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase(); let hit = 0;
  turns.forEach(t => { const m = !q || t.textContent.toLowerCase().includes(q); t.classList.toggle('dim', !m); if (q && m) hit++; });
  $('#count').textContent = q ? hit + ' turn cocok' : '';
});

document.addEventListener('click', e => {
  const b = e.target.closest('.copy'); if (!b) return;
  try { navigator.clipboard.writeText(b.dataset.cmd).then(() => { b.textContent = 'Disalin'; setTimeout(() => b.textContent = 'Salin', 1200); }); } catch (_) {}
});

document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.matches('input')) {
    if (e.key === 'Escape') {
      e.target.value = '';
      e.target.dispatchEvent(new Event('input', { bubbles: true }));
      e.target.blur();
    }
    return;
  }
  const cur = Math.max(0, turns.findIndex(t => t.getBoundingClientRect().bottom > 120));
  if (e.key === 'j') turns[Math.min(cur + 1, turns.length - 1)].scrollIntoView();
  else if (e.key === 'k') turns[Math.max(cur - 1, 0)].scrollIntoView();
  else if (e.key === 'r') { const ds = $$('details.think'); const open = ds.some(d => !d.open); ds.forEach(d => d.open = open); }
  else if (e.key === 'd') setMode(!split);
  else if (e.key === 't') toggleTheme();
  else if (e.key === '/') { e.preventDefault(); $('#q').focus({ preventScroll: true }); }
});
