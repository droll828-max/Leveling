// ===== Forever Leveling — страница просмотра (для клиента) =====
// Только чтение: state.json (публикует исполнитель вручную) и armory.json
// (обновляет GitHub Actions раз в 30 минут). Никаких кнопок управления.

const $ = (sel) => document.querySelector(sel);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function fmtRub(n) {
  return Math.round(n).toLocaleString('ru-RU');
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

const STATUS_LABEL = { running: 'Идёт прокачка', paused: 'Пауза', done: 'Завершено' };

let lastStateRaw = '';
let lastArmoryRaw = '';

// Живой тик у клиента: пока статус running, время и сумма растут от последней
// публикации (publishedAt + seconds). При публикации нового state.json цифры
// пересчитываются по свежим данным — в том числе в меньшую сторону.
let liveState = null;
let liveTargets = [];

function liveSeconds(c) {
  const base = c.seconds || 0;
  if (c.status !== 'running') return base;
  const t0 = liveState && liveState.publishedAt ? Date.parse(liveState.publishedAt) : NaN;
  if (Number.isNaN(t0)) return base;
  return base + Math.max(0, (Date.now() - t0) / 1000);
}

function liveSum(c, seconds) {
  if (c.status !== 'running' && typeof c.sumRub === 'number') return c.sumRub;
  return Math.round(seconds / 3600 * (c.rate || 0));
}

function paidOf(c) {
  return Math.max(0, Math.round(c.paidRub || c.prepayRub || 0));
}

function charNumbersHtml(c) {
  const seconds = liveSeconds(c);
  const sum = liveSum(c, seconds);
  const paid = paidOf(c);
  const left = Math.max(0, paid - sum);
  return '' +
    '<div class="number-box">' +
      '<span class="number-label">Отработано</span>' +
      '<div class="number-timer">' + fmtDuration(seconds) + '</div>' +
    '</div>' +
    '<div class="number-box">' +
      '<span class="number-label">Стоимость</span>' +
      '<div class="number-sum">' + fmtRub(sum) + ' ₽ <small>' + fmtRub(c.rate || 0) + ' ₽/час</small></div>' +
    '</div>' +
    (paid > 0 ?
      '<div class="number-box">' +
        '<span class="number-label">Оплачено всего</span>' +
        '<div class="number-sum">' + fmtRub(paid) + ' ₽</div>' +
      '</div>' +
      '<div class="number-box">' +
        '<span class="number-label">Остаток</span>' +
        '<div class="number-sum">' + fmtRub(left) + ' ₽ <small>' + (left > 0 ? '' : 'израсходована') + '</small></div>' +
      '</div>' : '');
}

function charMetaHtml(c) {
  const seconds = liveSeconds(c);
  const sum = liveSum(c, seconds);
  const paid = paidOf(c);
  const left = Math.max(0, paid - sum);
  return 'Отработано: ' + fmtDuration(seconds) + ' · Стоимость: ' + fmtRub(sum) + ' ₽' +
    (paid > 0 ? ' · Оплачено: ' + fmtRub(paid) + ' ₽ · Остаток: ' + (left > 0 ? fmtRub(left) + ' ₽' : 'израсходована') : '');
}

function getParamId() {
  const p = new URLSearchParams(window.location.search);
  return (p.get('id') || '').trim();
}

async function fetchJson(url) {
  const r = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// ---------- рендер ----------
function renderChar(c, armory, publishedAt) {
  const runningNote = c.status === 'running'
    ? '<p class="strip-note">Таймер идёт: цифры обновляются в реальном времени от последней публикации. После остановки и обновления данных исполнителем значения уточняются.</p>'
    : '';

  return '' +
    '<h2 class="section-label">Ход работы</h2>' +
    '<div class="publish-bar">' +
      '<div class="status-strip">' +
        '<h3 class="char-name">' + escapeHtml(c.name) + '</h3>' +
        '<span class="chip chip--' + escapeHtml(c.status) + '">' + escapeHtml(STATUS_LABEL[c.status] || c.status) + '</span>' +
        '<span class="strip-note">Состояние на ' + fmtDateTime(publishedAt) + '</span>' +
      '</div>' +
      '<div class="char-numbers">' + charNumbersHtml(c) + '</div>' +
      runningNote +
      (c.note ? '<p class="strip-note">' + escapeHtml(c.note) + '</p>' : '') +
    '</div>';
}

function renderArmory(a, armoryUrl) {
  if (!a || !a.ok) {
    return '<div class="armory-card"><p class="fact-line">Данные армори пока недоступны' +
      (a && a.error ? ' (' + escapeHtml(a.error) + ')' : '') + '. Обновляются автоматически раз в 30 минут.</p></div>';
  }

  const statsHtml = (a.stats || []).map((s) =>
    '<div class="stat-cell"><span class="number-label">' + escapeHtml(s.label) + '</span>' +
    '<div class="stat-value">' + escapeHtml(String(s.value)) + '</div></div>').join('');

  const profHtml = (a.professions || []).map((p) => {
    const pct = p.max > 0 ? Math.min(100, Math.round(p.current / p.max * 100)) : 0;
    return '<div class="prof-row">' +
      (p.icon ? '<img class="prof-icon" src="' + escapeHtml(p.icon) + '" alt="">' : '<span class="prof-icon"></span>') +
      '<span class="prof-name">' + escapeHtml(p.name) + '</span>' +
      '<span class="prof-bar"><span class="prof-fill" style="width:' + pct + '%"></span></span>' +
      '<span class="prof-nums">' + p.current + ' / ' + p.max + '</span>' +
    '</div>';
  }).join('');

  const gearHtml = (a.gear || []).map((g) =>
    '<div class="gear-row">' +
      '<span class="gear-slot">' + escapeHtml(g.slot || '') + '</span>' +
      '<span class="gear-name">' + escapeHtml(g.name || '') +
        (g.enchant ? '<span class="enchant">Чары: ' + escapeHtml(g.enchant) + '</span>' : '') +
      '</span>' +
    '</div>').join('');

  const specsHtml = (a.specs || []).map((s) =>
    '<strong>' + escapeHtml(s.name) + '</strong> — ' + s.points + ' очк.').join(' · ');

  return '<div class="armory-card">' +
    '<div class="armory-head">' +
      '<h2>Персонаж в армори</h2>' +
      '<span class="armory-updated">Обновлено: ' + fmtDateTime(a.checkedAt) + ' · раз в 30 мин</span>' +
    '</div>' +
    '<div class="profile-row">' +
      (a.avatar ? '<img class="avatar-frame" src="' + escapeHtml(a.avatar) + '" alt="Изображение персонажа">' : '') +
      '<div class="profile-facts">' +
        '<p class="fact-line"><strong>' + escapeHtml(a.fullName || '') + '</strong> — ' + a.level + ' уровень, ' + escapeHtml(a.race || '') + ' ' + escapeHtml((a.class || '').toLowerCase()) + '</p>' +
        '<p class="fact-line">' + escapeHtml(a.faction || '') + ' · ' + escapeHtml(a.ruleset || '') + (a.guild ? ' · гильдия &lt;' + escapeHtml(a.guild) + '&gt;' : '') + '</p>' +
        '<p class="fact-line">' + (specsHtml ? 'Таланты: ' + specsHtml : '') + '</p>' +
        (armoryUrl ? '<p class="fact-line"><a class="link-ghost" href="' + escapeHtml(armoryUrl) + '" target="_blank" rel="noopener noreferrer">Открыть страницу в армори</a></p>' : '') +
      '</div>' +
    '</div>' +
    '<div class="stats-grid">' + statsHtml + '</div>' +
    (profHtml ? '<p class="sub-head">Профессии</p><div class="prof-list">' + profHtml + '</div>' : '') +
    (gearHtml ? '<p class="sub-head">Экипировка</p><div class="gear-list">' + gearHtml + '</div>' : '') +
  '</div>';
}

function renderList(state) {
  const items = state.characters.map((c, i) =>
    '<article class="char-card">' +
      '<div class="char-top">' +
        '<h3 class="char-name">' + escapeHtml(c.name) + '</h3>' +
        '<span class="chip chip--' + escapeHtml(c.status) + '">' + escapeHtml(STATUS_LABEL[c.status] || c.status) + '</span>' +
      '</div>' +
      '<p class="char-meta" data-i="' + i + '">' + charMetaHtml(c) + '</p>' +
      '<div class="char-links"><a class="link-ghost" href="client.html?id=' + encodeURIComponent(c.id) + '">Открыть карточку</a></div>' +
    '</article>').join('');
  return '<h2 class="section-label">Персонажи</h2><div class="chars-grid">' + (items || '<div class="empty-state">Публикаций пока нет.</div>') + '</div>';
}

function render() {
  const app = $('#app');
  const armorySection = $('#armory-section');
  const armoryCard = $('#armory-card');

  Promise.all([
    fetchJson('state.json').catch((e) => ({ __error: String(e) })),
    fetchJson('armory.json').catch(() => null)
  ]).then(([state, armory]) => {
    if (state && state.__error) {
      liveState = null;
      liveTargets = [];
      app.innerHTML = '<div class="empty-state">Не удалось загрузить состояние (' + escapeHtml(state.__error) + '). ' +
        'Данные появятся после первой публикации исполнителем.</div>';
      armorySection.hidden = true;
      return;
    }
    const id = getParamId();
    const publishedAt = state.publishedAt;
    liveState = state;

    if (!id) {
      app.innerHTML = renderList(state);
      liveTargets = state.characters.map((c, i) => ({ c, kind: 'meta', el: app.querySelector('.char-meta[data-i="' + i + '"]') }));
      armorySection.hidden = true;
      return;
    }

    const c = state.characters.find((x) => x.id === id);
    if (!c) {
      liveTargets = [];
      app.innerHTML = '<div class="empty-state">Персонаж «' + escapeHtml(id) + '» не найден в опубликованных данных.</div>';
      armorySection.hidden = true;
      return;
    }

    app.innerHTML = renderChar(c, armory, publishedAt);
    liveTargets = [{ c, kind: 'card', el: app.querySelector('.char-numbers') }];
    const a = armory && armory.characters && armory.characters[id];
    armoryCard.innerHTML = renderArmory(a, c.armoryUrl);
    armorySection.hidden = false;
  });
}

// опрос собственных файлов раз в минуту — без внешних запросов
setInterval(render, 60000);

// живой тик цифр раз в 5 секунд — без запросов, только пересчёт от publishedAt
setInterval(() => {
  for (const t of liveTargets) {
    if (!t.el || !t.el.isConnected) continue;
    t.el.innerHTML = t.kind === 'card' ? charNumbersHtml(t.c) : charMetaHtml(t.c);
  }
}, 5000);

render();

/* ---- Искры в hero (canvas, без зависимостей): 46/16 частиц, пауза на скрытой
   вкладке, статичное поле при prefers-reduced-motion ---- */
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
    if (reduceMQ.matches) drawFrame(0);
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
