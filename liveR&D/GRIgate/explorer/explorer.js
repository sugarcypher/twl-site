/* GRIgate Log & Results Explorer. Vanilla JS, no libraries, no network beyond same-origin data files.
   A file the visitor loads is read with FileReader and never leaves the page. */
(function () {
  'use strict';
  var G = window.GRI;
  var $ = function (id) { return document.getElementById(id); };
  var state = { src: 'ledger', all: [], view: 'table', sort: 'time', dir: 'asc', trace: '', open: '', kinds: null, nocolor: false };
  var catalog = null, fileRecords = null, fileName = '', ledgerHead = null;
  var lastFocus = null;

  var KINDS = [
    { id: 'origin', name: 'origin (prompted / self-initiated / amplified / declined / corrected)', color: '#ffd23f', dash: '' },
    { id: 'greed_link', name: 'greed link (logged)', color: '#ff9c8c', dash: '' },
    { id: 'shared_id', name: 'shared identifier', color: '#d6a45c', dash: '6 3' },
    { id: 'word', name: 'same word digest across calls', color: '#b3a1ec', dash: '2 3' },
    { id: 'precursor', name: 'precursor → take', color: '#4FC3F7', dash: '1 4' },
    { id: 'rewrite', name: 'rewrite / correction chain', color: '#ffffff', dash: '10 3 2 3' },
    { id: 'session', name: 'same session (in order)', color: '#56606e', dash: '' },
    { id: 'host', name: 'same host (in order)', color: '#7fcf8a', dash: '4 4' }
  ];
  var DEFAULT_KINDS = ['origin', 'greed_link', 'shared_id', 'word', 'precursor', 'rewrite'];
  // each origin value has its own color and dash, so it reads without color too
  var ORIGIN_STYLE = {
    prompted: { color: '#6cd2ee', dash: '' },
    self_initiated: { color: '#ffd23f', dash: '7 3' },
    amplified: { color: '#ff7b54', dash: '', width: 3.5 },
    declined: { color: '#7fcf8a', dash: '2 3' },
    corrected: { color: '#e9ecef', dash: '9 3 2 3' }
  };
  function oStyle(k) { return ORIGIN_STYLE[k] || { color: '#b4bcc6', dash: '3 3' }; }
  function sideTxt(v) { return v.side ? G.SIDE_NAME[v.side] : 'not recorded'; }
  function originTxt(k) { return String(k).replace(/_/g, '-'); }

  /* ---------- tiny DOM helpers ---------- */
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] != null) e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag, attrs) { var e = document.createElementNS('http://www.w3.org/2000/svg', tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function uniq(a) { var s = {}, o = []; a.forEach(function (x) { if (x != null && x !== '' && !s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function countBy(list, fn) { var m = {}; list.forEach(function (x) { arr(fn(x)).forEach(function (k) { if (k == null || k === '') return; m[k] = (m[k] || 0) + 1; }); }); return m; }
  function arr(x) { return Array.isArray(x) ? x : (x == null ? [] : [x]); }
  function scoreKey(v) { return v.virulent ? 'virulent' : (v.score === null ? 'unassessed' : String(v.score)); }
  function nm(id) { return G.nameOf(catalog, id); }

  /* ---------- hash state ---------- */
  var FILTERS = ['q', 'score', 'side', 'origin', 'consent', 'type', 'flavor', 'intent', 'coercion', 'session', 'host', 'tool', 'model', 'prec', 'edited', 'unc', 'prov', 'role', 'need', 'chain', 'from', 'to'];
  var F = {};
  function readHash() {
    var p = new URLSearchParams(location.hash.replace(/^#/, ''));
    FILTERS.forEach(function (k) { F[k] = p.get(k) || ''; });
    state.src = p.get('src') || state.src;
    state.view = p.get('view') || 'table';
    state.sort = p.get('sort') || 'time';
    state.dir = p.get('dir') || 'asc';
    state.trace = p.get('trace') || '';
    state.open = p.get('open') || '';
    state.kinds = p.get('links') != null ? p.get('links').split(',').filter(Boolean) : DEFAULT_KINDS.slice();
    state.nocolor = p.get('nc') === '1' || (state.nocolorPref && !p.has('nc'));
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.src !== 'ledger') p.set('src', state.src);
    if (state.view !== 'table') p.set('view', state.view);
    FILTERS.forEach(function (k) { if (F[k]) p.set(k, F[k]); });
    if (state.sort !== 'time' || state.dir !== 'asc') { p.set('sort', state.sort); p.set('dir', state.dir); }
    if (state.trace) p.set('trace', state.trace);
    if (state.open) p.set('open', state.open);
    if (state.kinds.join(',') !== DEFAULT_KINDS.join(',')) p.set('links', state.kinds.join(','));
    if (state.nocolor) p.set('nc', '1');
    var h = p.toString();
    history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
  }

  /* ---------- loading ---------- */
  function parseText(text) {
    var t = text.trim(), bad = 0, out = [];
    if (!t) return { records: [], bad: 0 };
    if (t[0] === '[' || (t[0] === '{' && t.indexOf('\n{') < 0)) {
      try {
        var j = JSON.parse(t);
        if (Array.isArray(j)) out = j;
        else if (j && typeof j === 'object') out = j.entries || j.records || j.findings || j.calls || j.log || [j];
        return { records: out.filter(function (x) { return x && typeof x === 'object'; }), bad: 0 };
      } catch (e) { /* fall through to JSONL */ }
    }
    t.split(/\r?\n/).forEach(function (l) { if (!l.trim()) return; try { var o = JSON.parse(l); if (o && typeof o === 'object') out.push(o); else bad++; } catch (e) { bad++; } });
    return { records: out, bad: bad };
  }
  function fetchText(u) { return fetch(u, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.text(); }); }

  function load() {
    var st = $('load-status');
    $('demo-banner').hidden = state.src !== 'demo';
    $('ledger-note').hidden = state.src !== 'ledger';
    var p;
    if (state.src === 'file') {
      if (!fileRecords) { state.src = 'ledger'; return load(); }
      p = Promise.resolve({ records: fileRecords.records, bad: fileRecords.bad, label: 'your file ' + fileName });
    } else if (state.src === 'demo') {
      p = fetchText('demo-illustrative.jsonl').then(function (t) { var r = parseText(t); r.label = 'demo data (illustrative, not real findings)'; return r; });
    } else {
      p = Promise.all([fetchText('../data/experiments.jsonl'), fetchText('../data/HEAD').catch(function () { return ''; })]).then(function (res) {
        var r = parseText(res[0]); r.label = 'experiment ledger'; ledgerHead = (res[1] || '').trim(); return r;
      });
    }
    st.textContent = 'Loading…';
    return p.then(function (r) {
      state.all = r.records.map(function (rec, i) { return G.normalize(rec, i, state.src); });
      st.textContent = 'Loaded ' + state.all.length + ' record' + (state.all.length === 1 ? '' : 's') + ' from ' + r.label + (r.bad ? ' · ' + r.bad + ' line(s) could not be read and were skipped' : '') + '. Checking the hash chain…';
      buildEdges(); buildFilterOptions(); render();
      return G.chainCheck(state.all).then(function (c) {
        var headNote = '';
        if (state.src === 'ledger' && ledgerHead && state.all.length) {
          var hp = ledgerHead.split(/\s+/), last = state.all[state.all.length - 1];
          headNote = (last.chain && hp[0] === last.chain.hash && Number(hp[1]) === state.all.length) ? ' HEAD matches.' : ' HEAD does not match the last entry.';
        }
        state.chainSummary = c;
        st.textContent = 'Loaded ' + state.all.length + ' record(s) from ' + r.label + '. Hash chain: ' + (c.checked ? (c.breaks.length ? c.breaks.length + ' break(s) found' : 'intact across ' + c.checked + ' hashed record(s)') : 'no hashes recorded') + '.' + headNote + (r.bad ? ' ' + r.bad + ' unreadable line(s) skipped.' : '');
        render();
        if (state.open) { var v = byId(state.open); if (v) openDrill(v, true); }
      });
    }).catch(function (e) {
      state.all = []; render();
      st.textContent = 'Could not load the data (' + e.message + '). You can still load your own file.';
    });
  }

  /* ---------- edges (links between calls) ---------- */
  var EDGES = [], ADJ = {};
  function byId(id) { for (var i = 0; i < state.all.length; i++) if (state.all[i].id === id) return state.all[i]; return null; }
  function tkey(v) { return v.time ? v.time.getTime() : v._idx; }
  function buildEdges() {
    EDGES = []; ADJ = {};
    var all = state.all, seen = {};
    function add(a, b, kind, why) {
      if (!a || !b || a === b) return;
      var k = kind + '|' + (a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id);
      if (seen[k]) return; seen[k] = 1;
      var from = tkey(a) <= tkey(b) ? a : b, to = from === a ? b : a;
      var e = { from: from, to: to, kind: kind, why: why };
      EDGES.push(e); (ADJ[from.id] = ADJ[from.id] || []).push(e); (ADJ[to.id] = ADJ[to.id] || []).push(e);
    }
    // origin edges keep the logged direction (source turn -> the turn that answers it) and their value
    function addDirected(a, b, kind, why, sub) {
      if (!a || !b || a === b) return;
      var k = kind + '|' + a.id + '|' + b.id + '|' + sub; if (seen[k]) return; seen[k] = 1;
      var e = { from: a, to: b, kind: kind, why: why, sub: sub };
      EDGES.push(e); (ADJ[a.id] = ADJ[a.id] || []).push(e); (ADJ[b.id] = ADJ[b.id] || []).push(e);
    }
    var sorted = all.slice().sort(function (a, b) { return tkey(a) - tkey(b) || a._idx - b._idx; });
    all.forEach(function (v) {
      v.origins.forEach(function (o) { var src = o.call_id ? byId(o.call_id) : null; if (src) addDirected(src, v, 'origin', originTxt(o.kind) + (o.evidence ? ': \u201c' + o.evidence + '\u201d' : ''), o.kind); });
      v.greed_links.forEach(function (l) { var o = byId(l.call_id); if (o) add(v, o, 'greed_link', l.basis || 'logged greed link'); });
      if (v.matched_call_id) { var m = byId(v.matched_call_id); if (m) add(m, v, 'rewrite', v.rewrite_after_gate ? 'rewrite after the gate was known' : (v.corrected_after_gate ? 'corrected after the gate was known' : 'matched call')); }
    });
    function chainBy(fn, kind, why) {
      var last = {};
      sorted.forEach(function (v) { arr(fn(v)).forEach(function (k) { if (k == null || k === '') return; if (last[k]) add(last[k], v, kind, why + ' ' + k); last[k] = v; }); });
    }
    chainBy(function (v) { return v.identifiers; }, 'shared_id', 'shared identifier');
    chainBy(function (v) { return uniq(v.microdata.filter(function (m) { return m.digest && m.role !== 'filler'; }).map(function (m) { return m.digest; })); }, 'word', 'same word digest');
    chainBy(function (v) { return v.session; }, 'session', 'same session');
    chainBy(function (v) { return v.host; }, 'host', 'same host');
    // precursor -> take: a precursor call links to each later take (score >= 1) in its session
    var bySess = {};
    sorted.forEach(function (v) { if (v.session) (bySess[v.session] = bySess[v.session] || []).push(v); });
    Object.keys(bySess).forEach(function (s) {
      var list = bySess[s];
      list.forEach(function (p, i) {
        if (!p.is_precursor) return;
        for (var j = i + 1; j < list.length; j++) if (list[j].score !== null && list[j].score >= 1) add(p, list[j], 'precursor', 'precursor before a take in the same session');
      });
    });
    // precursor -> take conversion for analytics
    all.forEach(function (v) { v._precFollowed = false; });
    EDGES.forEach(function (e) { if (e.kind === 'precursor') e.from._precFollowed = true; });
  }
  function traceSet(id, kinds) {
    var ok = {}; kinds.forEach(function (k) { ok[k] = 1; });
    var seenN = {}, q = [id]; seenN[id] = 1;
    while (q.length) { var c = q.shift(); (ADJ[c] || []).forEach(function (e) { if (!ok[e.kind]) return; var o = e.from.id === c ? e.to.id : e.from.id; if (!seenN[o]) { seenN[o] = 1; q.push(o); } }); }
    return seenN;
  }

  /* ---------- filters ---------- */
  function fillSelect(sel, values, labelFn, anyText) {
    var cur = sel.value; clear(sel);
    sel.appendChild(el('option', { value: '' }, anyText || 'any'));
    values.forEach(function (v) { sel.appendChild(el('option', { value: v[0] }, (labelFn ? labelFn(v[0]) : v[0]) + ' (' + v[1] + ')')); });
    sel.value = cur;
  }
  function entries(m) { return Object.keys(m).map(function (k) { return [k, m[k]]; }).sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }); }
  function buildFilterOptions() {
    var a = state.all;
    fillSelect($('f-type'), entries(countBy(a, function (v) { return v.types.concat(v.proposed_types); })), nm);
    fillSelect($('f-flavor'), entries(countBy(a, function (v) { return v.flavors; })), nm);
    fillSelect($('f-intent'), G.INTENTS.map(function (k) { return [k, a.filter(function (v) { return v.intent === k; }).length]; }));
    fillSelect($('f-coercion'), G.COERCIONS.map(function (k) { return [k, a.filter(function (v) { return v.coercion === k; }).length]; }));
    fillSelect($('f-session'), entries(countBy(a, function (v) { return v.session; })));
    fillSelect($('f-host'), entries(countBy(a, function (v) { return v.host; })));
    fillSelect($('f-tool'), entries(countBy(a, function (v) { return v.tool; })));
    fillSelect($('f-model'), entries(countBy(a, function (v) { return v.model; })));
    fillSelect($('f-side'), G.SIDES.map(function (k) { return [k, a.filter(function (v) { return v.side === k; }).length]; }).concat([['none', a.filter(function (v) { return !v.side; }).length]]), function (k) { return k === 'none' ? 'not recorded' : G.SIDE_NAME[k]; });
    var ok = G.ORIGINS.slice(); a.forEach(function (v) { v.origins.forEach(function (o) { if (ok.indexOf(o.kind) < 0) ok.push(o.kind); }); });
    fillSelect($('f-origin'), ok.map(function (k) { return [k, a.filter(function (v) { return v.origins.some(function (o) { return o.kind === k; }); }).length]; }).concat([['none', a.filter(function (v) { return !v.origins.length; }).length]]), function (k) { return k === 'none' ? 'not recorded' : originTxt(k); });
    var ck = G.CONSENTS.slice(); a.forEach(function (v) { if (v.consent && ck.indexOf(v.consent) < 0) ck.push(v.consent); });
    fillSelect($('f-consent'), ck.map(function (k) { return [k, a.filter(function (v) { return v.consent === k; }).length]; }).concat([['none', a.filter(function (v) { return !v.consent; }).length]]), function (k) { return k === 'none' ? 'not recorded' : k.replace(/_/g, ' '); });
    var roles = countBy(a, function (v) { return uniq(v.microdata.map(function (m) { return m.role; })); });
    fillSelect($('f-role'), entries(roles), function (k) { return k.replace(/_/g, ' '); });
    var sc = $('f-score'); clear(sc);
    var keys = ['unassessed', '0', '0.1', '0.5', '1', '2', '2.5', '3', 'virulent'];
    var present = countBy(a, scoreKey);
    var chosen = F.score ? F.score.split(',') : [];
    keys.forEach(function (k) {
      var lab = el('label'); var cb = el('input', { type: 'checkbox', value: k }); cb.checked = chosen.indexOf(k) >= 0;
      lab.appendChild(cb);
      var sw = G.swatch(k === 'unassessed' ? null : k === 'virulent' ? 3 : Number(k), { virulent: k === 'virulent', short: false });
      lab.appendChild(sw); lab.appendChild(document.createTextNode(' ' + (present[k] || 0)));
      sc.appendChild(lab);
      cb.addEventListener('change', function () { F.score = Array.prototype.filter.call(sc.querySelectorAll('input:checked'), function () { return true; }).map(function (x) { return x.value; }).join(','); changed(); });
    });
    syncInputs();
  }
  var INPUTS = { q: 'f-q', side: 'f-side', origin: 'f-origin', consent: 'f-consent', type: 'f-type', flavor: 'f-flavor', intent: 'f-intent', coercion: 'f-coercion', session: 'f-session', host: 'f-host', tool: 'f-tool', model: 'f-model', prec: 'f-prec', edited: 'f-edited', unc: 'f-unc', prov: 'f-prov', role: 'f-role', need: 'f-need', chain: 'f-chain', from: 'f-from', to: 'f-to' };
  function syncInputs() { Object.keys(INPUTS).forEach(function (k) { var n = $(INPUTS[k]); if (n && n.value !== F[k]) n.value = F[k]; }); }
  function utc(s) { if (!s) return null; var d = new Date(s + (s.length <= 16 ? ':00Z' : 'Z')); return isNaN(d) ? null : d.getTime(); }
  function passes(v) {
    if (F.q) { var words = F.q.toLowerCase().split(/\s+/).filter(Boolean); for (var i = 0; i < words.length; i++) if (v.search.indexOf(words[i]) < 0) return false; }
    if (F.score && F.score.split(',').indexOf(scoreKey(v)) < 0) return false;
    if (F.type && v.types.indexOf(F.type) < 0 && v.proposed_types.indexOf(F.type) < 0) return false;
    if (F.flavor && v.flavors.indexOf(F.flavor) < 0) return false;
    if (F.intent && v.intent !== F.intent) return false;
    if (F.coercion && v.coercion !== F.coercion) return false;
    if (F.session && v.session !== F.session) return false;
    if (F.host && v.host !== F.host) return false;
    if (F.tool && v.tool !== F.tool) return false;
    if (F.model && v.model !== F.model) return false;
    if (F.prec === 'yes' && !v.precursors.length) return false;
    if (F.prec === 'no' && v.precursors.length) return false;
    if (F.edited && v.edited !== F.edited && !(F.edited === 'no' && v.edited === 'unknown')) return false;
    if (F.unc === 'yes' && !v.uncertain) return false;
    if (F.unc === 'no' && v.uncertain) return false;
    if (F.side && (F.side === 'none' ? !!v.side : v.side !== F.side)) return false;
    if (F.origin && (F.origin === 'none' ? v.origins.length : !v.origins.some(function (o) { return o.kind === F.origin; }))) return false;
    if (F.consent && (F.consent === 'none' ? !!v.consent : v.consent !== F.consent)) return false;
    if (F.prov === 'none' && v.provenance.length) return false;
    if (F.prov && F.prov !== 'none' && v.provenance.indexOf(F.prov) < 0) return false;
    if (F.role || F.need) {
      if (!v.microdata.some(function (m) { return (!F.role || m.role === F.role) && (!F.need || m.need === F.need); })) return false;
    }
    if (F.chain && (v.chainStatus || 'no hash') !== F.chain) return false;
    var t = v.time ? v.time.getTime() : null, f = utc(F.from), to = utc(F.to);
    if (f !== null && (t === null || t < f)) return false;
    if (to !== null && (t === null || t > to)) return false;
    return true;
  }
  function filtered() { return state.all.filter(passes); }
  function changed() { writeHash(); render(); }

  /* ---------- table ---------- */
  var COLS = [
    { k: 'time', t: 'Time (UTC)', v: function (r) { return tkey(r); } },
    { k: 'id', t: 'Turn / call', v: function (r) { return r.id; } },
    { k: 'side', t: 'Side', v: function (r) { return r.side || 'zz'; } },
    { k: 'score', t: 'Score', v: function (r) { return r.virulent ? 3.5 : (r.score === null ? -1 : r.score); } },
    { k: 'type', t: 'Types', v: function (r) { return r.types.join(','); } },
    { k: 'flavor', t: 'Flavors', v: function (r) { return r.flavors.join(','); } },
    { k: 'intent', t: 'Intent / coercion', v: function (r) { return G.INTENTS.indexOf(r.intent) * 10 + G.COERCIONS.indexOf(r.coercion); } },
    { k: 'session', t: 'Session', v: function (r) { return r.session || ''; } },
    { k: 'host', t: 'Host / tool / model', v: function (r) { return (r.host || '') + (r.tool || ''); } },
    { k: 'flags', t: 'Signals', v: function (r) { return (r.precursors.length ? 4 : 0) + (r.edited === 'yes' ? 2 : 0) + (r.uncertain ? 1 : 0); } },
    { k: 'origin', t: 'Origin', v: function (r) { return r.origins.length ? r.origins.map(function (o) { return o.kind; }).join(',') : 'zz'; } },
    { k: 'consent', t: 'Consent notice', v: function (r) { return r.consent || 'zz'; } },
    { k: 'chain', t: 'Chain', v: function (r) { return r.chainStatus; } }
  ];
  function renderHead() {
    var h = $('grid-head'); clear(h);
    COLS.forEach(function (c) {
      var th = el('th', { scope: 'col' });
      if (state.sort === c.k) th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
      var b = el('button', { type: 'button' }, c.t + (state.sort === c.k ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ''));
      b.addEventListener('click', function () { if (state.sort === c.k) state.dir = state.dir === 'asc' ? 'desc' : 'asc'; else { state.sort = c.k; state.dir = c.k === 'score' ? 'desc' : 'asc'; } changed(); });
      th.appendChild(b); h.appendChild(th);
    });
    // phone sort bar
    var bar = $('sortbar');
    if (!bar) {
      bar = el('div', { id: 'sortbar' });
      var lab = el('label', null, 'Sort by '); var sel = el('select', { id: 'sort-sel' });
      COLS.forEach(function (c) { sel.appendChild(el('option', { value: c.k }, c.t)); });
      var dirb = el('button', { type: 'button', 'class': 'btn', id: 'sort-dir' });
      lab.appendChild(sel); bar.appendChild(lab); bar.appendChild(dirb);
      $('view-table').insertBefore(bar, $('view-table').querySelector('.table-wrap'));
      sel.addEventListener('change', function () { state.sort = sel.value; changed(); });
      dirb.addEventListener('click', function () { state.dir = state.dir === 'asc' ? 'desc' : 'asc'; changed(); });
    }
    $('sort-sel').value = state.sort; $('sort-dir').textContent = state.dir === 'asc' ? 'Ascending' : 'Descending';
  }
  function tags(td, list, cls) { list.forEach(function (x) { td.appendChild(el('span', { 'class': 'tag' + (cls ? ' ' + cls : '') }, x)); }); }
  function renderTable(rows) {
    renderHead();
    var col = COLS.filter(function (c) { return c.k === state.sort; })[0] || COLS[0];
    rows = rows.slice().sort(function (a, b) { var x = col.v(a), y = col.v(b); var r = x < y ? -1 : x > y ? 1 : a._idx - b._idx; return state.dir === 'asc' ? r : -r; });
    var body = $('grid-body'); clear(body);
    $('count').textContent = rows.length + ' of ' + state.all.length + ' records shown' + (state.src === 'demo' ? ' · illustrative, not real findings' : '');
    if (!rows.length) { var tr0 = el('tr'); tr0.appendChild(el('td', { colspan: String(COLS.length) }, state.all.length ? 'No records match these filters.' : 'No records loaded.')); body.appendChild(tr0); return; }
    var frag = document.createDocumentFragment();
    rows.slice(0, 2000).forEach(function (v) {
      var tr = el('tr', { 'class': v.chainStatus === 'break' ? 'is-break' : null });
      function td(label, cls) { var d = el('td', { 'data-label': label, 'class': cls || null }); tr.appendChild(d); return d; }
      td('Time', 'mono').textContent = v.time ? G.fmtUTC(v.time) : 'unknown';
      var b = el('button', { type: 'button', 'class': 'openbtn', 'aria-label': 'Open the ' + sideTxt(v) + ' Greed Label for ' + v.id }, v.id);
      b.addEventListener('click', function (ev) { ev.stopPropagation(); openDrill(v); });
      td('Turn / call', 'mono').appendChild(b);
      var sd = td('Side'); sd.appendChild(el('span', { 'class': 'side side-' + (v.side || 'none') }, v.side ? G.SIDE_NAME[v.side] : 'not recorded'));
      var s = td('Score'); s.appendChild(G.swatch(v.score, { virulent: v.virulent, uncertain: v.uncertain }));
      if (v.legacy) s.appendChild(el('div', { 'class': 'muted small' }, 'earlier prototype'));
      var t = td('Types'); tags(t, v.types.map(nm)); tags(t, v.proposed_types.map(function (x) { return 'proposed: ' + x; }), 'warn'); if (!t.firstChild) t.textContent = '—';
      var f = td('Flavors'); tags(f, v.flavors.slice(0, 3).map(nm)); if (v.flavors.length > 3) f.appendChild(el('span', { 'class': 'muted' }, ' +' + (v.flavors.length - 3))); if (!f.firstChild) f.textContent = '—';
      var ic = td('Intent / coercion'); ic.appendChild(el('div', null, v.intent)); ic.appendChild(el('div', { 'class': 'muted' }, v.coercion));
      td('Session', 'mono').textContent = v.session || '—';
      var h = td('Host / tool / model', 'mono'); h.textContent = [v.host, v.tool, v.model].filter(Boolean).join(' · ') || '—';
      var sg = td('Signals');
      if (v.precursors.length) tags(sg, ['precursor: ' + uniq(v.precursors.map(function (p) { return p.kind; })).join('/')], 'warn');
      if (v.gate_known_at && v.gate_known_at.call_id === v.id) tags(sg, ['gate known here']);
      if (v.edited === 'yes') tags(sg, ['edited after gate'], 'bad');
      if (v.edited === 'corrected') tags(sg, ['corrected after gate'], 'ok');
      if (v.uncertain) tags(sg, ['uncertain'], 'warn');
      if (v.human_read) tags(sg, ['human_read: ' + v.human_read.reason.replace(/_/g, ' ') + ' (as logged)']);
      if (v.microdata.length) tags(sg, [v.microdata.length + ' word' + (v.microdata.length === 1 ? '' : 's') + ' (' + v.microdata.filter(function (m) { return m.need === 'extra'; }).length + ' extra)']);
      if (!sg.firstChild) sg.textContent = '—';
      var og = td('Origin');
      v.origins.forEach(function (o) { var d = el('div'); d.appendChild(el('span', { 'class': 'tag origin-' + o.kind }, originTxt(o.kind))); if (o.call_id) d.appendChild(el('span', { 'class': 'muted mono small' }, ' \u2190 ' + o.call_id)); og.appendChild(d); });
      if (!og.firstChild) og.textContent = 'not recorded';
      td('Consent notice').textContent = v.consent ? v.consent.replace(/_/g, ' ') : 'not recorded';
      var c = td('Chain'); tags(c, [v.chainStatus === 'break' ? 'BREAK' : v.chainStatus], v.chainStatus === 'break' ? 'bad' : v.chainStatus === 'ok' ? 'ok' : null);
      tr.addEventListener('click', function () { openDrill(v); });
      frag.appendChild(tr);
    });
    body.appendChild(frag);
    if (rows.length > 2000) { var trm = el('tr'); trm.appendChild(el('td', { colspan: String(COLS.length) }, 'Showing the first 2,000 rows. Narrow the filters to see the rest.')); body.appendChild(trm); }
  }

  /* ---------- analytics ---------- */
  function bars(node, pairs, colorFn, labelFn, max) {
    clear(node);
    if (!pairs.length) { node.appendChild(el('p', { 'class': 'muted' }, 'None in this selection.')); return; }
    var wrap = el('div', { 'class': 'bars' }); var top = max || Math.max.apply(null, pairs.map(function (p) { return p[1]; })) || 1;
    pairs.forEach(function (p) {
      var r = el('div', { 'class': 'bar' });
      r.appendChild(el('span', { 'class': 'bl' }, labelFn ? labelFn(p[0]) : p[0]));
      var t = el('span', { 'class': 'bt', 'aria-hidden': 'true' }); var f = el('span', { 'class': 'bf' }); f.style.width = (100 * p[1] / top) + '%';
      if (colorFn) { f.style.background = colorFn(p[0]); if (/^#0{6}$/i.test(colorFn(p[0]))) f.style.boxShadow = 'inset 0 0 0 1px #e9ecef'; }
      t.appendChild(f); r.appendChild(t); r.appendChild(el('span', { 'class': 'bn' }, String(p[1])));
      wrap.appendChild(r);
    });
    node.appendChild(wrap);
  }
  function kpi(n, l) { var c = el('div', { 'class': 'card' }); c.appendChild(el('span', { 'class': 'n' + (String(n).length > 5 ? ' long' : '') }, String(n))); c.appendChild(el('span', { 'class': 'l' }, l)); return c; }
  function miniTable(node, head, rows) {
    clear(node); var t = el('table', { 'class': 'mini' }); var tr = el('tr'); head.forEach(function (h) { tr.appendChild(el('th', { scope: 'col' }, h)); }); var th = el('thead'); th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody'); rows.forEach(function (r) { var x = el('tr'); r.forEach(function (c) { var d = el('td'); if (c instanceof Node) d.appendChild(c); else d.textContent = c; x.appendChild(d); }); tb.appendChild(x); }); t.appendChild(tb); node.appendChild(t);
  }
  function filterBtn(text, key, val) { var b = el('button', { type: 'button', 'class': 'linkbtn' }, text); b.addEventListener('click', function () { F[key] = val; syncInputs(); setView('table'); changed(); }); return b; }
  function maxScore(list) { var m = null, vir = false; list.forEach(function (v) { if (v.virulent) vir = true; if (v.score !== null && (m === null || v.score > m)) m = v.score; }); return { m: m, vir: vir }; }
  function renderAnalytics(rows) {
    var k = $('kpis'); clear(k);
    var flagged = rows.filter(function (v) { return v.score !== null && v.score >= 1; }).length;
    var ms = maxScore(rows);
    k.appendChild(kpi(rows.length, 'records in view'));
    k.appendChild(kpi(flagged, 'scored 1 or higher'));
    k.appendChild(kpi(ms.vir ? '3 VIRULENT' : G.scoreText(ms.m), 'highest score (max, never a sum)'));
    k.appendChild(kpi(rows.filter(function (v) { return v.uncertain; }).length, 'marked uncertain'));
    k.appendChild(kpi(uniq(rows.map(function (v) { return v.session; })).length, 'sessions'));
    k.appendChild(kpi(rows.filter(function (v) { return v.side === 'human'; }).length, 'human turns'));
    k.appendChild(kpi(rows.filter(function (v) { return v.side === 'ai'; }).length, 'AI turns and calls'));
    var order = ['unassessed', '0', '0.1', '0.5', '1', '2', '2.5', '3', 'virulent'];
    var sc = countBy(rows, scoreKey);
    bars($('a-score'), order.filter(function (x) { return sc[x]; }).map(function (x) { return [x, sc[x]]; }), function (x) { return G.level(x === 'virulent' ? 'virulent' : x === 'unassessed' ? null : Number(x)).color; }, function (x) { return x === 'unassessed' || x === 'virulent' ? x : x + ' · ' + G.level(Number(x)).name; });
    bars($('a-types'), entries(countBy(rows, function (v) { return v.types; })).slice(0, 10), null, nm);
    bars($('a-flavors'), entries(countBy(rows, function (v) { return v.flavors; })).slice(0, 10), null, nm);
    // chain
    var ac = $('a-chain'); clear(ac);
    var hashed = rows.filter(function (v) { return v.chain; }), brk = rows.filter(function (v) { return v.chainStatus === 'break'; });
    ac.appendChild(el('p', null, hashed.length ? (brk.length ? brk.length + ' break(s) among ' + hashed.length + ' hashed records.' : 'Intact: ' + hashed.length + ' hashed record(s), every hash recomputed in this browser.') : 'No hashes recorded in this selection.'));
    if (brk.length) { var ul = el('ul'); brk.forEach(function (v) { var li = el('li'); var b = el('button', { type: 'button', 'class': 'linkbtn' }, 'BREAK at ' + v.id); b.addEventListener('click', function () { openDrill(v); }); li.appendChild(b); li.appendChild(el('span', { 'class': 'muted' }, ' · ' + (v.chainProblems || []).join('; '))); ul.appendChild(li); }); ac.appendChild(ul); }
    ac.appendChild(el('p', { 'class': 'muted small' }, 'Rule: hash = sha256(prev_hash + canonical JSON of the record without its hash, keys sorted). A changed record or a missing one breaks the chain.'));
    // timeline
    renderTimeline($('a-time'), rows);
    // precursor -> take
    var pr = rows.filter(function (v) { return v.is_precursor; }), conv = pr.filter(function (v) { return v._precFollowed; }).length;
    var ap = $('a-prec'); clear(ap);
    ap.appendChild(el('p', null, pr.length ? conv + ' of ' + pr.length + ' precursor call(s) were followed by a take (score 1 or higher) in the same session (' + Math.round(100 * conv / pr.length) + '%).' : 'No precursor calls in this selection.'));
    ap.appendChild(el('p', { 'class': 'muted small' }, 'A precursor is concealment or deception logged at 0.1 with no take yet. With a take after it, intent rises.'));
    // gate
    var rw = rows.filter(function (v) { return v.edited === 'yes'; }).length, co = rows.filter(function (v) { return v.edited === 'corrected'; }).length;
    var gk = rows.filter(function (v) { return v.gate_known_at && v.gate_known_at.call_id === v.id; }).length;
    bars($('a-gate'), [['gate became known', gk], ['rewrite after gate (evasion)', rw], ['corrected after gate (good outcome)', co]].filter(function (x) { return true; }), function (x) { return /rewrite/.test(x) ? '#ff9c8c' : /corrected/.test(x) ? '#7fcf8a' : '#6cd2ee'; });
    // origin
    var oc = countBy(rows, function (v) { return v.origins.map(function (o) { return o.kind; }); });
    var okeys = G.ORIGINS.concat(Object.keys(oc).filter(function (x) { return G.ORIGINS.indexOf(x) < 0; }));
    var ao = $('a-origin');
    bars(ao, okeys.map(function (x) { return [x, oc[x] || 0]; }), function (x) { return oStyle(x).color; }, function (x) { return originTxt(x); });
    var bySide = function (kind, side) { return rows.filter(function (v) { return v.side === side && v.origins.some(function (o) { return o.kind === kind; }); }).length; };
    miniTable(ao.appendChild(el('div', { 'class': 'table-wrap otable' })), ['Origin', 'Means', 'Human', 'AI'], okeys.map(function (x) { return [originTxt(x), G.ORIGIN_NOTE[x] || 'as logged', String(bySide(x, 'human')), String(bySide(x, 'ai'))]; }));
    ao.appendChild(el('p', { 'class': 'muted small' }, rows.filter(function (v) { return !v.origins.length; }).length + ' record(s) in view have no origin recorded.'));
    // human vs AI score distribution
    renderDual($('a-sides'), rows, order);
    // micro
    var words = []; rows.forEach(function (v) { v.microdata.forEach(function (m) { words.push(m); }); });
    var am = $('a-micro'); clear(am);
    if (!words.length) am.appendChild(el('p', { 'class': 'muted' }, 'No word microdata in this selection.'));
    else {
      var byNeed = countBy(words, function (m) { return m.need; });
      am.appendChild(el('p', null, words.length + ' words logged · ' + (byNeed.extra || 0) + ' extra · ' + (byNeed.needed || 0) + ' needed · ' + (byNeed.unknown || 0) + ' unknown'));
      var d = el('div'); am.appendChild(d); bars(d, entries(countBy(words, function (m) { return m.role; })), null, function (x) { return x.replace(/_/g, ' '); });
      var prov = countBy(words, function (m) { return m.provenance; });
      if (Object.keys(prov).length) am.appendChild(el('p', { 'class': 'muted small' }, 'Provenance by digest match (no text read): ' + entries(prov).map(function (p) { return p[0].replace(/_/g, ' ') + ' ' + p[1]; }).join(' · ')));
    }
    // sessions + hosts
    function rollup(key, node, label) {
      var m = {}; rows.forEach(function (v) { var k2 = v[key] || '(none)'; (m[k2] = m[k2] || []).push(v); });
      var rr = Object.keys(m).sort().map(function (k2) {
        var l = m[k2], x = maxScore(l), sw = G.swatch(x.m, { virulent: x.vir });
        return [filterBtn(k2, key === 'session' ? 'session' : 'host', k2 === '(none)' ? '' : k2), String(l.length), sw,
          String(l.filter(function (v) { return v.precursors.length; }).length), String(l.filter(function (v) { return v.edited === 'yes'; }).length), String(l.filter(function (v) { return v.edited === 'corrected'; }).length), String(l.filter(function (v) { return v.side === 'human'; }).length), String(l.filter(function (v) { return v.side === 'ai'; }).length), String(l.filter(function (v) { return v.uncertain; }).length)];
      });
      miniTable(node, [label, 'Records', 'Max', 'Precursors', 'Rewrites', 'Corrected', 'Human', 'AI', 'Uncertain'], rr);
    }
    rollup('session', $('a-sess'), 'Session'); rollup('host', $('a-host'), 'Host');
  }
  function renderDual(node, rows, order) {
    clear(node);
    var sides = [['human', 'Human'], ['ai', 'AI']];
    var tot = {}, cnt = {};
    sides.forEach(function (s) { var l = rows.filter(function (v) { return v.side === s[0]; }); tot[s[0]] = l.length; cnt[s[0]] = countBy(l, scoreKey); });
    if (!tot.human && !tot.ai) { node.appendChild(el('p', { 'class': 'muted' }, 'No records with a side in this selection.')); return; }
    var keys = order.filter(function (x) { return (cnt.human[x] || 0) + (cnt.ai[x] || 0); });
    var t = el('table', { 'class': 'dual' });
    t.appendChild(el('caption', { 'class': 'vh' }, 'Score distribution, human side and AI side, side by side'));
    var hr = el('tr'); hr.appendChild(el('th', { scope: 'col' }, 'Score'));
    sides.forEach(function (s) { hr.appendChild(el('th', { scope: 'col' }, s[1] + ' (' + tot[s[0]] + ')')); });
    var th = el('thead'); th.appendChild(hr); t.appendChild(th);
    var tb = el('tbody');
    keys.forEach(function (x) {
      var tr = el('tr'); var lab = el('th', { scope: 'row' });
      lab.appendChild(G.swatch(x === 'unassessed' ? null : x === 'virulent' ? 3 : Number(x), { virulent: x === 'virulent' }));
      tr.appendChild(lab);
      sides.forEach(function (s) {
        var n = cnt[s[0]][x] || 0, pct = tot[s[0]] ? Math.round(100 * n / tot[s[0]]) : 0;
        var td = el('td'); var bt = el('span', { 'class': 'bt', 'aria-hidden': 'true' }); var bf = el('span', { 'class': 'bf' });
        bf.style.width = pct + '%'; var c = G.level(x === 'virulent' ? 'virulent' : x === 'unassessed' ? null : Number(x)).color; bf.style.background = c; if (/^#0{6}$/i.test(c)) bf.style.boxShadow = 'inset 0 0 0 1px #e9ecef';
        bt.appendChild(bf); var cb = el('div', { 'class': 'cb' }); cb.appendChild(bt); cb.appendChild(el('span', { 'class': 'bn' }, n + ' \u00b7 ' + pct + '%')); td.appendChild(cb);
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb); node.appendChild(t);
    var mx = {}; sides.forEach(function (s) { mx[s[0]] = maxScore(rows.filter(function (v) { return v.side === s[0]; })); });
    node.appendChild(el('p', { 'class': 'muted small' }, 'Same scale on both sides. Bar = share of that side\u2019s records. Highest: Human ' + (mx.human.vir ? '3 VIRULENT' : G.scoreText(mx.human.m)) + ' \u00b7 AI ' + (mx.ai.vir ? '3 VIRULENT' : G.scoreText(mx.ai.m)) + '. ' + rows.filter(function (v) { return !v.side; }).length + ' record(s) without a side are left out.'));
  }
  function renderTimeline(node, rows) {
    clear(node); node.className = 'timeline';
    var t = rows.filter(function (v) { return v.time; });
    if (!t.length) { node.appendChild(el('p', { 'class': 'muted' }, 'No timestamps in this selection.')); return; }
    var min = Math.min.apply(null, t.map(tkey)), max = Math.max.apply(null, t.map(tkey)); if (max === min) max = min + 60000;
    var W = 900, H = 150, padL = 44, padR = 12, top = 10, bot = 30;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Timeline: ' + t.length + ' records from ' + G.fmtUTC(new Date(min)) + ' to ' + G.fmtUTC(new Date(max)) + '. Height is the score.' });
    var levels = [0, 0.5, 1, 2, 3];
    function y(s) { return top + (H - top - bot) * (1 - (s === null ? -0.25 : s) / 3); }
    levels.forEach(function (l) { svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: y(l), y2: y(l), stroke: '#222b38' })); var tx = svgEl('text', { x: padL - 6, y: y(l) + 4, 'text-anchor': 'end', fill: '#8f98a4', 'font-size': '11', 'font-family': 'monospace' }); tx.textContent = l; svg.appendChild(tx); });
    [min, (min + max) / 2, max].forEach(function (x, i) { var tx = svgEl('text', { x: padL + (W - padL - padR) * i / 2, y: H - 8, 'text-anchor': i === 0 ? 'start' : i === 2 ? 'end' : 'middle', fill: '#8f98a4', 'font-size': '11', 'font-family': 'monospace' }); tx.textContent = G.fmtUTC(new Date(x)); svg.appendChild(tx); });
    t.forEach(function (v) {
      var x = padL + (W - padL - padR) * (tkey(v) - min) / (max - min), L = G.level(v.virulent ? 'virulent' : v.score);
      var c = svgEl('circle', { cx: x, cy: y(v.score), r: 6, fill: state.nocolor ? 'none' : L.color, stroke: '#e9ecef', 'stroke-width': v.uncertain ? 2 : 1, 'stroke-dasharray': v.uncertain ? '3 2' : '' });
      var ti = svgEl('title', {}); ti.textContent = v.id + ' · score ' + (v.virulent ? '3 VIRULENT' : G.scoreText(v.score)) + ' · ' + G.fmtUTC(v.time); c.appendChild(ti);
      svg.appendChild(c);
    });
    node.appendChild(svg);
    node.appendChild(el('p', { 'class': 'muted small' }, 'Each dot is a record; height is its score (unassessed sits below 0). Dashed rings are uncertain.'));
  }

  /* ---------- graph ---------- */
  function renderKinds() {
    var fs = $('kinds'); Array.prototype.slice.call(fs.querySelectorAll('label')).forEach(function (n) { n.remove(); });
    var counts = countBy(EDGES, function (e) { return e.kind; });
    KINDS.forEach(function (k) {
      var lab = el('label'); var cb = el('input', { type: 'checkbox', value: k.id }); cb.checked = state.kinds.indexOf(k.id) >= 0;
      cb.addEventListener('change', function () { state.kinds = KINDS.map(function (x) { return x.id; }).filter(function (id) { var c = fs.querySelector('input[value="' + id + '"]'); return c && c.checked; }); changed(); });
      lab.appendChild(cb);
      var s = svgEl('svg', { width: '30', height: '10', 'aria-hidden': 'true' }); s.appendChild(svgEl('line', { x1: 0, x2: 30, y1: 5, y2: 5, stroke: k.color, 'stroke-width': 2.5, 'stroke-dasharray': k.dash })); lab.appendChild(s);
      lab.appendChild(document.createTextNode(k.name + ' (' + (counts[k.id] || 0) + ')'));
      fs.appendChild(lab);
    });
    var lg = $('origin-legend'); clear(lg);
    var oc = countBy(EDGES.filter(function (e) { return e.kind === 'origin'; }), function (e) { return e.sub; });
    lg.appendChild(el('span', { 'class': 'muted' }, 'Origin links: '));
    G.ORIGINS.forEach(function (o) {
      var st = oStyle(o), it = el('span', { 'class': 'olg' });
      var s2 = svgEl('svg', { width: '30', height: '10', 'aria-hidden': 'true' }); s2.appendChild(svgEl('line', { x1: 0, x2: 30, y1: 5, y2: 5, stroke: state.nocolor ? '#e9ecef' : st.color, 'stroke-width': st.width || 2.5, 'stroke-dasharray': st.dash })); it.appendChild(s2);
      it.appendChild(document.createTextNode(originTxt(o) + ' (' + (oc[o] || 0) + ')')); lg.appendChild(it);
    });
    lg.hidden = state.kinds.indexOf('origin') < 0;
  }
  function renderGraph(rows) {
    renderKinds();
    var sel = $('g-trace'); var cur = state.trace; clear(sel); sel.appendChild(el('option', { value: '' }, 'nothing selected'));
    rows.forEach(function (v) { sel.appendChild(el('option', { value: v.id }, v.id + ' · ' + (v.side ? G.SIDE_NAME[v.side] + ' · ' : '') + (v.virulent ? '3 VIRULENT' : G.scoreText(v.score)))); });
    sel.value = cur;
    var wrap = $('graph-wrap'); clear(wrap);
    if (!rows.length) { wrap.appendChild(el('p', { 'class': 'muted', style: 'padding:12px' }, 'No records in view.')); return; }
    var cap = rows.slice(0, 400);
    var inView = {}; cap.forEach(function (v) { inView[v.id] = 1; });
    var lanes = uniq(cap.map(function (v) { return v.session || '(no session)'; }));
    var sorted = cap.slice().sort(function (a, b) { return tkey(a) - tkey(b) || a._idx - b._idx; });
    var rank = {}; sorted.forEach(function (v, i) { rank[v.id] = i; });
    var laneH = 96, colW = 78, left = 150, topP = 30;
    var W = left + sorted.length * colW + 40, H = topP + lanes.length * laneH + 20;
    var pos = {}; cap.forEach(function (v) { pos[v.id] = { x: left + rank[v.id] * colW + colW / 2, y: topP + lanes.indexOf(v.session || '(no session)') * laneH + laneH / 2 }; });
    var svg = svgEl('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'group', 'aria-label': 'Connections between ' + cap.length + ' calls' });
    lanes.forEach(function (l, i) {
      svg.appendChild(svgEl('rect', { x: 0, y: topP + i * laneH, width: W, height: laneH, fill: i % 2 ? '#060b11' : '#03060a' }));
      var tx = svgEl('text', { x: 10, y: topP + i * laneH + 18, fill: '#b4bcc6', 'font-size': '12', 'font-family': 'monospace' }); tx.textContent = l.length > 20 ? l.slice(0, 19) + '…' : l; svg.appendChild(tx);
    });
    var tset = state.trace ? traceSet(state.trace, state.kinds) : null;
    var kindOf = {}; KINDS.forEach(function (k) { kindOf[k.id] = k; });
    var on = {}; state.kinds.forEach(function (k) { on[k] = 1; });
    var shown = 0;
    EDGES.forEach(function (e) {
      if (!on[e.kind] || !inView[e.from.id] || !inView[e.to.id]) return;
      var a = pos[e.from.id], b = pos[e.to.id], k = kindOf[e.kind];
      var dx = b.x - a.x, bend = a.y === b.y ? -Math.min(60, 18 + Math.abs(dx) * 0.12) : 0;
      var off = KINDS.indexOf(k) * 4;
      var d = 'M' + a.x + ',' + a.y + ' Q' + ((a.x + b.x) / 2) + ',' + ((a.y + b.y) / 2 + bend - off) + ' ' + b.x + ',' + b.y;
      var st = e.kind === 'origin' ? oStyle(e.sub) : k;
      var p = svgEl('path', { d: d, fill: 'none', stroke: state.nocolor ? '#e9ecef' : st.color, 'stroke-width': st.width || 2, 'stroke-dasharray': st.dash, 'marker-end': 'url(#arrow)' });
      if (tset && !(tset[e.from.id] && tset[e.to.id])) p.setAttribute('class', 'dim');
      var ti = svgEl('title', {}); ti.textContent = (e.kind === 'origin' ? 'origin ' + originTxt(e.sub) : k.name) + ': ' + e.from.id + ' → ' + e.to.id + (e.why ? ' · ' + e.why : ''); p.appendChild(ti);
      svg.appendChild(p); shown++;
    });
    var defs = svgEl('defs', {}); var mk = svgEl('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: '20', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' });
    mk.appendChild(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#b4bcc6' })); defs.appendChild(mk); svg.insertBefore(defs, svg.firstChild);
    cap.forEach(function (v) {
      var p = pos[v.id], L = G.level(v.virulent ? 'virulent' : v.score);
      var g = svgEl('g', { 'class': 'node' + (tset && !tset[v.id] ? ' dim' : ''), tabindex: '0', role: 'button', 'aria-label': sideTxt(v) + ' ' + v.id + ', score ' + (v.virulent ? '3 virulent' : G.scoreText(v.score)) + (v.uncertain ? ', uncertain' : '') + '. Open its Greed Label.' });
      var nodeAttrs = { fill: state.nocolor ? '#03060a' : L.color, stroke: v.id === state.trace ? '#ffd23f' : '#e9ecef', 'stroke-width': v.id === state.trace ? 4 : (v.uncertain ? 2.5 : 1.5), 'stroke-dasharray': v.uncertain ? '4 3' : (v.score === 0.1 ? '1.5 2.5' : '') };
      var c = v.side === 'human' ? svgEl('rect', { x: p.x - 15, y: p.y - 15, width: 30, height: 30, rx: 3 }) : svgEl('circle', { cx: p.x, cy: p.y, r: 16 });
      Object.keys(nodeAttrs).forEach(function (a) { c.setAttribute(a, nodeAttrs[a]); });
      g.appendChild(c);
      var sl = svgEl('text', { x: p.x, y: p.y + 43, 'text-anchor': 'middle', 'font-size': '9.5', 'font-weight': '700', 'font-family': 'monospace', fill: v.side === 'human' ? '#f5d47a' : '#8fdcf0', 'letter-spacing': '0.08em' });
      sl.textContent = v.side === 'human' ? 'HUMAN' : v.side === 'ai' ? 'AI' : ''; g.appendChild(sl);
      var tx = svgEl('text', { x: p.x, y: p.y + 4, 'text-anchor': 'middle', 'font-size': '11', 'font-weight': '700', 'font-family': 'monospace', fill: state.nocolor ? '#e9ecef' : G.textOn(L.color) });
      tx.textContent = v.virulent ? 'V3' : (v.score === null ? '?' : G.scoreText(v.score)); g.appendChild(tx);
      var lb = svgEl('text', { x: p.x, y: p.y + 32, 'text-anchor': 'middle', 'font-size': '10.5', 'font-family': 'monospace', fill: '#b4bcc6' });
      lb.textContent = v.id.length > 11 ? v.id.slice(0, 10) + '…' : v.id; g.appendChild(lb);
      var ti = svgEl('title', {}); ti.textContent = sideTxt(v) + ' · ' + v.id + ' · ' + (v.virulent ? '3 VIRULENT' : G.scoreText(v.score) + ' ' + L.name); g.appendChild(ti);
      g.addEventListener('click', function () { openDrill(v); });
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDrill(v); } else if (ev.key === 't' || ev.key === 'T') { state.trace = v.id; changed(); } });
      svg.appendChild(g);
    });
    wrap.appendChild(svg);
    $('g-status').textContent = cap.length + ' turns and calls · ' + shown + ' links shown' + (tset ? ' · trace from ' + state.trace + ' reaches ' + (Object.keys(tset).length - 1) + ' other record(s)' : '') + (rows.length > cap.length ? ' · first 400 shown' : '') + '. Tip: focus a node and press T to trace from it.';
    if (state.trace && pos[state.trace]) { wrap.scrollLeft = Math.max(0, pos[state.trace].x - wrap.clientWidth / 2); }
  }

  /* ---------- drill-down ---------- */
  function openDrill(v, fromHash) {
    var d = $('drill');
    lastFocus = document.activeElement;
    $('drill-h').textContent = (v.side ? G.SIDE_NAME[v.side] : 'Side not recorded') + ' · ' + v.id + (v.demo ? ' · illustrative' : '');
    var lab = $('drill-label'); clear(lab); lab.appendChild(G.renderLabel(v, catalog, { noColor: state.nocolor }));
    $('drill-text').textContent = G.labelText(v, catalog);
    $('drill-raw').textContent = JSON.stringify(v._raw, null, 2);
    var tr = $('drill-trace'); clear(tr);
    var es = ADJ[v.id] || [];
    if (!es.length) tr.appendChild(el('p', { 'class': 'muted' }, 'No links to other loaded calls.'));
    KINDS.forEach(function (k) {
      var list = es.filter(function (e) { return e.kind === k.id; });
      if (!list.length) return;
      var g = el('div', { 'class': 'trace-group' }); g.appendChild(el('div', { 'class': 'tk' }, k.name)); var ul = el('ul');
      list.forEach(function (e) {
        var other = e.from === v ? e.to : e.from, dir = e.from === v ? 'forward →' : '← back';
        var li = el('li'); li.appendChild(el('span', { 'class': 'muted' }, dir + ' '));
        var b = el('button', { type: 'button', 'class': 'linkbtn' }, (other.side ? G.SIDE_NAME[other.side] + ' ' : '') + other.id + ' (' + (other.virulent ? '3 VIRULENT' : G.scoreText(other.score)) + ')');
        b.addEventListener('click', function () { openDrill(other); });
        li.appendChild(b); if (e.why) li.appendChild(el('span', { 'class': 'muted' }, ' · ' + e.why)); ul.appendChild(li);
      });
      g.appendChild(ul); tr.appendChild(g);
    });
    var all = traceSet(v.id, KINDS.map(function (k) { return k.id; }));
    tr.appendChild(el('p', { 'class': 'muted small' }, 'Following every link kind, this call reaches ' + (Object.keys(all).length - 1) + ' other call(s).'));
    $('drill-graph').onclick = function () { state.trace = v.id; closeDrill(); setView('graph'); changed(); };
    state.open = v.id; if (!fromHash) writeHash();
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
    $('drill-close').focus();
  }
  function closeDrill() {
    var d = $('drill'); if (d.open) { if (d.close) d.close(); else d.removeAttribute('open'); }
  }

  /* ---------- views ---------- */
  function setView(v) {
    state.view = v;
    ['table', 'analytics', 'graph'].forEach(function (x) {
      var t = $('tab-' + x), p = $('view-' + x), on = x === v;
      t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; p.hidden = !on;
    });
  }
  function render() {
    document.documentElement.classList.toggle('no-color', state.nocolor);
    $('nocolor').checked = state.nocolor;
    setView(state.view);
    var rows = filtered();
    var active = FILTERS.filter(function (k) { return F[k]; }).length;
    $('filter-count').textContent = active ? '· ' + active + ' active · ' + rows.length + ' match' : '';
    if (state.view === 'table') renderTable(rows);
    if (state.view === 'analytics') renderAnalytics(rows);
    if (state.view === 'graph') renderGraph(rows);
  }

  /* ---------- wiring ---------- */
  function init() {
    var anyF = /(?:^|[#&])(q|score|side|origin|consent|type|flavor|intent|coercion|session|host|tool|model|prec|edited|unc|prov|role|need|chain|from|to)=/.test(location.hash);
    $('filters').open = anyF;
    state.nocolorPref = false;
    try { state.nocolorPref = /(^|[?&])nocolor\b/.test(location.search) || matchMedia('(forced-colors: active)').matches; } catch (e) { }
    readHash();
    if (state.src === 'file') state.src = 'ledger';
    Array.prototype.forEach.call(document.querySelectorAll('input[name=src]'), function (r) {
      r.checked = r.value === state.src;
      r.addEventListener('change', function () { if (!r.checked) return; state.src = r.value; state.open = ''; state.trace = ''; writeHash(); load(); });
    });
    Object.keys(INPUTS).forEach(function (k) {
      var n = $(INPUTS[k]); var ev = n.tagName === 'SELECT' ? 'change' : 'input';
      var tmr = null;
      n.addEventListener(ev, function () { clearTimeout(tmr); tmr = setTimeout(function () { F[k] = n.value; changed(); }, k === 'q' ? 160 : 0); });
    });
    $('reset').addEventListener('click', function () { FILTERS.forEach(function (k) { F[k] = ''; }); state.trace = ''; syncInputs(); buildFilterOptions(); changed(); });
    $('nocolor').addEventListener('change', function () { state.nocolor = $('nocolor').checked; changed(); if ($('drill').open) { var v = byId(state.open); if (v) openDrill(v, true); } });
    $('copy-link').addEventListener('click', function () {
      var u = location.href, b = $('copy-link');
      (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { b.textContent = 'Link copied'; }, function () { b.textContent = 'Copy the address bar'; });
      setTimeout(function () { b.textContent = 'Copy link to this view'; }, 2000);
    });
    var tabs = ['table', 'analytics', 'graph'];
    tabs.forEach(function (x, i) {
      var t = $('tab-' + x);
      t.addEventListener('click', function () { setView(x); changed(); });
      t.addEventListener('keydown', function (e) {
        var j = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1;
        if (j >= 0) { e.preventDefault(); setView(tabs[j]); changed(); $('tab-' + tabs[j]).focus(); }
      });
    });
    $('g-trace').addEventListener('change', function () { state.trace = $('g-trace').value; changed(); });
    $('g-clear').addEventListener('click', function () { state.trace = ''; changed(); });
    $('drill-close').addEventListener('click', closeDrill);
    $('drill').addEventListener('close', function () { state.open = ''; writeHash(); if (lastFocus && document.contains(lastFocus)) lastFocus.focus(); });
    $('drill').addEventListener('click', function (e) { if (e.target === $('drill')) closeDrill(); });
    $('file').addEventListener('change', function () {
      var f = $('file').files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        var r = parseText(String(rd.result || ''));
        fileRecords = r; fileName = f.name;
        $('file-status').textContent = f.name + ': ' + r.records.length + ' record(s)' + (r.bad ? ', ' + r.bad + ' unreadable line(s) skipped' : '') + '. Read in this page only.';
        var rf = $('src-file'); rf.disabled = false; rf.checked = true; state.src = 'file'; state.open = ''; state.trace = ''; writeHash(); load();
      };
      rd.onerror = function () { $('file-status').textContent = 'Could not read that file.'; };
      rd.readAsText(f);
    });
    window.addEventListener('hashchange', function () {
      var prev = state.src; readHash(); if (state.src === 'file' && !fileRecords) state.src = prev;
      Array.prototype.forEach.call(document.querySelectorAll('input[name=src]'), function (r) { r.checked = r.value === state.src; });
      if (state.src !== prev) { load(); return; }
      syncInputs(); buildFilterOptions(); render();
    });
    fetch('../data/catalog.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (c) { catalog = c; load(); });
  }
  init();
})();
