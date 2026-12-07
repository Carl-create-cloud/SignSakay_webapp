/** Shared types for the comparison baselines (pure TypeScript, no DOM). */

export interface BaselinePattern {
  routeId: string;
  /** Alias already normalized over Σ (as produced by ν). */
  normalizedAlias: string;
}

/** Every baseline matcher returns the sorted, de-duplicated set of matched route IDs. */
export type Matcher = (input: string, patterns: readonly BaselinePattern[]) => string[];

/** Sorted, de-duplicated array helper. */
export function uniqueSorted(ids: Iterable<string>): string[] {
  return Array.from(new Set(ids)).sort();
}
