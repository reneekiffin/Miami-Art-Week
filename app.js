/* Miami Art Week 2026 guide
   Reads the event list live from the Google Sheet, so edits to the sheet
   show up on the site the next time the page loads. */

const CONFIG = {
  sheetId: '1-jsDKhBEISPl0HEYBs4Fc2fCG6cwjS1KALVcDbj1oLU',
  tabs: [
    { name: 'Art Shows, Parties & More', free: false },
    { name: 'Free Art Exhibits', free: true }
  ],
  defaultYear: 2026,
  defaultMapQuery: 'Miami Beach Convention Center, Miami Beach, FL',
  picksKey: 'maw2026-picks'
};

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOOD_ALIASES = { 'downtown miami': 'Downtown', 'miami design district': 'Design District' };

/* ---------- Pure helpers (also used by the tests) ---------- */

function ymd(y, m, d) { return y * 10000 + (m + 1) * 100 + d; }

/* Turns "Dec 2", "Nov 29–Dec 6", "Nov 16–Jan 20, 2027" or
   "Dec 1, 2026–Mar 14, 2027" into a list of [start, end] day numbers. */
function parseDates(text, defaultYear) {
  const year0 = defaultYear || CONFIG.defaultYear;
  const re = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?|(\d{4})|(\d{1,2})|([–—-]|\bto\b|\bthrough\b)/gi;
  const dates = [];
  let month = null, dashPending = false, m;
  while ((m = re.exec(String(text || '')))) {
    if (m[1]) {
      month = MONTHS[m[1].toLowerCase()];
    } else if (m[2]) {
      if (dates.length) { dates[dates.length - 1].y = Number(m[2]); dates[dates.length - 1].explicit = true; }
    } else if (m[3]) {
      const d = Number(m[3]);
      if (month === null || d < 1 || d > 31) continue;
      dates.push({ y: year0, m: month, d: d, explicit: false, joined: dashPending });
      dashPending = false;
    } else if (m[4]) {
      dashPending = dates.length > 0;
    }
  }
  const ranges = [];
  dates.forEach(function (dt) {
    if (dt.joined && ranges.length) {
      const r = ranges[ranges.length - 1];
      let y = dt.y;
      if (!dt.explicit) {
        y = r.startDate.y;
        if (dt.m < r.startDate.m) y += 1;
      }
      r.end = ymd(y, dt.m, dt.d);
    } else {
      ranges.push({ start: ymd(dt.y, dt.m, dt.d), end: ymd(dt.y, dt.m, dt.d), startDate: dt });
    }
  });
  return ranges.filter(function (r) { return r.end >= r.start; })
    .map(function (r) { return [r.start, r.end]; });
}

function cleanHood(value) {
  const v = String(value || '').trim();
  return HOOD_ALIASES[v.toLowerCase()] || v;
}

function isUrl(value) { return /^https?:\/\/\S+$/i.test(String(value || '').trim()); }

function keyFor(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function looksFree(info) {
  return /free admission|free entry|free and open|free public|free museum|free gallery|free immersive|^free\b/i.test(String(info || ''));
}

/* Reads one tab (a grid of text cells) into event records.
   Section titles sit alone in column A, followed by a header row. */
function parseTab(grid, tabIsFree) {
  const events = [];
  let pendingTitle = '', section = '', cols = null;
  grid.forEach(function (row) {
    const a = String(row[0] || '').trim();
    const b = String(row[1] || '').trim();
    if (/^venue/i.test(b)) {
      section = tabIsFree ? 'Art Exhibitions' : (pendingTitle || section || 'Events');
      cols = { name: 1, tickets: -1, date: -1, schedule: -1, hood: -1, address: -1, link: -1, info: -1 };
      row.forEach(function (cell, i) {
        const label = String(cell || '').trim().toLowerCase();
        if (i < 2 || !label) return;
        if (label === 'date') cols.date = i;
        else if (label === 'schedule') cols.schedule = i;
        else if (label === 'neighborhood') cols.hood = i;
        else if (label === 'address') cols.address = i;
        else if (label.indexOf('info') > -1 || label.indexOf('reserv') > -1) cols.info = i;
        else if (label.indexOf('link') > -1 || label.indexOf('ticket') > -1) {
          if (cols.tickets === -1) cols.tickets = i; else if (cols.link === -1) cols.link = i;
        }
      });
      return;
    }
    if (!b) {
      if (a && !/^\d+$/.test(a) && a.charAt(0) !== '*') pendingTitle = a;
      return;
    }
    if (!cols) return;
    const get = function (i) { return i > -1 ? String(row[i] || '').trim() : ''; };
    let name = b, starred = false;
    if (/^\*|\*$/.test(name)) { starred = true; name = name.replace(/^\*+\s*|\s*\*+$/g, ''); }
    const info = get(cols.info);
    const date = get(cols.date);
    events.push({
      key: keyFor(name),
      name: name,
      starred: starred,
      section: section,
      tickets: get(cols.tickets),
      link: get(cols.link),
      date: date,
      ranges: parseDates(date),
      schedule: get(cols.schedule),
      hood: cleanHood(get(cols.hood)),
      address: get(cols.address),
      info: info,
      free: !!tabIsFree || looksFree(info)
    });
  });
  return events;
}

/* Joins the tabs. The free tab repeats some events from the main tab,
   so repeats are merged and simply marked as free. */
function mergeTabs(lists) {
  const byKey = {};
  const out = [];
  lists.forEach(function (list) {
    list.forEach(function (ev) {
      const id = ev.key + '|' + ev.date.toLowerCase();
      if (byKey[id]) {
        if (ev.free) byKey[id].free = true;
        if (ev.starred) byKey[id].starred = true;
        return;
      }
      ev.id = id;
      byKey[id] = ev;
      out.push(ev);
    });
  });
  return out;
}

function hasPlace(ev) {
  return !!ev.address && !/\btbd\b|unconfirmed|to be announced/i.test(ev.address);
}

function mapQuery(ev) {
  return ev.address.split(';')[0].trim();
}

function matches(ev, f, picks) {
  if (f.section === '__free' && !ev.free) return false;
  if (f.section === '__picks' && !picks[ev.id]) return false;
  if (f.section === '__now' && !isNow(ev, f.now)) return false;
  if (f.section && f.section.indexOf('__') !== 0 && ev.section !== f.section) return false;
  if (f.hood && ev.hood !== f.hood) return false;
  if (f.day && !ev.ranges.some(function (r) { return r[0] <= f.day && f.day <= r[1]; })) return false;
  if (f.q) {
    const hay = (ev.name + ' ' + ev.hood + ' ' + ev.address + ' ' + ev.info + ' ' + ev.schedule).toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).every(function (w) { return hay.indexOf(w) > -1; })) return false;
  }
  return true;
}

/* ---------- "Happening now" ---------- */

const DOW = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const TIME = '(noon|midnight|\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?)';

function clockParts(token) {
  const t = String(token).toLowerCase().replace(/\./g, '').trim();
  if (t === 'noon') return { min: 720, mer: 'pm' };
  if (t === 'midnight') return { min: 0, mer: 'am', midnight: true };
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  const h = Number(m[1]), mm = Number(m[2] || 0);
  if (h > 12 || mm > 59) return null;
  return { h: h, mm: mm, mer: m[3] || '' };
}

function toMinutes(p, mer) {
  if (p.min !== undefined) return p.min;
  return ((p.h % 12) + (mer === 'pm' ? 12 : 0)) * 60 + p.mm;
}

/* Reads opening hours such as "6–9 PM", "Dec 1 4–7pm; Dec 2–5 11am–7pm",
   "Tue–Sun 11 AM–5 PM" or "10pm" into time windows. Returns [] when the
   hours are not stated clearly enough to trust. */
function parseHours(schedule) {
  const text = String(schedule || '');
  const windows = [];
  const re = new RegExp(TIME + '\\s*(?:[\\u2013\\u2014-]|\\bto\\b)\\s*' + TIME, 'gi');
  let m, prevEnd = 0;
  const qualify = function (w, from, to) {
    const q = text.slice(from, to);
    const dates = parseDates(q);
    if (dates.length) w.dates = dates;
    const dr = q.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*[–—-]\s*(sun|mon|tue|wed|thu|fri|sat)[a-z]*/i);
    if (dr) {
      const a = DOW[dr[1].toLowerCase()], b = DOW[dr[2].toLowerCase()];
      w.dows = [];
      for (let d = a; ; d = (d + 1) % 7) { w.dows.push(d); if (d === b) break; }
    }
    return w;
  };
  while ((m = re.exec(text))) {
    const a = clockParts(m[1]), b = clockParts(m[2]);
    if (!a || !b) continue;
    if (!a.mer && !b.mer) continue;               /* "Dec 4–5" is a date range, not hours */
    const endMer = b.mer || 'pm';
    let end = toMinutes(b, endMer);
    let start = toMinutes(a, a.mer || endMer);
    if (!a.mer && a.min === undefined && start >= end && endMer === 'pm') start = toMinutes(a, 'am');
    if (b.midnight || end <= start) end += 1440;  /* runs past midnight */
    windows.push(qualify({ start: start, end: end }, prevEnd, m.index));
    prevEnd = re.lastIndex;
  }
  if (!windows.length) {
    const one = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))/i);
    const p = one && clockParts(one[1]);
    if (p) {
      const start = toMinutes(p, p.mer);
      windows.push(qualify({ start: start, end: start + 240, guessed: true }, 0, one.index));
    }
  }
  return windows;
}

/* now = { ymd, dow, min, prevYmd, prevDow } in Miami time. */
function isNow(ev, now) {
  if (!now || !ev.ranges || !ev.ranges.length) return false;
  const inRange = function (day) { return ev.ranges.some(function (r) { return r[0] <= day && day <= r[1]; }); };
  const today = inRange(now.ymd), yesterday = inRange(now.prevYmd);
  if (!today && !yesterday) return false;
  if (!ev.hours) ev.hours = parseHours(ev.schedule);
  const applies = function (w, ymdDay, dow) {
    if (w.dates && !w.dates.some(function (r) { return r[0] <= ymdDay && ymdDay <= r[1]; })) return false;
    if (w.dows && w.dows.indexOf(dow) === -1) return false;
    return true;
  };
  return ev.hours.some(function (w) {
    if (today && applies(w, now.ymd, now.dow) && w.start <= now.min && now.min < w.end) return true;
    return w.end > 1440 && yesterday && applies(w, now.prevYmd, now.prevDow) && now.min < w.end - 1440;
  });
}

/* The current date and time in Miami, whatever the visitor's own time zone. */
function miamiNow(date) {
  const d = date || new Date();
  let parts = null;
  try {
    parts = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(d).forEach(function (p) { parts[p.type] = Number(p.value); });
  } catch (e) { parts = null; }
  if (!parts || !parts.year) parts = { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes() };
  const today = new Date(parts.year, parts.month - 1, parts.day);
  const prev = new Date(parts.year, parts.month - 1, parts.day - 1);
  return {
    ymd: ymd(parts.year, parts.month - 1, parts.day), dow: today.getDay(), min: (parts.hour % 24) * 60 + parts.minute,
    prevYmd: ymd(prev.getFullYear(), prev.getMonth(), prev.getDate()), prevDow: prev.getDay()
  };
}

/* The days of the week itself: taken from the short events (a week or less). */
function weekDays(events) {
  const counts = {};
  events.forEach(function (ev) {
    ev.ranges.forEach(function (r) {
      const s = toDate(r[0]), e = toDate(r[1]);
      if ((e - s) / 864e5 > 9) return;
      for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
        const k = ymd(d.getFullYear(), d.getMonth(), d.getDate());
        counts[k] = (counts[k] || 0) + 1;
      }
    });
  });
  return Object.keys(counts).map(Number).filter(function (k) { return counts[k] >= 3; })
    .sort(function (x, y) { return x - y; }).slice(0, 14);
}

function toDate(n) { return new Date(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100); }

function gridFromGviz(response) {
  const rows = (response && response.table && response.table.rows) || [];
  return rows.map(function (r) {
    return (r.c || []).map(function (cell) {
      if (!cell || cell.v === null || cell.v === undefined) return '';
      return String(cell.f !== undefined && cell.f !== null ? cell.f : cell.v);
    });
  });
}

/* Search phrases to try, best first, when looking up an address on the map. */
function geocodeCandidates(address) {
  const full = String(address || '').split(';')[0].replace(/\s+/g, ' ').trim();
  const parts = full.split(',').map(function (p) { return p.trim(); }).filter(Boolean);
  const out = [];
  const add = function (v) { if (v && out.indexOf(v) === -1) out.push(v); };
  const streetAt = parts.findIndex(function (p) { return /^\d+\s+\S/.test(p) && !/^\d{5}$/.test(p); });
  if (streetAt > -1) add(parts.slice(streetAt).join(', ').replace(/\s+(suite|ste|unit|#)\s*[\w-]+/i, ''));
  add(full);
  if (parts.length && streetAt !== 0) {
    const city = /miami beach/i.test(full) ? 'Miami Beach, FL' : 'Miami, FL';
    add(parts[0] + ', ' + city);
    if (parts[0].indexOf('/') > -1) add(parts[0].split('/')[0].trim() + ', ' + city);
  }
  return out;
}

/* Loads one tab through Google's script endpoint, which works from any site. */
function loadTab(tab, index) {
  return new Promise(function (resolve, reject) {
    const cb = '__mawSheet' + index;
    const script = document.createElement('script');
    const timer = setTimeout(function () { cleanup(); reject(new Error('timeout')); }, 20000);
    function cleanup() { clearTimeout(timer); delete window[cb]; script.remove(); }
    window[cb] = function (response) {
      cleanup();
      if (!response || response.status === 'error') reject(new Error('sheet error'));
      else resolve(parseTab(gridFromGviz(response), tab.free));
    };
    script.onerror = function () { cleanup(); reject(new Error('network')); };
    script.src = 'https://docs.google.com/spreadsheets/d/' + CONFIG.sheetId + '/gviz/tq?headers=0&sheet=' +
      encodeURIComponent(tab.name) + '&tqx=' + encodeURIComponent('out:json;responseHandler:' + cb) + '&_=' + Date.now();
    document.head.appendChild(script);
  });
}

function loadEvents() {
  return Promise.all(CONFIG.tabs.map(loadTab)).then(mergeTabs);
}

if (typeof module !== 'undefined') {
  module.exports = { parseDates, parseTab, mergeTabs, matches, weekDays, gridFromGviz, hasPlace, mapQuery, looksFree, cleanHood, geocodeCandidates, parseHours, isNow, miamiNow };
}

/* ---------- Page ---------- */

if (typeof document !== 'undefined' && document.getElementById('list')) (function () {
  const $ = function (id) { return document.getElementById(id); };
  const state = { events: [], filter: { section: '', hood: '', day: 0, q: '' }, picks: {}, selected: null, coords: {}, view: 'list' };
  const wide = window.matchMedia ? window.matchMedia('(min-width: 960px)') : { matches: false };
  let big = null, cluster = null, markers = {}, lastFit = '';

  try { state.picks = JSON.parse(localStorage.getItem(CONFIG.picksKey) || '{}') || {}; } catch (e) { state.picks = {}; }
  function savePicks() { try { localStorage.setItem(CONFIG.picksKey, JSON.stringify(state.picks)); } catch (e) { /* private mode */ } }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function linkify(text) {
    return esc(text).replace(/https?:\/\/[^\s<]+/g, function (u) {
      return '<a href="' + u + '" target="_blank" rel="noopener">More info</a>';
    });
  }

  function chip(label, active, onClick, count) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (active ? ' is-on' : '');
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
    b.innerHTML = esc(label) + (count !== undefined ? ' <span class="chip-n">' + count + '</span>' : '');
    b.addEventListener('click', onClick);
    return b;
  }

  function renderFilters() {
    const f = state.filter, ev = state.events;
    const secBox = $('sections');
    secBox.innerHTML = '';
    const sections = [];
    ev.forEach(function (e) { if (sections.indexOf(e.section) === -1) sections.push(e.section); });
    const setSection = function (v) { return function () { f.section = v; render(); }; };
    const live = ev.filter(function (e) { return isNow(e, f.now); }).length;
    secBox.appendChild(chip('All', !f.section, setSection(''), ev.length));
    const nowChip = chip('Happening now', f.section === '__now', function () {
      if (f.section === '__now') { f.section = ''; } else { f.section = '__now'; f.day = 0; }
      render();
    }, live);
    nowChip.className += ' chip-now';
    nowChip.insertAdjacentHTML('afterbegin', '<i class="live-dot" aria-hidden="true"></i>');
    secBox.appendChild(nowChip);
    sections.forEach(function (s) {
      secBox.appendChild(chip(s, f.section === s, setSection(s), ev.filter(function (e) { return e.section === s; }).length));
    });
    secBox.appendChild(chip('Free', f.section === '__free', setSection('__free'), ev.filter(function (e) { return e.free; }).length));
    secBox.appendChild(chip('♥ My picks', f.section === '__picks', setSection('__picks'),
      ev.filter(function (e) { return state.picks[e.id]; }).length));

    const dayBox = $('days');
    const keepDay = dayBox.scrollLeft;
    dayBox.innerHTML = '';
    const dayTile = function (top, big, bottom, active, onClick, label) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'day' + (active ? ' is-on' : '');
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.setAttribute('aria-label', label);
      b.innerHTML = '<span class="day-top">' + esc(top) + '</span><span class="day-num">' + esc(big) +
        '</span><span class="day-bot">' + esc(bottom) + '</span>';
      b.addEventListener('click', onClick);
      return b;
    };
    dayBox.appendChild(dayTile('Any', 'All', 'days', !f.day, function () { f.day = 0; render(); }, 'Any day'));
    weekDays(ev).forEach(function (d) {
      const dt = toDate(d);
      const label = DAY_NAMES[dt.getDay()] + ' ' + MONTH_NAMES[dt.getMonth()] + ' ' + dt.getDate();
      const isToday = d === f.now.ymd;
      const tile = dayTile(isToday ? 'Today' : DAY_NAMES[dt.getDay()], dt.getDate(), MONTH_NAMES[dt.getMonth()], f.day === d,
        function () { f.day = f.day === d ? 0 : d; if (f.day && f.section === '__now') f.section = ''; render(); },
        (isToday ? 'Today, ' : '') + label);
      if (isToday) tile.className += ' is-today';
      dayBox.appendChild(tile);
    });

    dayBox.scrollLeft = keepDay;

    const sel = $('hood');
    const counts = {};
    ev.forEach(function (e) { if (e.hood) counts[e.hood] = (counts[e.hood] || 0) + 1; });
    sel.innerHTML = '';
    const addOption = function (value, label) {
      const o = document.createElement('option');
      o.value = value; o.textContent = label;
      sel.appendChild(o);
    };
    addOption('', 'All neighborhoods');
    Object.keys(counts).sort(function (x, y) { return x.localeCompare(y); }).forEach(function (h) {
      addOption(h, h + ' (' + counts[h] + ')');
    });
    sel.value = f.hood;
    sel.parentNode.classList.toggle('is-on', !!f.hood);
    $('clear').hidden = !(f.section || f.hood || f.day || f.q);
  }

  function card(ev) {
    const el = document.createElement('article');
    el.className = 'card' + (state.selected === ev.id ? ' is-selected' : '');
    el.dataset.id = ev.id;
    const picked = !!state.picks[ev.id];
    const place = hasPlace(ev);
    let actions = '';
    if (isUrl(ev.tickets)) actions += '<a class="btn btn-solid" href="' + esc(ev.tickets) + '" target="_blank" rel="noopener">Tickets / RSVP</a>';
    if (isUrl(ev.link) && ev.link !== ev.tickets) actions += '<a class="btn" href="' + esc(ev.link) + '" target="_blank" rel="noopener">Details</a>';
    if (place) {
      actions += '<button type="button" class="btn" data-act="map">Show on map</button>';
      actions += '<a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(mapQuery(ev)) +
        '" target="_blank" rel="noopener">Directions</a>';
    }
    el.innerHTML =
      '<div class="card-top">' +
        '<div class="card-tags">' +
          '<span class="tag">' + esc(ev.section) + '</span>' +
          (isNow(ev, state.filter.now) ? '<span class="tag tag-now"><i class="live-dot" aria-hidden="true"></i>Now</span>' : '') +
          (ev.free ? '<span class="tag tag-free">Free</span>' : '') +
          (ev.starred ? '<span class="tag tag-star">\u2605 Favorite</span>' : '') +
        '</div>' +
        '<button type="button" class="pick' + (picked ? ' is-on' : '') + '" data-act="pick" aria-pressed="' + picked +
          '" aria-label="' + (picked ? 'Remove from my picks' : 'Add to my picks') + '">' + (picked ? '\u2665' : '\u2661') + '</button>' +
      '</div>' +
      '<h3>' + esc(ev.name) + '</h3>' +
      '<div class="meta">' +
        '<span class="pill pill-date">' + esc(ev.date || 'Date to be announced') + '</span>' +
        (ev.hood ? '<span class="pill pill-hood">' + esc(ev.hood) + '</span>' : '') +
      '</div>' +
      (ev.schedule ? '<p class="line"><span class="lbl">Hours</span>' + esc(ev.schedule) + '</p>' : '') +
      (ev.address ? '<p class="line"><span class="lbl">Where</span>' + esc(ev.address) + '</p>' : '') +
      (ev.info ? '<p class="info">' + linkify(ev.info) + '</p>' : '') +
      (actions ? '<div class="actions">' + actions + '</div>' : '');
    return el;
  }

  function visible() {
    return state.events.filter(function (e) { return matches(e, state.filter, state.picks); });
  }

  function render() {
    state.filter.now = miamiNow();
    const nd = toDate(state.filter.now.ymd);
    $('today').textContent = 'Today: ' + DAY_NAMES[nd.getDay()] + ', ' + MONTH_NAMES[nd.getMonth()] + ' ' + nd.getDate();
    renderFilters();
    const list = $('list'), shown = visible();
    list.innerHTML = '';
    const frag = document.createDocumentFragment();
    shown.forEach(function (ev) { frag.appendChild(card(ev)); });
    list.appendChild(frag);
    $('count').textContent = shown.length + (shown.length === 1 ? ' event' : ' events');
    $('empty').hidden = shown.length > 0;
    $('empty').textContent = state.filter.section === '__picks'
      ? 'No picks yet. Tap the heart on any event to save it here.'
      : state.filter.section === '__now'
        ? 'Nothing with listed hours is open right now. Check today\'s full list for events without set hours.'
        : 'Nothing matches those filters. Try clearing one.';

    const route = $('route');
    const stops = shown.filter(hasPlace).slice(0, 10).map(mapQuery);
    if (state.filter.section === '__picks' && stops.length > 1) {
      const dest = stops[stops.length - 1];
      route.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dest) +
        '&waypoints=' + encodeURIComponent(stops.slice(0, -1).join('|'));
      route.hidden = false;
    } else {
      route.hidden = true;
    }
    renderPins(shown);
  }

  /* ---------- Master map: every filtered event as a pin ---------- */

  function hasPins() { return !!big; }

  function initBigMap() {
    if (big || !window.L || !Object.keys(state.coords).length) return;
    document.body.classList.add('has-pins');
    $('bigmap-wrap').hidden = false;
    $('view-toggle').hidden = false;
    big = L.map('bigmap', { zoomControl: true, scrollWheelZoom: true }).setView([25.79, -80.19], 11);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19, subdomains: 'abcd',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>'
    }).addTo(big);
    cluster = L.markerClusterGroup({
      showCoverageOnHover: false, maxClusterRadius: 46, spiderfyOnMaxZoom: false,
      iconCreateFunction: function (c) {
        const n = c.getAllChildMarkers().reduce(function (sum, m) { return sum + (m.options.count || 1); }, 0);
        return L.divIcon({ html: '<span>' + n + '</span>', className: 'pin pin-cluster', iconSize: [42, 42] });
      }
    });
    big.addLayer(cluster);
  }

  function popupHtml(group) {
    const first = group[0];
    const q = mapQuery(first);
    let html = '<div class="pop">';
    group.slice(0, 8).forEach(function (ev) {
      html += '<div class="pop-ev"><p class="pop-name">' + esc(ev.name) + '</p>' +
        '<p class="pop-meta"><span class="pop-date">' + esc(ev.date || 'Date to be announced') + '</span>' +
        (ev.schedule ? ' <span>' + esc(ev.schedule) + '</span>' : '') + '</p>' +
        (isUrl(ev.tickets) ? '<a class="pop-link" href="' + esc(ev.tickets) + '" target="_blank" rel="noopener">Tickets / RSVP</a>' : '') +
        '</div>';
    });
    if (group.length > 8) html += '<p class="pop-more">Plus ' + (group.length - 8) + ' more here. Search the list to see them.</p>';
    html += '<p class="pop-addr">' + esc(q) + '</p>' +
      '<a class="btn btn-accent" href="https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(q) +
      '" target="_blank" rel="noopener">Directions in Google Maps</a></div>';
    return html;
  }

  function renderPins(shown) {
    if (!hasPins()) return;
    cluster.clearLayers();
    markers = {};
    const groups = {};
    let pinned = 0;
    shown.forEach(function (ev) {
      if (!hasPlace(ev)) return;
      const c = state.coords[mapQuery(ev)];
      if (!c) return;
      const k = c[0].toFixed(5) + ',' + c[1].toFixed(5);
      (groups[k] = groups[k] || { at: c, events: [] }).events.push(ev);
      pinned += 1;
    });
    Object.keys(groups).forEach(function (k) {
      const g = groups[k];
      const many = g.events.length > 1;
      const m = L.marker(g.at, {
        count: g.events.length, title: many ? g.events.length + ' events' : g.events[0].name,
        icon: L.divIcon({ html: many ? '<span>' + g.events.length + '</span>' : '', className: 'pin' + (many ? ' pin-multi' : ''), iconSize: many ? [30, 30] : [18, 18] })
      });
      m.bindPopup(popupHtml(g.events), { maxWidth: 280, minWidth: 220, closeButton: true });
      g.events.forEach(function (ev) { markers[ev.id] = m; });
      cluster.addLayer(m);
    });
    $('pin-note').textContent = pinned === shown.length
      ? pinned + (pinned === 1 ? ' event' : ' events') + ' on the map'
      : pinned + ' of ' + shown.length + ' on the map. The rest have no confirmed address yet.';
    fitPins(false);
  }

  function fitPins(force) {
    if (!hasPins() || !$('bigmap').offsetWidth) return;
    const f = state.filter;
    const sig = [f.section, f.hood, f.day, f.q, Object.keys(markers).length].join('|');
    if (!force && sig === lastFit) return;
    lastFit = sig;
    big.invalidateSize();
    const b = cluster.getBounds();
    if (b.isValid()) big.fitBounds(b.pad(0.12), { maxZoom: 15, animate: false });
  }

  function setView(view) {
    state.view = view;
    document.body.classList.toggle('view-map', view === 'map');
    $('view-list').setAttribute('aria-pressed', view === 'list' ? 'true' : 'false');
    $('view-map').setAttribute('aria-pressed', view === 'map' ? 'true' : 'false');
    if (view === 'map' && hasPins()) {
      big.invalidateSize();
      fitPins(true);
      const top = $('view-toggle').getBoundingClientRect().top + window.pageYOffset - 130;
      window.scrollTo({ top: top, behavior: 'smooth' });
    }
  }

  function showOnBigMap(ev) {
    const m = markers[ev.id];
    if (!m) return false;
    state.selected = ev.id;
    document.querySelectorAll('.card.is-selected').forEach(function (c) { c.classList.remove('is-selected'); });
    document.querySelectorAll('.card').forEach(function (c) { if (c.dataset.id === ev.id) c.classList.add('is-selected'); });
    cluster.zoomToShowLayer(m, function () { m.openPopup(); });
    return true;
  }

  function select(ev) {
    state.selected = ev.id;
    document.querySelectorAll('.card.is-selected').forEach(function (c) { c.classList.remove('is-selected'); });
    document.querySelectorAll('.card').forEach(function (c) { if (c.dataset.id === ev.id) c.classList.add('is-selected'); });
    const q = mapQuery(ev);
    $('map').src = 'https://www.google.com/maps?q=' + encodeURIComponent(q) + '&z=15&output=embed';
    $('map-title').textContent = ev.name;
    $('map-sub').textContent = [ev.date, ev.address].filter(Boolean).join(' · ');
    $('map-open').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
    $('map-dir').href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(q);
    $('map-links').hidden = false;
    $('map-panel').classList.add('is-open');
  }

  function wire() {
    $('list').addEventListener('click', function (e) {
      if (e.target.closest('a')) return;
      const cardEl = e.target.closest('.card');
      if (!cardEl) return;
      const ev = state.events.find(function (x) { return x.id === cardEl.dataset.id; });
      if (!ev) return;
      const act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'pick') {
        if (state.picks[ev.id]) delete state.picks[ev.id]; else state.picks[ev.id] = 1;
        savePicks();
        render();
        return;
      }
      if (hasPins() && wide.matches) { showOnBigMap(ev); return; }
      if (hasPlace(ev)) select(ev);
    });
    let t;
    $('q').addEventListener('input', function (e) {
      clearTimeout(t);
      const v = e.target.value.trim();
      t = setTimeout(function () { state.filter.q = v; render(); }, 120);
    });
    $('hood').addEventListener('change', function (e) { state.filter.hood = e.target.value; render(); });
    $('view-list').addEventListener('click', function () { setView('list'); });
    $('view-map').addEventListener('click', function () { setView('map'); });
    const topBtn = $('to-top');
    let ticking = false;
    const checkScroll = function () {
      ticking = false;
      topBtn.hidden = (window.pageYOffset || document.documentElement.scrollTop) < 600;
    };
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; (window.requestAnimationFrame || setTimeout)(checkScroll); }
    }, { passive: true });
    topBtn.addEventListener('click', function () {
      const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
    });
    $('map-close').addEventListener('click', function () { $('map-panel').classList.remove('is-open'); });
    $('clear').addEventListener('click', function () {
      state.filter = { section: '', hood: '', day: 0, q: '', now: miamiNow() };
      $('q').value = '';
      render();
    });
  }

  /* Pulls the latest sheet. Runs when the page opens, when the refresh button is
     tapped, when the page is reopened after a while, and hourly if left open. */
  let loadedAt = 0, busy = false;
  const STALE_MS = 30 * 60 * 1000;

  function loadSheet(first) {
    if (busy) return;
    busy = true;
    $('refresh').classList.add('is-busy');
    const coordsReady = fetch('coords.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    Promise.all([loadEvents(), coordsReady]).then(function (res) {
      if (!res[0].length) throw new Error('empty');
      state.events = res[0];
      if (Object.keys(res[1] || {}).length) state.coords = res[1];
      loadedAt = Date.now();
      $('loading').hidden = true;
      $('error').hidden = true;
      $('controls').hidden = false;
      initBigMap();
      if (first) {
        const todayYmd = miamiNow().ymd;
        if (weekDays(state.events).indexOf(todayYmd) > -1) state.filter.day = todayYmd;
      }
      render();
      if (first) {
        const on = document.querySelector('.day.is-on');
        const strip = $('days');
        if (on && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = Math.max(0, on.offsetLeft - 80);
      }
      const t = new Date(loadedAt);
      let hr = t.getHours() % 12; if (hr === 0) hr = 12;
      $('updated').textContent = 'Event list updated today at ' + hr + ':' + ('0' + t.getMinutes()).slice(-2) +
        (t.getHours() < 12 ? ' AM' : ' PM') + '. It refreshes from the source list every time this page opens.';
    }).catch(function () {
      $('loading').hidden = true;
      if (!state.events.length) $('error').hidden = false;
      else $('updated').textContent = 'Could not refresh just now. Showing the last list that loaded.';
    }).then(function () {
      busy = false;
      $('refresh').classList.remove('is-busy');
    });
  }

  function start() {
    wire();
    $('map').src = 'https://www.google.com/maps?q=' + encodeURIComponent(CONFIG.defaultMapQuery) + '&z=12&output=embed';
    $('refresh').addEventListener('click', function () { loadSheet(false); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && loadedAt && Date.now() - loadedAt > STALE_MS) loadSheet(false);
    });
    setInterval(function () { if (!document.hidden) loadSheet(false); }, 60 * 60 * 1000);
    setInterval(function () { if (!document.hidden && state.events.length) render(); }, 5 * 60 * 1000);
    loadSheet(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
