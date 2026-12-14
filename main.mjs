// Fastest top-10 word frequency.
//
// Input:  the single file in MAKEFUN_INPUT_DIR (fallback /input).
//         ASCII text; a word is a maximal run of [a-z]; every other byte
//         (space, tab, LF, CR, CRLF, lone CR, runs of whitespace) separates.
// Output: <id>.out in MAKEFUN_OUTPUT_DIR (fallback OUT_DIR, fallback
//         /output), up to 10 lines "word count", count descending, ties by
//         lexicographic byte order ascending (a strict prefix sorts first,
//         so the tie at rank 10 is decided by that same order).
//
// Method: one byte scan over the raw Buffer, no string allocation per
// occurrence. A word of length <= 11 is encoded exactly as a base-27
// integer (digits 1..26, so length is implicit and the encoding is
// injective; 27^11 < 2^53, hence exact in a double) and counted in a
// custom open-addressing hash table keyed by that integer -- key equality
// is word equality, so hash collisions (including "constructor"-style
// keys, which never touch a plain object) cannot merge distinct words.
// Longer words (e.g. 3000 chars sharing a 2999-char prefix) go through a
// Map keyed by the full string, which compares the real word. The first
// occurrence offset of every short word is kept so tie-breaking compares
// the actual input bytes and the winning words are sliced out at the end.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || process.env.OUT_DIR || '/output';

let names = [];
try {
  names = readdirSync(inDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name)
    .sort();
} catch {
  names = [];
}
if (names.length === 0) process.exit(0);

const name = names[0];
const id = name.replace(/\.[^.]+$/, '') || name;
const buf = readFileSync(join(inDir, name));
const n = buf.length;

// --- custom hash table for short words (length <= 11) -------------------
let cap = 1024;
// Distinct words are usually far fewer than n/4 (practice: 20k distinct
// in 1.37MB); start near n/16 so zeroing and the final slot scan stay
// cheap, and let grow() handle distinct-dense inputs.
const target = n >> 4;
while (cap < target && cap < (1 << 22)) cap <<= 1;
let mask = cap - 1;
let growAt = (cap * 0.7) | 0;
let keys = new Float64Array(cap); // encoded word, 0 = empty slot
let counts = new Int32Array(cap);
let starts = new Int32Array(cap); // offset of first occurrence in buf
let lens = new Uint8Array(cap);
let distinct = 0;

// Avalanche mix of the exact integer key. `key | 0` is key mod 2^32
// (exact for integers below 2^53); the high part only exists for
// length >= 7 (27^6 < 2^32 <= 27^7).
function hashKey(key, len) {
  let h = Math.imul(key | 0, 2654435761);
  if (len >= 7) h ^= Math.imul(Math.floor(key / 4294967296), 1597334677);
  h ^= h >>> 13;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 15;
  return h;
}

function grow() {
  const oldKeys = keys, oldCounts = counts, oldStarts = starts, oldLens = lens;
  cap <<= 1;
  mask = cap - 1;
  growAt = (cap * 0.7) | 0;
  keys = new Float64Array(cap);
  counts = new Int32Array(cap);
  starts = new Int32Array(cap);
  lens = new Uint8Array(cap);
  for (let s = 0; s < oldKeys.length; s++) {
    const k = oldKeys[s];
    if (k === 0) continue;
    let idx = hashKey(k, oldLens[s]) & mask;
    while (keys[idx] !== 0) idx = (idx + 1) & mask;
    keys[idx] = k;
    counts[idx] = oldCounts[s];
    starts[idx] = oldStarts[s];
    lens[idx] = oldLens[s];
  }
}

// --- single byte scan ----------------------------------------------------
// Long words (length > 11) are counted in a Map keyed by the full word
// string; Map compares the real string, so shared prefixes and hash
// collisions stay correct. Their total byte volume is bounded by the
// input size, so slicing them cannot blow the time cap.
const longMap = new Map();

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) { i++; continue; } // separator: space/tab/LF/CR/...
  const start = i;
  let key = 0;
  // Accumulate the base-27 key while scanning. Past 11 digits the value
  // loses exactness (and eventually overflows to Infinity for very long
  // words) but is then discarded -- exactness only matters for len <= 11,
  // where every partial value stays below 2^53.
  do {
    key = key * 27 + (c - 96);
    i++;
    if (i >= n) break;
    c = buf[i];
  } while (c >= 97 && c <= 122);
  const len = i - start;

  if (len <= 11) {
    let idx = hashKey(key, len) & mask;
    for (;;) {
      const k = keys[idx];
      if (k === key) { counts[idx]++; break; }
      if (k === 0) {
        keys[idx] = key;
        counts[idx] = 1;
        starts[idx] = start;
        lens[idx] = len;
        if (++distinct > growAt) grow();
        break;
      }
      idx = (idx + 1) & mask;
    }
  } else {
    const w = buf.toString('latin1', start, i);
    const prev = longMap.get(w);
    longMap.set(w, prev === undefined ? 1 : prev + 1);
  }
}

// --- top 10: count descending, then lexicographic byte order ascending --
// Entries are { c: count, s: start offset in buf (-1 for long words),
// l: length, w: word string or null (materialised only when needed) }.
const top = [];

function wordOf(e) {
  if (e.w === null) e.w = buf.toString('latin1', e.s, e.s + e.l);
  return e.w;
}

// Lexicographic byte comparison of two distinct words; a strict prefix
// sorts before its extension. Short-vs-short compares input bytes
// directly with early exit; anything involving a long word compares the
// real strings (code-unit order equals byte order for [a-z]).
function cmpWord(a, b) {
  if (a.s >= 0 && b.s >= 0) {
    const m = a.l < b.l ? a.l : b.l;
    for (let j = 0; j < m; j++) {
      const d = buf[a.s + j] - buf[b.s + j];
      if (d !== 0) return d;
    }
    return a.l - b.l;
  }
  const wa = wordOf(a), wb = wordOf(b);
  return wa < wb ? -1 : wa > wb ? 1 : 0;
}

function consider(c, s, l, w) {
  if (top.length === 10) {
    const last = top[9];
    if (c < last.c) return; // below the rank-10 count: cannot enter
    if (c === last.c) {
      // Rank-10 tie: only a lexicographically smaller word displaces it.
      const cand = { c, s, l, w };
      if (cmpWord(cand, last) >= 0) return;
      insert(cand);
      return;
    }
  }
  insert({ c, s, l, w });
}

function insert(cand) {
  let pos = top.length;
  while (pos > 0) {
    const e = top[pos - 1];
    if (e.c > cand.c) break;
    if (e.c === cand.c && cmpWord(e, cand) < 0) break;
    pos--;
  }
  top.splice(pos, 0, cand);
  if (top.length > 10) top.length = 10;
}

for (let s = 0; s < cap; s++) {
  if (keys[s] !== 0) consider(counts[s], starts[s], lens[s], null);
}
for (const [w, c] of longMap) consider(c, -1, w.length, w);

mkdirSync(outDir, { recursive: true });
const out = top.map((e) => wordOf(e) + ' ' + e.c).join('\n');
writeFileSync(join(outDir, id + '.out'), top.length ? out + '\n' : '');


