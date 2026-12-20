// ===== Forever Leveling — панель управления =====
// Состояние хранится в localStorage браузера (второй монитор исполнителя).
// Клиентам состояние публикуется вручную: файл state.json заливается на GitHub.

const STATE_KEY = 'forever-leveling-v1';
const SETTINGS_KEY = 'forever-leveling-settings-v1';

const $ = (sel) => document.querySelector(sel);

// ---------- утилиты формата ----------
function fmtRub(n) {
  return Math.round(n).toLocaleString('ru-RU');
}

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h + ':' + m + ':' + ss;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return h + ' ч ' + m + ' мин';
  return m + ' мин';
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const TRANSLIT = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya',' ':'-','_':'-' };

function autoId(name) {
  return name.toLowerCase().split('').map((ch) => (ch in TRANSLIT ? TRANSLIT[ch] : (/^[a-z0-9-]$/.test(ch) ? ch : ''))).join('').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'char';
}

// ---------- состояние ----------
function defaultState() {
  return {
    characters: [
      {
        id: 'mr-droll',
        name: 'Mr Droll',
        armoryUrl: 'https://worldofwarcraft.blizzard.com/ru-ru/forever/eu/armory/character/mr-droll',
        rate: 325,
        note: '',
        status: 'paused',
        segments: [],
        publishedSeconds: 0,
        payments: [],
        createdAt: new Date().toISOString()
      }
    ],
    publishedAt: null
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return defaultState();
    const st = JSON.parse(raw);
    if (!st || !Array.isArray(st.characters)) return defaultState();
    for (const c of st.characters) {
      if (!Array.isArray(c.payments)) {
        const legacy = Math.max(0, Math.round(c.paidRub || c.prepayRub || 0));
        c.payments = legacy > 0 ? [{ ts: c.createdAt || new Date().toISOString(), rub: legacy, type: 'prepay' }] : [];
      }
    }
    return st;
  } catch (e) {
    return defaultState();
  }
}

function saveState() {
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (e) { return {}; }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---------- таймеры ----------
function activeSeconds(c) {
  const now = Date.now();
  return c.segments.reduce((acc, seg) => acc + ((seg.end || now) - seg.start), 0) / 1000;
}

function closeOpenSegment(c) {
  const open = c.segments.find((seg) => !seg.end);
  if (open) open.end = Date.now();
}

function charById(id) {
  return state.characters.find((c) => c.id === id);
}

function paidOf(c) {
  return Math.max(0, (c.payments || []).reduce((acc, p) => acc + (Number(p.rub) || 0), 0));
}

// ---------- действия ----------
function startChar(id) {
  const c = charById(id);
  if (!c || c.status === 'running' || c.status === 'done') return;
  c.segments.push({ start: Date.now(), end: null });
  c.status = 'running';
  saveState();
  render();
}

function pauseChar(id) {
  const c = charById(id);
  if (!c || c.status !== 'running') return;
  closeOpenSegment(c);
  c.status = 'paused';
  saveState();
  render();
}

function doneChar(id) {
  const c = charById(id);
  if (!c) return;
  closeOpenSegment(c);
  c.status = 'done';
  saveState();
  render();
}

function removeChar(id) {
  const c = charById(id);
  if (!c) return;
  if (!window.confirm('Удалить персонажа «' + c.name + '» и его таймер?')) return;
  state.characters = state.characters.filter((x) => x.id !== id);
  saveState();
  render();
}

function addPay(id) {
  const c = charById(id);
  if (!c) return;
  const input = document.querySelector('.char-card[data-id="' + CSS.escape(id) + '"] [data-pay-sum]');
  const v = parseFloat(input ? input.value : '');
  if (!Number.isFinite(v) || v <= 0) { alert('Введите сумму платежа.'); return; }
  if (!Array.isArray(c.payments)) c.payments = [];
  c.payments.push({ ts: new Date().toISOString(), rub: Math.round(v), type: c.payments.length ? 'extra' : 'prepay' });
  saveState();
  render();
}

function removePay(id, idx) {
  const c = charById(id);
  if (!c || !Array.isArray(c.payments) || !c.payments[idx]) return;
  if (!window.confirm('Удалить платёж ' + fmtRub(c.payments[idx].rub) + ' ₽ из истории?')) return;
  c.payments.splice(idx, 1);
  saveState();
  render();
}

function addChar() {
  const name = $('#new-name').value.trim();
  const id = ($('#new-id').value.trim() || autoId(name)).toLowerCase();
  const armoryUrl = $('#new-armory').value.trim();
  const rate = parseFloat($('#new-rate').value);
  const note = $('#new-note').value.trim();
  if (!name) { alert('Укажите имя персонажа.'); return; }
  if (charById(id)) { alert('Персонаж с ID «' + id + '» уже есть.'); return; }
  state.characters.push({
    id, name, armoryUrl,
    rate: Number.isFinite(rate) && rate > 0 ? rate : 325,
    note,
    status: 'paused',
    segments: [],
    publishedSeconds: 0,
    payments: [],
    createdAt: new Date().toISOString()
  });
  saveState();
  $('#new-name').value = '';
  $('#new-id').value = '';
  $('#new-armory').value = '';
  $('#new-note').value = '';
  render();
}

// ---------- публикация ----------
function buildStateJson() {
  return {
    publishedAt: new Date().toISOString(),
    characters: state.characters.map((c) => {
      const seconds = Math.floor(activeSeconds(c));
      return {
        id: c.id,
        name: c.name,
        armoryUrl: c.armoryUrl,
        rate: c.rate,
        note: c.note,
        status: c.status,
        seconds,
        sumRub: Math.round(seconds / 3600 * (c.rate || 0)),
        paidRub: paidOf(c),
        payments: (c.payments || []).map((p) => ({ ts: p.ts, rub: p.rub, type: p.type || 'extra' }))
      };
    })
  };
}

function publishDownload() {
  const data = buildStateJson();
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'state.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
  markPublished(data.publishedAt);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // fallback для http / старых браузеров
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
}

function flashCopied(btn, label) {
  const el = btn.querySelector('.label') || btn;
  const old = el.textContent;
  el.textContent = label;
  btn.classList.add('copied');
  setTimeout(() => {
    el.textContent = old;
    btn.classList.remove('copied');
  }, 2000);
}

function markPublished(iso) {
  state.publishedAt = iso;
  saveState();
  renderPublishStatus();
}

function renderPublishStatus() {
  const el = $('#publish-status');
  if (!state.publishedAt) {
    el.textContent = 'Данные ещё не публиковались.';
    return;
  }
  el.innerHTML = 'Последняя публикация: <strong>' + fmtDateTime(state.publishedAt) + '</strong>. ' +
    'После изменения таймеров скачайте state.json и замените файл в репозитории.';
}

function openGitHub() {
  const repo = ($('#repo-url').value || '').trim().replace(/\/+$/, '');
  if (!repo) { alert('Заполните ссылку на репозиторий GitHub в настройках ниже.'); return; }
  window.open(repo + '/edit/main/state.json', '_blank', 'noopener');
}

// ---------- ссылка клиенту ----------
function clientLink(id) {
  const base = ($('#site-url').value || '').trim().replace(/\/+$/, '');
  return (base ? base + '/' : '') + 'client.html?id=' + encodeURIComponent(id);
}

// ---------- рендер ----------
let armoryCache = null; // best-effort: armory.json рядом с сайтом

const STATUS_LABEL = { running: 'Идёт прокачка', paused: 'Пауза', done: 'Завершено' };

function armoryHint(id) {
  const a = armoryCache && armoryCache.characters && armoryCache.characters[id];
  if (!a || !a.ok) return '';
  return 'Армори: ' + a.level + ' уровень · ' + a.class + ' · обновлено ' + fmtDateTime(a.fetchedAt || armoryCache.fetchedAt);
}

function render() {
  const wrap = $('#chars');
  wrap.innerHTML = '';
  if (!state.characters.length) {
    wrap.innerHTML = '<div class="empty-state">Персонажей пока нет — добавьте первого ниже.</div>';
    return;
  }
  for (const c of state.characters) {
    const seconds = activeSeconds(c);
    const sum = seconds / 3600 * (c.rate || 0);
    const paid = paidOf(c);
    const card = document.createElement('article');
    card.className = 'char-card' + (c.status === 'running' ? ' char-card--running' : '');
    card.dataset.id = c.id;

    const hint = armoryHint(c.id);
    card.innerHTML =
      '<div class="char-top">' +
        '<div>' +
          '<h3 class="char-name">' + escapeHtml(c.name) + '</h3>' +
          '<p class="char-meta">' + (c.note ? escapeHtml(c.note) + ' · ' : '') + 'ID: ' + escapeHtml(c.id) + (hint ? ' · ' + escapeHtml(hint) : '') + '</p>' +
        '</div>' +
        '<span class="chip chip--' + c.status + '">' + (STATUS_LABEL[c.status] || c.status) + '</span>' +
      '</div>' +
      '<div class="char-numbers">' +
        '<div class="number-box">' +
          '<span class="number-label">Отработано</span>' +
          '<div class="number-timer" data-timer>' + fmtClock(seconds) + '</div>' +
        '</div>' +
        '<div class="number-box">' +
          '<span class="number-label">Стоимость</span>' +
          '<div class="number-sum"><span data-sum>' + fmtRub(sum) + '</span> ₽ <small data-dur>' + fmtDuration(seconds) + '</small></div>' +
        '</div>' +
        '<div class="number-box">' +
          '<span class="number-label">Оплачено всего</span>' +
          '<div class="number-sum"><span data-paid>' + fmtRub(paid) + '</span> ₽</div>' +
        '</div>' +
        '<div class="number-box">' +
          '<span class="number-label">Остаток</span>' +
          '<div class="number-sum"><span data-left>' + fmtRub(Math.max(0, paid - sum)) + '</span> ₽ <small data-left-note>' + (paid > 0 ? (paid - sum > 0 ? '' : 'израсходована') : 'платежей нет') + '</small></div>' +
        '</div>' +
      '</div>' +
      '<div class="rate-row">' +
        '<span class="number-label" style="margin:0">Ставка</span>' +
        '<input class="rate-input" type="number" min="0" step="1" value="' + c.rate + '" data-rate>' +
        '<span class="rate-suffix">₽/час · по договорённости</span>' +
      '</div>' +
      '<div class="rate-row">' +
        '<span class="number-label" style="margin:0">Платёж</span>' +
        '<input class="rate-input" type="number" min="1" step="1" placeholder="сумма" data-pay-sum>' +
        '<button type="button" class="btn btn--sm" data-act="pay"><span class="transition" aria-hidden="true"></span><span class="label">+ Доплата</span></button>' +
        '<span class="rate-suffix">₽ — предоплата и доплаты складываются в «Оплачено всего»</span>' +
      '</div>' +
      ((c.payments || []).length ?
        '<div class="pay-log">' + c.payments.map((p, i) =>
          '<div class="pay-row">' +
            '<span>' + (p.type === 'prepay' ? 'Предоплата' : 'Доплата') + ' · ' + fmtDateTime(p.ts) + ' · ' + fmtRub(p.rub) + ' ₽</span>' +
            '<button type="button" class="pay-x link-ghost" data-act="unpay" data-i="' + i + '">×</button>' +
          '</div>').join('') + '</div>' : '') +
      '<div class="char-actions">' +
        (c.status === 'done' ? '' :
          c.status === 'running'
            ? '<button type="button" class="btn btn--primary" data-act="pause"><span class="transition" aria-hidden="true"></span><span class="label">Пауза</span></button>'
            : '<button type="button" class="btn btn--go" data-act="start"><span class="transition" aria-hidden="true"></span><span class="label">Старт</span></button>') +
        (c.status === 'done' ? '' : '<button type="button" class="btn" data-act="done"><span class="transition" aria-hidden="true"></span><span class="label">Завершить</span></button>') +
        '<button type="button" class="btn btn--danger" data-act="remove"><span class="transition" aria-hidden="true"></span><span class="label">Удалить</span></button>' +
      '</div>' +
      '<div class="char-links">' +
        '<button type="button" class="link-ghost" data-act="copy-link">Скопировать ссылку клиенту</button>' +
        (c.armoryUrl ? '<a class="link-ghost" href="' + escapeAttr(c.armoryUrl) + '" target="_blank" rel="noopener noreferrer">Армори персонажа</a>' : '') +
      '</div>';

    card.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'start') startChar(c.id);
      else if (act === 'pause') pauseChar(c.id);
      else if (act === 'done') doneChar(c.id);
      else if (act === 'remove') removeChar(c.id);
      else if (act === 'pay') addPay(c.id);
      else if (act === 'unpay') removePay(c.id, parseInt(btn.dataset.i, 10));
      else if (act === 'copy-link') {
        copyText(clientLink(c.id)).then((ok) => {
          if (ok) flashCopied(btn, 'Ссылка скопирована');
        });
      }
    });

    card.querySelector('[data-rate]').addEventListener('change', (e) => {
      const v = parseFloat(e.target.value);
      c.rate = Number.isFinite(v) && v > 0 ? v : 0;
      saveState();
      render();
    });


    wrap.appendChild(card);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/`/g, '&#96;');
}

// живой тик только для запущенных таймеров
setInterval(() => {
  let dirty = false;
  for (const c of state.characters) {
    if (c.status !== 'running') continue;
    const card = document.querySelector('.char-card[data-id="' + CSS.escape(c.id) + '"]');
    if (!card) continue;
    const seconds = activeSeconds(c);
    const sum = seconds / 3600 * (c.rate || 0);
    const paid = paidOf(c);
    const left = Math.max(0, paid - sum);
    card.querySelector('[data-timer]').textContent = fmtClock(seconds);
    card.querySelector('[data-sum]').textContent = fmtRub(sum);
    card.querySelector('[data-dur]').textContent = fmtDuration(seconds);
    card.querySelector('[data-left]').textContent = fmtRub(left);
    card.querySelector('[data-left-note]').textContent = paid > 0 ? (left > 0 ? '' : 'израсходована') : 'платежей нет';
    dirty = true;
  }
  return dirty;
}, 1000);

// ---------- инициализация ----------
let state = loadState();
let settings = loadSettings();

$('#repo-url').value = settings.repoUrl || '';
$('#site-url').value = settings.siteUrl || '';

$('#repo-url').addEventListener('input', (e) => { settings.repoUrl = e.target.value; saveSettings(); });
$('#site-url').addEventListener('input', (e) => { settings.siteUrl = e.target.value; saveSettings(); });

$('#publish-download').addEventListener('click', publishDownload);
$('#publish-copy').addEventListener('click', async (e) => {
  const btn = e.currentTarget; // после await e.currentTarget уже null — берём сразу
  const text = JSON.stringify(buildStateJson(), null, 2) + '\n';
  const ok = await copyText(text);
  if (ok) {
    flashCopied(btn, 'Скопировано');
    markPublished(new Date().toISOString());
  }
});
$('#publish-github').addEventListener('click', openGitHub);
$('#add-btn').addEventListener('click', addChar);
$('#new-name').addEventListener('input', () => {
  if (!$('#new-id').dataset.touched) $('#new-id').value = autoId($('#new-name').value);
});
$('#new-id').addEventListener('input', (e) => { e.target.dataset.touched = '1'; });

renderPublishStatus();
render();

// best-effort: подтянуть сводку армори, если файл доступен (не на file://)
fetch('armory.json', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .then((j) => { if (j && j.characters) { armoryCache = j; render(); } })
  .catch(() => {});

/* ---- Искры в hero: золотые частицы поднимаются вверх (canvas, без зависимостей) ----
   46 частиц на десктопе / 16 на мобильном; пауза на скрытой вкладке;
   при prefers-reduced-motion — статичное поле. */
(() => {
  const canvas = document.querySelector('.hero-embers');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mobileMQ = window.matchMedia('(max-width: 768px)');
  const GOLD = (getComputedStyle(document.documentElement).getPropertyValue('--gold') || '#f0b429').trim();
  let w = 0, h = 0, parts = [], raf = null, last = 0;

  function spawn(anyY) {
    return {
      x: Math.random() * w,
      y: anyY ? Math.random() * h : h + 8 + Math.random() * 40,
      r: 0.6 + Math.random() * 1.8,
      v: 0.12 + Math.random() * 0.45,
      sway: Math.random() * Math.PI * 2,
      swayAmp: 4 + Math.random() * 14,
      a: 0.12 + Math.random() * 0.45,
      tw: Math.random() * Math.PI * 2
    };
  }

  function seed() {
    const n = mobileMQ.matches ? 16 : 46;
    parts = Array.from({ length: n }, () => spawn(true));
  }

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed();
    if (reduceMQ.matches) drawFrame(0); // reduced-motion: статичное поле, без движения
  }

  function drawFrame(dt) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = GOLD;
    for (const p of parts) {
      if (dt) {
        p.y -= p.v * dt;
        p.sway += 0.012 * dt;
        p.tw += 0.045 * dt;
        if (p.y < -8) Object.assign(p, spawn(false));
      }
      const x = p.x + Math.sin(p.sway) * p.swayAmp;
      const flick = 0.65 + Math.sin(p.tw) * 0.35;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.a * flick));
      ctx.beginPath();
      ctx.arc(x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tick(t) {
    const dt = Math.min((t - last) / 16.7, 3) || 1;
    last = t;
    drawFrame(dt);
    raf = requestAnimationFrame(tick);
  }

  function start() {
    stop();
    if (reduceMQ.matches) { drawFrame(0); return; }
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }

  function stop() {
    if (raf) { cancelAnimationFrame(raf); raf = null; }
  }

  let resizeScheduled = false;
  window.addEventListener('resize', () => {
    if (resizeScheduled) return;
    resizeScheduled = true;
    requestAnimationFrame(() => { resizeScheduled = false; resize(); });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop(); else start();
  });
  if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', start);

  resize();
  start();
})();
