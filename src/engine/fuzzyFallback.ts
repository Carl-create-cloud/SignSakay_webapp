/**
 * SignSakay — Fuzzy fallback scorer (pure TypeScript, no DOM).
 *
 * Invoked ONLY when the Moore FST rejects with reason 'NO_MATCH'.
 * Combines normalized Levenshtein similarity with Jaro-Winkler similarity
 * and returns the top-N closest aliases for the active (stop, direction).
 */

import { normalizeSignboard } from './parser';

export interface FuzzyCandidate {
  routeId: string;
  /** Alias as given in the dataset. */
  alias: string;
  /** Alias after ν (already normalized when sourced from CompiledPattern). */
  normalizedAlias: string;
}

export interface FuzzySuggestion {
  routeId: string;
  alias: string;
  normalizedAlias: string;
  /** Blended score in [0, 1]; higher is closer. */
  score: number;
  levenshteinDistance: number;
  levenshteinSimilarity: number;
  jaroWinkler: number;
}

/** Classic iterative Levenshtein edit distance (insert / delete / substitute). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[b.length];
}

/** Jaro similarity in [0, 1]. */
export function jaro(a: string, b: string): number {
  if (a === b) return 1;
  const la = a.length;
  const lb = b.length;
  if (la === 0 || lb === 0) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const aMatched = new Array<boolean>(la).fill(false);
  const bMatched = new Array<boolean>(lb).fill(false);

  let matches = 0;
  for (let i = 0; i < la; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, lb);
    for (let j = start; j < end; j++) {
      if (bMatched[j] || a[i] !== b[j]) continue;
      aMatched[i] = true;
      bMatched[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < la; i++) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  return (
    (matches / la + matches / lb + (matches - transpositions / 2) / matches) / 3
  );
}

/** Jaro-Winkler similarity in [0, 1] with a common-prefix boost (p = 0.1, max 4 chars). */
export function jaroWinkler(a: string, b: string): number {
  const base = jaro(a, b);
  if (base < 0.7) return base;

  let prefix = 0;
  const maxPrefix = Math.min(4, a.length, b.length);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix++;
  return base + prefix * 0.1 * (1 - base);
}

/** 1 - normalized edit distance, in [0, 1]. */
export function levenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

/**
 * Rank the active aliases against a rejected input.
 * `input` may be raw or already-normalized; it is normalized defensively here.
 */
export function fuzzyFallback(
  input: string,
  candidates: readonly FuzzyCandidate[],
  topN = 3,
): FuzzySuggestion[] {
  const needle = normalizeSignboard(input).normalized;
  if (needle === '' || candidates.length === 0) return [];

  const scored: FuzzySuggestion[] = [];
  for (const candidate of candidates) {
    const target = candidate.normalizedAlias || normalizeSignboard(candidate.alias).normalized;
    if (target === '') continue;
    const distance = levenshtein(needle, target);
    const levSim = levenshteinSimilarity(needle, target);
    const jw = jaroWinkler(needle, target);
    scored.push({
      routeId: candidate.routeId,
      alias: candidate.alias,
      normalizedAlias: target,
      score: 0.5 * levSim + 0.5 * jw,
      levenshteinDistance: distance,
      levenshteinSimilarity: levSim,
      jaroWinkler: jw,
    });
  }

  scored.sort((x, y) => {
    if (y.score !== x.score) return y.score - x.score;
    if (x.levenshteinDistance !== y.levenshteinDistance) {
      return x.levenshteinDistance - y.levenshteinDistance;
    }
    return x.alias.localeCompare(y.alias);
  });

  return scored.slice(0, Math.max(0, topN));
}
