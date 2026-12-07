// Run: npx tsx tests/verify_wave2.ts
import seed from '../data/seed_corridor.json';
import {
  type CorridorDataset,
  type Direction,
  toRouteAliasEntries,
  validateCorridorDataset,
} from '../data/schema';
import { compileStopAutomaton, getTransition, type CompiledStopAutomaton } from '../src/engine/compiler';
import { verifySignboard } from '../src/engine/automaton';

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + JSON.stringify(detail)}`);
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const dataset = seed as unknown as CorridorDataset;
const entries = toRouteAliasEntries(dataset);

const cache = new Map<string, CompiledStopAutomaton>();
const automatonFor = (stopId: string, direction: Direction): CompiledStopAutomaton => {
  const key = `${stopId}|${direction}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const built = compileStopAutomaton(stopId, direction, entries);
  cache.set(key, built);
  return built;
};

// ---------- dataset integrity ----------
const problems = validateCorridorDataset(dataset);
check('dataset validates', problems.length === 0, problems);
check('>= 8 stops', dataset.stops.length >= 8, dataset.stops.length);
check('routes R1–R6 present', ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'].every((r) => dataset.routes.some((x) => x.id === r)));
check('45–60 aliases', dataset.aliases.length >= 45 && dataset.aliases.length <= 60, dataset.aliases.length);
check('every stop has landmarks', dataset.stops.every((s) => s.landmarks.length > 0));

// ---------- T1: valid exact alias ----------
const t1 = verifySignboard(automatonFor('monumento', 'NORTHBOUND'), 'MCU');
check(
  'T1 MCU @ Monumento NORTHBOUND -> ACCEPT {R1} UNIQUE_MATCH',
  t1.status === 'ACCEPT' && t1.reason === 'UNIQUE_MATCH' && eq(t1.matchedRoutes, ['R1']),
  t1,
);

// ---------- T2: full signboard substring ----------
const t2 = verifySignboard(
  automatonFor('monumento', 'NORTHBOUND'),
  'MONUMENTO - SM STA. MESA VIA ESPANA',
);
check(
  'T2 full placard -> ACCEPT {R3} (ν strips ".")',
  t2.status === 'ACCEPT' &&
    t2.reason === 'UNIQUE_MATCH' &&
    eq(t2.matchedRoutes, ['R3']) &&
    t2.normalizedInput === 'monumento - sm sta mesa via espana' &&
    eq(t2.removedChars, ['.']),
  t2,
);

// ---------- T3: ambiguous substring ----------
const t3 = verifySignboard(automatonFor('doroteo-jose', 'NORTHBOUND'), 'AVENIDA');
check(
  'T3 AVENIDA @ Avenida NORTHBOUND -> REJECT {R1,R2} AMBIGUOUS_ROUTE',
  t3.status === 'REJECT' &&
    t3.reason === 'AMBIGUOUS_ROUTE' &&
    eq(t3.matchedRoutes, ['R1', 'R2']),
  t3,
);

// ---------- T4: typographical error -> fuzzy fallback ----------
const t4 = verifySignboard(automatonFor('fifth-avenue', 'NORTHBOUND'), 'MONUMETO');
check(
  'T4 MONUMETO -> REJECT NO_MATCH + fuzzy suggests "monumento"',
  t4.status === 'REJECT' &&
    t4.reason === 'NO_MATCH' &&
    t4.matchedRoutes.length === 0 &&
    t4.fuzzySuggestions.length > 0 &&
    t4.fuzzySuggestions[0].normalizedAlias === 'monumento' &&
    t4.fuzzySuggestions[0].routeId === 'R1',
  t4,
);

// ---------- T5: invalid / gibberish ----------
const t5 = verifySignboard(automatonFor('monumento', 'SOUTHBOUND'), 'XYZ123');
check(
  'T5 XYZ123 -> REJECT NO_MATCH, O_total empty',
  t5.status === 'REJECT' && t5.reason === 'NO_MATCH' && t5.matchedRoutes.length === 0,
  t5,
);
check(
  'T5b out-of-Σ symbol maps to q_null',
  getTransition(automatonFor('monumento', 'SOUTHBOUND'), 0, '#') ===
    automatonFor('monumento', 'SOUTHBOUND').nullState,
);

// ---------- T6: wrong direction ----------
const wrong = verifySignboard(automatonFor('blumentritt', 'NORTHBOUND'), 'LETRE');
const right = verifySignboard(automatonFor('blumentritt', 'SOUTHBOUND'), 'LETRE');
check(
  'T6 LETRE @ Blumentritt NORTHBOUND -> REJECT NO_MATCH',
  wrong.status === 'REJECT' && wrong.reason === 'NO_MATCH',
  wrong,
);
check(
  'T6b LETRE @ Blumentritt SOUTHBOUND -> ACCEPT {R2}',
  right.status === 'ACCEPT' && eq(right.matchedRoutes, ['R2']),
  right,
);

// ---------- edge: empty input ----------
const empty = verifySignboard(automatonFor('monumento', 'NORTHBOUND'), '   ');
check(
  'EMPTY_INPUT -> REJECT EMPTY_INPUT',
  empty.status === 'REJECT' && empty.reason === 'EMPTY_INPUT' && empty.traversalPath.length === 0,
  empty,
);

// ---------- trace shape ----------
const trace = verifySignboard(automatonFor('monumento', 'NORTHBOUND'), 'MCU');
check(
  'trace records 3 steps with final state + outputs',
  trace.traversalPath.length === 3 &&
    trace.traversalPath[2].stateOutput.includes('R1') &&
    trace.finalStateName === 'q3',
  trace.traversalPath,
);

console.log(
  `\nT1..T6 summary: ${failed === 0 ? 'ALL PASS' : failed + ' FAILED'} | stops=${dataset.stops.length} routes=${dataset.routes.length} aliases=${dataset.aliases.length}`,
);
process.exit(failed ? 1 : 0);
