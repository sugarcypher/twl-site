/* GRIgate experiment ledger: in-browser verifier.
   Same rule as the engine (src/canonical.ts + src/ledger.ts):
     canonical(v)  = JSON.stringify with object keys sorted recursively, undefined dropped
     entry_hash    = sha256(prev_hash + canonical(entry without entry_hash))
     first prev_hash = 64 zeros
   Uses WebCrypto (crypto.subtle). Sends nothing anywhere. */
(function (root) {
  'use strict';
  var GENESIS = new Array(65).join('0');

  function normalize(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(function (x) { return x === undefined ? null : normalize(x); });
    var out = {};
    Object.keys(v).sort().forEach(function (k) { if (v[k] !== undefined) out[k] = normalize(v[k]); });
    return out;
  }
  function canonical(v) { return JSON.stringify(normalize(v)); }

  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function sha256(s) {
    return root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(hex);
  }
  function entryHash(e) {
    var rest = {};
    Object.keys(e).forEach(function (k) { if (k !== 'entry_hash') rest[k] = e[k]; });
    return sha256(e.prev_hash + canonical(rest));
  }
  function parse(text) {
    return text.split('\n').filter(function (l) { return l.trim(); }).map(function (l) { return JSON.parse(l); });
  }
  function parseHead(text) {
    var p = (text || '').trim().split(/\s+/);
    return p[0] ? { hash: p[0], count: Number(p[1]) } : null;
  }

  /* Returns a Promise of { ok, count, head, errors } */
  function verify(chain, head) {
    var errors = [], prev = GENESIS, i = 0;
    function next() {
      if (i >= chain.length) {
        var h = chain.length ? chain[chain.length - 1].entry_hash : GENESIS;
        if (head) {
          if (head.hash !== h) errors.push('HEAD hash does not match the last entry');
          if (head.count !== chain.length) errors.push('HEAD count ' + head.count + ' does not match ' + chain.length + ' entries');
        }
        return Promise.resolve({ ok: errors.length === 0, count: chain.length, head: h, errors: errors });
      }
      var e = chain[i], n = i + 1;
      if (e.seq !== n) errors.push('entry ' + n + ': seq is ' + e.seq);
      if (e.prev_hash !== prev) errors.push('entry ' + n + ': prev_hash does not match the previous entry_hash');
      return entryHash(e).then(function (h) {
        if (h !== e.entry_hash) errors.push('entry ' + n + ': entry_hash mismatch (recomputed ' + h.slice(0, 12) + ')');
        prev = e.entry_hash; i++;
        return next();
      });
    }
    return next();
  }

  root.GRILedger = { GENESIS: GENESIS, canonical: canonical, entryHash: entryHash, parse: parse, parseHead: parseHead, verify: verify };
})(typeof window !== 'undefined' ? window : globalThis);
