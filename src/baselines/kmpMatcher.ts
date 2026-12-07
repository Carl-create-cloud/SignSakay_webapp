/**
 * Baseline 2 — KMP (Knuth–Morris–Pratt) substring search, one pass per pattern.
 * Preprocess O(m) + scan O(n) per pattern  =>  O(k · (n + m)).
 */

import { type BaselinePattern, type Matcher, uniqueSorted } from './types';

function buildLps(pattern: string): number[] {
  const lps = new Array<number>(pattern.length).fill(0);
  let length = 0;
  for (let i = 1; i < pattern.length; ) {
    if (pattern[i] === pattern[length]) {
      lps[i++] = ++length;
    } else if (length > 0) {
      length = lps[length - 1];
    } else {
      lps[i++] = 0;
    }
  }
  return lps;
}

/** True when `pattern` occurs anywhere in `text`. */
export function kmpContains(text: string, pattern: string): boolean {
  const m = pattern.length;
  if (m === 0) return true;
  if (m > text.length) return false;

  const lps = buildLps(pattern);
  let i = 0;
  let j = 0;
  while (i < text.length) {
    if (text[i] === pattern[j]) {
      i++;
      j++;
      if (j === m) return true;
    } else if (j > 0) {
      j = lps[j - 1];
    } else {
      i++;
    }
  }
  return false;
}

export const kmpMatch: Matcher = (
  input: string,
  patterns: readonly BaselinePattern[],
): string[] => {
  const matched: string[] = [];
  for (const pattern of patterns) {
    if (pattern.normalizedAlias !== '' && kmpContains(input, pattern.normalizedAlias)) {
      matched.push(pattern.routeId);
    }
  }
  return uniqueSorted(matched);
};
