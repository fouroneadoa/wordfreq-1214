// Fastest Top-10 Word Frequency Sprint (Node 22, standard library only).
//
// Strategy, chosen by local measurement against a latin1-split + Map
// baseline and a numeric-Map variant (see README):
//  - Very long average words (sampled): native split + Map wins, because
//    the scan/hash/compare all run in C++ over few, long tokens.
//  - Otherwise a byte scan encodes each word of up to 11 letters as an
//    exact base-27 integer (27^11 < 2^53, digits 1..26, so the encoding
//    is unique across lengths). Words of <=4 letters count in a direct
//    -indexed array; 5..11 letters in a custom open-addressing table
//    keyed by the full encoding (never a bare hash, so hash-collision
//    pairs stay distinct); >=12 letters in a second table keyed by a
//    sampled hash but always verified by a full native byte compare.
//  - Counts are packed as count*16+len in Uint32 slots (counts pass
//    65,535, so no 16-bit counter anywhere).
//  - Top-10 selection finds the 10th count first, then resolves ties at
//    that count by exact lexicographic comparison of the encodings
//    (digit by digit), decoding only the final ten words.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || process.env.OUT_DIR || '/output';
const name = readdirSync(inDir)[0];
const buf = readFileSync(inDir + '/' + name);
const b = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
const n = b.length;
const outName = outDir + '/' + name.replace(/\.in$/, '') + '.out';

function writeTop(entries) {
  let out = '';
  for (const [w, c] of entries) out += w + ' ' + c + '\n';
  writeFileSync(outName, out);
}

// Adaptive path: if the first bytes show very long words on average,
// splitting the latin1 text natively beats a JS byte loop.
{
  const m = Math.min(n, 4096);
  let letters = 0, words = 0, inw = 0;
  for (let i = 0; i < m; i++) {
    const c = b[i];
    if (c >= 97 && c <= 122) { letters++; if (!inw) { words++; inw = 1; } }
    else inw = 0;
  }
  if (words > 0 && letters / words > 20) {
    const parts = buf.toString('latin1').split(/[^a-z]+/);
    const map = new Map();
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i];
      if (w) { const c = map.get(w); map.set(w, c === undefined ? 1 : c + 1); }
    }
    const top = [];
    for (const [w, c] of map) {
      if (top.length === 10) {
        const l = top[9];
        if (c < l[1] || (c === l[1] && w > l[0])) continue;
      }
      let i = top.length < 10 ? top.length : 9;
      while (i > 0 && (top[i - 1][1] < c || (top[i - 1][1] === c && top[i - 1][0] > w))) {
        top[i] = top[i - 1]; i--;
      }
      top[i] = [w, c];
    }
    writeTop(top);
    process.exit(0);
  }
}

// Direct counts for words of <=4 letters, indexed by base-27 code
// (largest code ((26*27+26)*27+26)*27+26 = 531440).
const direct = new Uint32Array(531441);
const touched = [];

// Open-addressing table for 5..11-letter words, keyed by full code.
let cap = 1024;
while (cap < n / 6 && cap < 524288) cap <<= 1;
let mask = cap - 1;
let keys = new Float64Array(cap);
let vals = new Uint32Array(cap);
let slots = [];
let growAt = (cap * 3) >> 2;

function growTable() {
  const oldKeys = keys, oldVals = vals, oldSlots = slots;
  cap <<= 1; mask = cap - 1; growAt = (cap * 3) >> 2;
  keys = new Float64Array(cap);
  vals = new Uint32Array(cap);
  slots = [];
  for (const s of oldSlots) {
    const code = oldKeys[s];
    let t = (Math.imul(code | 0, 2654435761) ^
      Math.imul((code * 2.3283064365386963e-10) | 0, 2246822519)) & mask;
    while (keys[t] !== 0) t = (t + 1) & mask;
    keys[t] = code; vals[t] = oldVals[s]; slots.push(t);
  }
}

// Table for >=12-letter words: sampled hash + full byte comparison.
let lcap = 0, lmask = 0, lhash, lstart, llen, lcount;
const lslots = [];

let i = 0;
while (i < n) {
  let c = b[i];
  while (c < 97 || c > 122) { i++; if (i >= n) break; c = b[i]; }
  if (i >= n) break;
  const start = i;
  let code = 0, len = 0;
  while (i < n) {
    c = b[i];
    if (c < 97 || c > 122) break;
    if (len < 11) code = code * 27 + (c - 96);
    len++; i++;
  }
  if (len <= 4) {
    const v = direct[code];
    if (v === 0) touched.push(code);
    direct[code] = v + 16 + (v === 0 ? len : 0);
  } else if (len <= 11) {
    if (slots.length >= growAt) growTable();
    let s = (Math.imul(code | 0, 2654435761) ^
      Math.imul((code * 2.3283064365386963e-10) | 0, 2246822519)) & mask;
    while (true) {
      const k = keys[s];
      if (k === code) { vals[s] += 16; break; }
      if (k === 0) { keys[s] = code; vals[s] = 16 + len; slots.push(s); break; }
      s = (s + 1) & mask;
    }
  } else {
    if (lcap === 0) {
      lcap = 8192; lmask = lcap - 1;
      lhash = new Uint32Array(lcap); lstart = new Int32Array(lcap);
      llen = new Int32Array(lcap); lcount = new Uint32Array(lcap);
    }
    if (lslots.length * 10 > lcap * 7) {
      const oh = lhash, os = lstart, ol = llen, oc = lcount, oslots = lslots.slice();
      lcap <<= 1; lmask = lcap - 1;
      lhash = new Uint32Array(lcap); lstart = new Int32Array(lcap);
      llen = new Int32Array(lcap); lcount = new Uint32Array(lcap);
      lslots.length = 0;
      for (const osl of oslots) {
        let s = oh[osl] & lmask;
        while (lcount[s]) s = (s + 1) & lmask;
        lhash[s] = oh[osl]; lstart[s] = os[osl]; llen[s] = ol[osl];
        lcount[s] = oc[osl]; lslots.push(s);
      }
    }
    const e = start + len;
    let hh = Math.imul(code | 0, 2654435761) ^
      Math.imul((code * 2.3283064365386963e-10) | 0, 2246822519);
    hh = Math.imul(hh ^ (len * 16777619), 33) ^
      (b[e - 1] | (b[e - 2] << 8) | (b[e - 3] << 16) | (b[e - 4] << 24));
    hh ^= b[start + (len >> 1)] << 5;
    const hu = hh >>> 0;
    let s = hu & lmask;
    while (true) {
      if (lcount[s] === 0) {
        lhash[s] = hu; lstart[s] = start; llen[s] = len; lcount[s] = 1;
        lslots.push(s); break;
      }
      if (lhash[s] === hu && llen[s] === len &&
          buf.compare(buf, lstart[s], lstart[s] + len, start, e) === 0) {
        lcount[s]++; break;
      }
      s = (s + 1) & lmask;
    }
  }
}

// ---- Top-10 selection -------------------------------------------------
const pow27 = [1, 27, 729, 19683, 531441, 14348907, 387420489,
  10460353203, 282429536481, 7625597484987, 205891132094649];

function decode(code, len) {
  const ch = new Array(len);
  for (let j = len - 1; j >= 0; j--) {
    const p = pow27[j];
    const d = Math.floor(code / p);
    code -= d * p;
    ch[len - 1 - j] = 96 + d;
  }
  return String.fromCharCode(...ch);
}

// Flatten every distinct word into typed candidate arrays:
// count, code (or start offset for long words), length, isLong flag.
const distinct = touched.length + slots.length + lslots.length;
const cCount = new Uint32Array(distinct);
const cKey = new Float64Array(distinct);
const cLen = new Int32Array(distinct);
const cLong = new Uint8Array(distinct);
let ci = 0;
for (const code of touched) {
  const v = direct[code];
  cCount[ci] = v >> 4; cKey[ci] = code; cLen[ci] = v & 15; ci++;
}
for (const s of slots) {
  const v = vals[s];
  cCount[ci] = v >> 4; cKey[ci] = keys[s]; cLen[ci] = v & 15; ci++;
}
for (const s of lslots) {
  cCount[ci] = lcount[s]; cKey[ci] = lstart[s]; cLen[ci] = llen[s];
  cLong[ci] = 1; ci++;
}

// T = 10th-highest count (0 when fewer than ten distinct words, so
// every word qualifies and all of them are written).
let T = 0;
if (distinct > 10) {
  const topc = new Uint32Array(10);
  let tn = 0;
  for (let j = 0; j < distinct; j++) {
    const c = cCount[j];
    if (tn === 10 && c <= topc[9]) continue;
    let k = tn < 10 ? tn++ : 9;
    while (k > 0 && topc[k - 1] < c) { topc[k] = topc[k - 1]; k--; }
    topc[k] = c;
  }
  T = topc[9];
}

// Exact lexicographic (byte) comparison of two candidates' words,
// without decoding: base-27 digits for short words, native byte
// compare for long words, digit-vs-byte for the mixed case. A word
// that is a prefix of another comes first (shorter length wins).
function cmpIdx(a, bIdx) {
  if (!cLong[a] && !cLong[bIdx]) {
    const la = cLen[a], lb = cLen[bIdx], m = la < lb ? la : lb;
    const ka = cKey[a], kb = cKey[bIdx];
    for (let j = 0; j < m; j++) {
      const da = Math.floor(ka / pow27[la - 1 - j]) % 27;
      const db = Math.floor(kb / pow27[lb - 1 - j]) % 27;
      if (da !== db) return da - db;
    }
    return la - lb;
  }
  if (cLong[a] && cLong[bIdx]) {
    return buf.compare(buf, cKey[bIdx], cKey[bIdx] + cLen[bIdx],
      cKey[a], cKey[a] + cLen[a]);
  }
  let s = a, l = bIdx, sign = 1;
  if (cLong[a]) { s = bIdx; l = a; sign = -1; }
  const ls = cLen[s], ll = cLen[l], m = ls < ll ? ls : ll;
  const ks = cKey[s], st = cKey[l];
  for (let j = 0; j < m; j++) {
    const ds = Math.floor(ks / pow27[ls - 1 - j]) % 27;
    const dl = b[st + j] - 96;
    if (ds !== dl) return sign * (ds - dl);
  }
  return sign * (ls - ll);
}

const chosen = [];
if (distinct <= 10) {
  for (let j = 0; j < distinct; j++) chosen.push(j);
} else {
  const tie = [];
  for (let j = 0; j < distinct; j++) {
    if (cCount[j] > T) chosen.push(j);
    else if (cCount[j] === T) tie.push(j);
  }
  // Keep only the lexicographically smallest words tied at T that
  // fill the remaining places; most are rejected by one comparison
  // against the current worst of the kept set.
  const need = 10 - chosen.length;
  const best = [];
  for (const e of tie) {
    if (best.length === need && cmpIdx(e, best[need - 1]) >= 0) continue;
    let j = best.length < need ? best.length : need - 1;
    while (j > 0 && cmpIdx(best[j - 1], e) > 0) { best[j] = best[j - 1]; j--; }
    best[j] = e;
  }
  for (const e of best) chosen.push(e);
}

const entries = chosen.map((j) => [
  cLong[j] ? buf.toString('latin1', cKey[j], cKey[j] + cLen[j])
           : decode(cKey[j], cLen[j]),
  cCount[j],
]);
entries.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
writeTop(entries);
