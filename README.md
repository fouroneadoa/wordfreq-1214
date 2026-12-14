# Fastest Top-10 Word Frequency Sprint

![make.fun competition](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)
![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/fouroneadoa/wordfreq-1214/rank.svg)
![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/fouroneadoa/wordfreq-1214/reward.svg)

Entry for the make.fun bounty
[u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/competitions/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636):
read the single input file, write the ten most frequent lowercase
words with their counts, highest count first, ties in ascending
lexicographic byte order (a prefix word before its extensions),
including the tie cut at 10th place. Node 22, standard library only.

## How it works

`main.ts` is a one-line `import './main.mjs';` (the form the rules
suggest) so Node skips type-stripping the whole program; measured
locally this saved roughly 10 ms of startup per run. `package.json`
declares `"type": "module"` to avoid the typeless-package reparse.

Two counting paths, chosen by sampling the first 4 KiB:

- **Very long average words (>20 letters):** native latin1
  `split(/[^a-z]+/)` + `Map`, keeping the best ten as it goes. Scan,
  hash and compare all run in C++ over few, long tokens.
- **Otherwise:** a byte scan encodes each word of up to 11 letters as
  an exact base-27 integer (digits 1..26, 27^11 < 2^53, unique across
  lengths). Words of ≤4 letters count in a direct-indexed array;
  5–11 letters in a custom open-addressing table keyed by the *full*
  encoding (never a bare hash, so hash-collision pairs stay distinct,
  and `constructor` is just a number); ≥12 letters in a second table
  keyed by a sampled hash but always verified with a full native byte
  comparison, so 3,000-letter words sharing a 2,999-letter prefix are
  counted exactly. Counts pack as `count*16+len` in `Uint32` slots —
  no 16-bit counter, counts past 131,074 are exact. Both tables grow
  and rehash before they can fill.

Top-10 selection first finds the 10th-highest count, then keeps only
the lexicographically smallest words tied at that count, comparing
base-27 digits (or native bytes for long words) without decoding;
only the final ten words are decoded. With fewer than ten distinct
words, all are written.

Input/output directories come from `MAKEFUN_INPUT_DIR` /
`MAKEFUN_OUTPUT_DIR` (falling back to `OUT_DIR`, then `/input` and
`/output`), so the same code runs under the grader and grade-local.

## Measured locally

In-process core time (median of 15, warm; this machine is noisy, so
read the ratios, not the absolutes), baseline A = latin1 split + Map
+ keep-best-ten, chosen = this entry's core:

| case | A (ms) | chosen (ms) |
| --- | ---: | ---: |
| kit practice (1.37 MB prose-like) | 56.7 | 58.1 median / 31.3 min |
| 38,400 distinct tied at count 3 | 42.1 | 39.6 |
| 430k words, 7 distinct, ≤3 letters | 70.3 | 18.0 |
| 88k distinct of 91k words | 42.4 | 27.0 |
| ~3.9 MB long-word families | 22.6 | 25.5 (adaptive split path in final) |
| 1.5 MB prose-like, 20k distinct | 55.5 | 23.6 |

A numeric-`Map` variant and a string-`Map` byte-scan variant were
also measured and lost overall (decode-all selection and per-word
string slicing respectively). Correctness was checked against an
independent regex+sort reference on the kit examples plus edge cases:
tie at 10th, `constructor`, 3,000-letter shared-prefix words, count
131,074, CRLF/lone-CR/tab whitespace runs, no leading/trailing
whitespace, prefix ordering, fewer than ten distinct, 11/12-letter
boundary, and a 5,000-way tie — all byte-identical, and two runs
produce byte-identical output.
