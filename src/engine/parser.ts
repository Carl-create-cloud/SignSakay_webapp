/**
 * SignSakay — Signboard Parser / Normalizer (ν)
 * Pure TypeScript. No DOM / browser dependencies.
 *
 * Σ (input alphabet) = a–z, 0–9, single space, '-' and '/'  (39 symbols)
 */

/** Σ as an ordered string. The index of a symbol in this string is its column in δ. */
export const SIGMA = 'abcdefghijklmnopqrstuvwxyz0123456789 -/';

const SIGMA_SET: ReadonlySet<string> = new Set(SIGMA);

export interface NormalizationResult {
  /** Text over Σ only: lowercase, trimmed, single-spaced. */
  normalized: string;
  /** Original characters that were stripped for being outside Σ (in input order, duplicates kept). */
  removedChars: string[];
}

/** True when `ch` is exactly one symbol of Σ. */
export function isInSigma(ch: string): boolean {
  return SIGMA_SET.has(ch);
}

/**
 * ν: raw user input -> normalized text over Σ.
 *  1) lowercase
 *  2) any whitespace (space, tab, newline, NBSP, ...) becomes a single ' '
 *  3) any other character outside Σ is stripped and recorded in `removedChars`
 *  4) consecutive spaces collapse to one; leading/trailing spaces are trimmed
 *
 * Stripping happens BEFORE collapsing, so "A . B" -> "a b" and "STA.MESA" -> "stamesa".
 */
export function normalizeSignboard(raw: string): NormalizationResult {
  const removedChars: string[] = [];
  let out = '';

  // for...of iterates by code point, so astral characters are recorded as one unit.
  for (const original of raw) {
    const lower = original.toLowerCase();

    if (/^\s+$/.test(lower)) {
      out += ' ';
      continue;
    }

    let allInSigma = true;
    for (const c of lower) {
      if (!SIGMA_SET.has(c)) {
        allInSigma = false;
        break;
      }
    }

    if (allInSigma) out += lower;
    else removedChars.push(original);
  }

  return { normalized: out.replace(/ {2,}/g, ' ').trim(), removedChars };
}