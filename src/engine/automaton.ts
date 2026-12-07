/**
 * SignSakay — Runtime Moore FST verifier (pure TypeScript, no DOM).
 *
 * Substring multi-pattern recognition via the union of visited Moore state
 * outputs:  O_total = ⋃ λ(qᵢ)  for i = 1..n.
 *
 *   |O_total| === 1 -> ACCEPT (UNIQUE_MATCH)
 *   |O_total|  >  1 -> REJECT (AMBIGUOUS_ROUTE)
 *   |O_total| === 0 -> REJECT (NO_MATCH)  -> fuzzy fallback
 */

import { type CompiledStopAutomaton, getTransition, stateName } from './compiler';
import { normalizeSignboard } from './parser';
import { fuzzyFallback, type FuzzySuggestion } from './fuzzyFallback';

export type VerdictStatus = 'ACCEPT' | 'REJECT';
export type DecisionReason =
  | 'UNIQUE_MATCH'
  | 'AMBIGUOUS_ROUTE'
  | 'NO_MATCH'
  | 'EMPTY_INPUT';

export interface TraversalStep {
  /** 1-based position of the consumed character. */
  stepIndex: number;
  char: string;
  fromState: number;
  toState: number;
  fromStateName: string;
  toStateName: string;
  /** True when δ(q, c) was resolved via a failure link rather than a Trie edge. */
  failureJumpUsed: boolean;
  /** λ(toState). */
  stateOutput: string[];
}

export interface VerificationResult {
  status: VerdictStatus;
  reason: DecisionReason;
  rawInput: string;
  normalizedInput: string;
  removedChars: string[];
  /** Sorted union O_total of every visited state output. */
  matchedRoutes: string[];
  finalState: number;
  finalStateName: string;
  traversalPath: TraversalStep[];
  /** Number of steps that required a failure-link jump. */
  failureJumps: number;
  /** Populated only on REJECT (NO_MATCH). */
  fuzzySuggestions: FuzzySuggestion[];
  stats: {
    inputLength: number;
    visitedStates: number;
  };
}

export function verifySignboard(
  automaton: CompiledStopAutomaton,
  rawInput: string,
): VerificationResult {
  const { normalized, removedChars } = normalizeSignboard(rawInput);

  if (normalized === '') {
    return {
      status: 'REJECT',
      reason: 'EMPTY_INPUT',
      rawInput,
      normalizedInput: normalized,
      removedChars,
      matchedRoutes: [],
      finalState: automaton.startState,
      finalStateName: stateName(automaton, automaton.startState),
      traversalPath: [],
      failureJumps: 0,
      fuzzySuggestions: [],
      stats: { inputLength: 0, visitedStates: 0 },
    };
  }

  const traversalPath: TraversalStep[] = [];
  const total = new Set<string>();
  let q = automaton.startState;
  let failureJumps = 0;

  let stepIndex = 0;
  for (const char of normalized) {
    stepIndex++;
    const fromState = q;
    const toState = getTransition(automaton, fromState, char);
    const trieTarget = automaton.states[fromState].trieChildren[char];
    const failureJumpUsed = trieTarget !== toState;
    if (failureJumpUsed) failureJumps++;

    const stateOutput = automaton.states[toState].output;
    for (const routeId of stateOutput) total.add(routeId);

    traversalPath.push({
      stepIndex,
      char,
      fromState,
      toState,
      fromStateName: stateName(automaton, fromState),
      toStateName: stateName(automaton, toState),
      failureJumpUsed,
      stateOutput,
    });

    q = toState;
  }

  const matchedRoutes = Array.from(total).sort();

  let status: VerdictStatus;
  let reason: DecisionReason;
  let fuzzySuggestions: FuzzySuggestion[] = [];

  if (matchedRoutes.length === 1) {
    status = 'ACCEPT';
    reason = 'UNIQUE_MATCH';
  } else if (matchedRoutes.length > 1) {
    status = 'REJECT';
    reason = 'AMBIGUOUS_ROUTE';
  } else {
    status = 'REJECT';
    reason = 'NO_MATCH';
    fuzzySuggestions = fuzzyFallback(normalized, automaton.patterns, 3);
  }

  return {
    status,
    reason,
    rawInput,
    normalizedInput: normalized,
    removedChars,
    matchedRoutes,
    finalState: q,
    finalStateName: stateName(automaton, q),
    traversalPath,
    failureJumps,
    fuzzySuggestions,
    stats: { inputLength: normalized.length, visitedStates: traversalPath.length },
  };
}
