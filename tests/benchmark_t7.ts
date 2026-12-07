// Run: npx tsx tests/benchmark_t7.ts
//
// T7 — scalability benchmark for pattern counts k = 10, 50, 100, 250, 500.
// Compares the Aho-Corasick Moore FST against Naive, KMP, and Trie-only
// substring matchers on the same synthetic signboard corpus.

import { SIGMA, normalizeSignboard } from '../src/engine/parser';
import {
  compileStopAutomaton,
  getTransition,
  type CompiledStopAutomaton,
  type RouteAliasEntry,
} from '../src/engine/compiler';
import { type BaselinePattern } from '../src/baselines/types';
import { naiveMatch } from '../src/baselines/naiveMatcher';
import { kmpMatch } from '../src/baselines/kmpMatcher';
import { compileTrie, trieMatchCompiled } from '../src/baselines/trieMatcher';

const LETTERS = SIGMA.replace(/[^a-z]/g, '');

/** Deterministic PRNG so benchmark runs are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePatterns(k: number, rand: () => number): BaselinePattern[] {
  const seen = new Set<string>();
  const patterns: BaselinePattern[] = [];
  let route = 1;
  while (patterns.length < k) {
    const len = 8 + Math.floor(rand() * 13); // 8..20
    let s = LETTERS[Math.floor(rand() * LETTERS.length)];
    for (let i = 1; i < len; i++) {
      s += rand() < 0.18 ? ' ' : LETTERS[Math.floor(rand() * LETTERS.length)];
    }
    // Canonicalize through ν so the synthetic corpus matches what the FST compiles
    // (single-spaced, trimmed) and all four matchers see identical patterns.
    s = normalizeSignboard(s).normalized;
    if (s === '' || seen.has(s)) continue;
    seen.add(s);
    patterns.push({ routeId: `R${route++}`, normalizedAlias: s });
  }
  return patterns;
}

function makeInput(length: number, patterns: readonly BaselinePattern[], rand: () => number): string {
  const chars = new Array<string>(length);
  for (let i = 0; i < length; i++) {
    chars[i] = rand() < 0.2 ? ' ' : LETTERS[Math.floor(rand() * LETTERS.length)];
  }
  // Splice a handful of real patterns so every matcher has something to find.
  const inject = Math.min(5, patterns.length);
  for (let n = 0; n < inject; n++) {
    const p = patterns[Math.floor(rand() * patterns.length)].normalizedAlias;
    const at = Math.floor(rand() * Math.max(1, length - p.length));
    for (let i = 0; i < p.length && at + i < length; i++) chars[at + i] = p[i];
  }
  return chars.join('');
}

function acMatch(input: string, automaton: CompiledStopAutomaton): string[] {
  const total = new Set<string>();
  let q = automaton.startState;
  for (const ch of input) {
    q = getTransition(automaton, q, ch);
    for (const routeId of automaton.states[q].output) total.add(routeId);
  }
  return Array.from(total).sort();
}

function measureAvg(fn: () => void, reps: number): number {
  for (let i = 0; i < 2; i++) fn(); // warm-up
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) fn();
  return (performance.now() - t0) / reps;
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const REPS = 40;
const INPUT_LEN = 1200;
const KS = [10, 50, 100, 250, 500];

interface Row {
  k: number;
  acCompile: number;
  acSearch: number;
  naive: number;
  kmp: number;
  trie: number;
  states: number;
  transitionCells: number;
  trieNodes: number;
}

const rows: Row[] = [];
let parityFailed = 0;

for (const k of KS) {
  const rand = mulberry32(0x5eed + k);
  const patterns = makePatterns(k, rand);
  const input = makeInput(INPUT_LEN, patterns, rand);

  const entries: RouteAliasEntry[] = patterns.map((p) => ({
    routeId: p.routeId,
    alias: p.normalizedAlias,
    stopId: 'BENCH',
    direction: 'NORTHBOUND',
  }));

  let automaton!: CompiledStopAutomaton;
  const acCompile = measureAvg(() => {
    automaton = compileStopAutomaton('BENCH', 'NORTHBOUND', entries);
  }, Math.max(5, Math.floor(REPS / 4)));

  const trie = compileTrie(patterns);

  const acSearch = measureAvg(() => void acMatch(input, automaton), REPS);
  const naive = measureAvg(() => void naiveMatch(input, patterns), REPS);
  const kmp = measureAvg(() => void kmpMatch(input, patterns), REPS);
  const trieTime = measureAvg(() => void trieMatchCompiled(input, trie), REPS);

  // Parity: all four approaches must agree on the matched route set.
  const acSet = acMatch(input, automaton);
  const naiveSet = naiveMatch(input, patterns);
  const kmpSet = kmpMatch(input, patterns);
  const trieSet = trieMatchCompiled(input, trie);
  if (!eq(acSet, naiveSet) || !eq(acSet, kmpSet) || !eq(acSet, trieSet)) {
    parityFailed++;
    console.log(`PARITY FAIL at k=${k}`);
    console.log('  AC   ', acSet.slice(0, 8), `(${acSet.length})`);
    console.log('  Naive', naiveSet.slice(0, 8), `(${naiveSet.length})`);
    console.log('  KMP  ', kmpSet.slice(0, 8), `(${kmpSet.length})`);
    console.log('  Trie ', trieSet.slice(0, 8), `(${trieSet.length})`);
  }

  rows.push({
    k,
    acCompile,
    acSearch,
    naive,
    kmp,
    trie: trieTime,
    states: automaton.stats.stateCount,
    transitionCells: automaton.states.length * automaton.alphabet.length,
    trieNodes: trie.nodes.length,
  });
}

const f = (x: number) => x.toFixed(3).padStart(9);
console.log('\nT7 — average per-call time (ms), input n=' + INPUT_LEN + ', reps=' + REPS + '\n');
console.log(
  '   k | AC compile | AC search |    Naive |      KMP |     Trie |  |Q| | δ cells | trie nodes',
);
console.log(
  '-----+------------+-----------+----------+----------+----------+------+---------+-----------',
);
for (const r of rows) {
  console.log(
    String(r.k).padStart(4) +
      ' |' +
      f(r.acCompile) +
      ' |' +
      f(r.acSearch) +
      ' |' +
      f(r.naive) +
      ' |' +
      f(r.kmp) +
      ' |' +
      f(r.trie) +
      ' |' +
      String(r.states).padStart(4) +
      ' |' +
      String(r.transitionCells).padStart(7) +
      ' |' +
      String(r.trieNodes).padStart(9),
  );
}

const base = rows[0];
const last = rows[rows.length - 1];
console.log(
  `\nScaling k=${base.k} -> ${last.k} (${last.k / base.k}x patterns): ` +
    `AC search ${(last.acSearch / base.acSearch).toFixed(2)}x, ` +
    `Naive ${(last.naive / base.naive).toFixed(2)}x, ` +
    `KMP ${(last.kmp / base.kmp).toFixed(2)}x, ` +
    `Trie ${(last.trie / base.trie).toFixed(2)}x.`,
);
console.log(
  `Parity across AC/Naive/KMP/Trie: ${parityFailed === 0 ? 'ALL PASS' : parityFailed + ' FAILED'}`,
);
process.exit(parityFailed ? 1 : 0);
