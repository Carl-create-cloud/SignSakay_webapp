/**
 * SignSakay — Dynamic Stop-Specific DFA Compiler
 * Pure TypeScript. No DOM / browser dependencies.
 *
 * Builds the Moore machine  M = (Q, Σ, Δ, δ, λ, q0)  for one (stop, direction):
 *   1) prefix Trie of the valid route aliases           -> Q, q0
 *   2) BFS failure links f(q) + complete δ: Q × Σ -> Q  -> O(n) scan, no backtracking
 *   3) suffix-output merging during BFS                 -> λ(q) = O(q)
 * plus an explicit trap state q_null (absorbing; also the target for symbols outside Σ).
 */

import { SIGMA, normalizeSignboard } from './parser';

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export interface RouteAliasEntry {
  /** e.g. "R1" */
  routeId: string;
  /** Raw signboard alias, e.g. "MONUMENTO - SM STA. MESA VIA ESPANA". Normalized by ν at compile time. */
  alias: string;
  /** Restrict to one stop. Omitted = applies to every stop. */
  stopId?: string;
  /** Restrict to one travel direction (e.g. "NORTHBOUND"). Omitted = applies to every direction. */
  direction?: string;
}

export interface CompiledPattern {
  routeId: string;
  /** Alias as given in the data. */
  alias: string;
  /** Alias after ν; this is the string actually inserted into the Trie. */
  normalizedAlias: string;
}

export interface MooreDFAState {
  id: number;
  /** Prefix string this state represents ('' for q0; '' for q_null as well, see isNull). */
  label: string;
  /** Length of `label`; -1 for q_null so "depth === input length" can never hold there. */
  depth: number;
  parent: number | null;
  /** Symbol on the Trie edge parent -> this state. */
  viaChar: string | null;
  /** BFS failure link f(q). q0 -> q0, q_null -> q_null. */
  failure: number;
  /** Trie success edges only (before failure completion). Lets the runtime detect failure jumps. */
  trieChildren: Record<string, number>;
  /** Routes whose normalized alias is EXACTLY `label` (whole-string matches). Sorted. */
  exactRoutes: string[];
  /** λ(q) = O(q): exactRoutes ∪ O(f(q)), i.e. every alias that is a suffix of `label`. Sorted. */
  output: string[];
  /** output.length > 0 */
  isAccepting: boolean;
  /** True only for the trap state q_null. */
  isNull: boolean;
}

export interface CompiledStopAutomaton {
  stopId: string;
  direction: string;
  /** Σ in column order of `transitions`. */
  alphabet: string;
  /** q0 */
  startState: number;
  /** q_null */
  nullState: number;
  /** Q, indexed by state id. */
  states: MooreDFAState[];
  /** Flat δ table: δ(q, c) = transitions[q * alphabet.length + alphabet.indexOf(c)]. Plain number[] => JSON-safe. */
  transitions: number[];
  /** Patterns that were actually compiled (after filtering, normalizing, de-duplicating). */
  patterns: CompiledPattern[];
  /** Distinct route IDs in this automaton, sorted. */
  routeIds: string[];
  stats: {
    /** |Q| including q0 and q_null. */
    stateCount: number;
    /** Trie states including q0 (excludes q_null). */
    trieStateCount: number;
    patternCount: number;
    maxDepth: number;
    /** Entries for this stop/direction whose alias normalized to '' and were skipped. */
    skippedEmptyAliases: number;
  };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Sorted, de-duplicated union of two string arrays. */
function sortedUnion(a: readonly string[], b: readonly string[]): string[] {
  return Array.from(new Set([...a, ...b])).sort();
}

function makeState(id: number, label: string, parent: number | null, viaChar: string | null): MooreDFAState {
  return {
    id,
    label,
    depth: label.length,
    parent,
    viaChar,
    failure: 0,
    trieChildren: {},
    exactRoutes: [],
    output: [],
    isAccepting: false,
    isNull: false,
  };
}

/** Display name of a state: "q0", "q7", "q_null". */
export function stateName(a: CompiledStopAutomaton, q: number): string {
  return q === a.nullState ? 'q_null' : `q${q}`;
}

/**
 * δ(q, ch). Any symbol outside Σ sends the machine to q_null.
 * O(1): one indexOf over a 39-char constant string is bounded work; the runtime may cache a char->column map.
 */
export function getTransition(a: CompiledStopAutomaton, q: number, ch: string): number {
  const col = a.alphabet.indexOf(ch);
  if (col < 0 || ch.length !== 1) return a.nullState;
  return a.transitions[q * a.alphabet.length + col];
}

/* ------------------------------------------------------------------ */
/* Compiler                                                            */
/* ------------------------------------------------------------------ */

export function compileStopAutomaton(
  stopId: string,
  direction: string,
  entries: RouteAliasEntry[],
): CompiledStopAutomaton {
  const K = SIGMA.length;

  /* ---- 0. Select + normalize + de-duplicate the aliases for this stop/direction ---- */
  const patterns: CompiledPattern[] = [];
  const seen = new Set<string>();
  let skippedEmptyAliases = 0;

  for (const e of entries) {
    if (e.stopId !== undefined && e.stopId !== stopId) continue;
    if (e.direction !== undefined && e.direction !== direction) continue;

    const normalizedAlias = normalizeSignboard(e.alias).normalized;
    if (normalizedAlias === '') {
      skippedEmptyAliases++;
      continue;
    }
    const key = `${e.routeId}\u0000${normalizedAlias}`;
    if (seen.has(key)) continue;
    seen.add(key);
    patterns.push({ routeId: e.routeId, alias: e.alias, normalizedAlias });
  }

  /* ---- 1. Prefix Trie ---- */
  const states: MooreDFAState[] = [makeState(0, '', null, null)]; // q0 = ε

  for (const p of patterns) {
    let q = 0;
    for (const ch of p.normalizedAlias) {
      let next = states[q].trieChildren[ch];
      if (next === undefined) {
        next = states.length;
        states.push(makeState(next, states[q].label + ch, q, ch));
        states[q].trieChildren[ch] = next;
      }
      q = next;
    }
    states[q].exactRoutes = sortedUnion(states[q].exactRoutes, [p.routeId]);
  }

  const trieStateCount = states.length;

  /* ---- 2. Explicit trap state q_null (absorbing, never accepting) ---- */
  const nullState = states.length;
  const nullNode = makeState(nullState, '', null, null);
  nullNode.depth = -1;
  nullNode.failure = nullState;
  nullNode.isNull = true;
  states.push(nullNode);

  /* ---- 3. BFS: failure links, complete δ, suffix-output merge ---- */
  const transitions: number[] = new Array(states.length * K).fill(nullState);

  // q0: success edges, otherwise self-loop. Depth-1 states fail to q0.
  const queue: number[] = [];
  const root = states[0];
  root.failure = 0;
  root.output = [...root.exactRoutes]; // empty: aliases are non-empty
  for (let c = 0; c < K; c++) {
    const v = root.trieChildren[SIGMA[c]];
    if (v === undefined) {
      transitions[c] = 0;
    } else {
      transitions[c] = v;
      states[v].failure = 0;
      states[v].output = [...states[v].exactRoutes];
      queue.push(v);
    }
  }

  // Standard BFS. f(u) is strictly shallower than u, so δ(f(u), ·) and O(f(·)) are already final.
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    const fu = states[u].failure;
    for (let c = 0; c < K; c++) {
      const v = states[u].trieChildren[SIGMA[c]];
      if (v === undefined) {
        transitions[u * K + c] = transitions[fu * K + c]; // borrow the failure state's transition
      } else {
        const fv = transitions[fu * K + c]; // f(v) = δ(f(u), c)
        states[v].failure = fv;
        states[v].output = sortedUnion(states[v].exactRoutes, states[fv].output); // λ(v) = own ∪ O(f(v))
        transitions[u * K + c] = v;
        queue.push(v);
      }
    }
  }

  // q_null is absorbing (its row was pre-filled with nullState).

  for (const s of states) s.isAccepting = !s.isNull && s.output.length > 0;

  /* ---- 4. Package ---- */
  const routeIds = Array.from(new Set(patterns.map((p) => p.routeId))).sort();
  let maxDepth = 0;
  for (const s of states) if (s.depth > maxDepth) maxDepth = s.depth;

  return {
    stopId,
    direction,
    alphabet: SIGMA,
    startState: 0,
    nullState,
    states,
    transitions,
    patterns,
    routeIds,
    stats: {
      stateCount: states.length,
      trieStateCount,
      patternCount: patterns.length,
      maxDepth,
      skippedEmptyAliases,
    },
  };
}