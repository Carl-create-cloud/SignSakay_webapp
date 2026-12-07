/**
 * Baseline 1 — Naive substring scan.
 * For every pattern, scan the whole input with String#includes.
 * Worst case O(n · m · k) over input length n, pattern length m, pattern count k.
 */

import { type BaselinePattern, type Matcher, uniqueSorted } from './types';

export const naiveMatch: Matcher = (
  input: string,
  patterns: readonly BaselinePattern[],
): string[] => {
  const matched: string[] = [];
  for (const pattern of patterns) {
    if (pattern.normalizedAlias !== '' && input.includes(pattern.normalizedAlias)) {
      matched.push(pattern.routeId);
    }
  }
  return uniqueSorted(matched);
};
