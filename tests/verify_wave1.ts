// Run: npx tsx tests/verify_wave1.ts
import { normalizeSignboard } from '../src/engine/parser';
import { compileStopAutomaton, getTransition, stateName, type RouteAliasEntry } from '../src/engine/compiler';

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + JSON.stringify(detail)}`);
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- parser ----------
check('ν basic', eq(normalizeSignboard('  MCU  '), { normalized: 'mcu', removedChars: [] }));
check('ν strips + collapses', eq(normalizeSignboard('MONUMENTO - SM  STA. MESA\tVIA ESPAÑA!'),
  { normalized: 'monumento - sm sta mesa via espaa', removedChars: ['.', 'Ñ', '!'] }),
  normalizeSignboard('MONUMENTO - SM  STA. MESA\tVIA ESPAÑA!'));

// ---------- compiler ----------
const entries: RouteAliasEntry[] = [
  { routeId: 'R1', alias: 'MCU' },
  { routeId: 'R2', alias: 'LETRE' },
  { routeId: 'R1', alias: 'AVENIDA' },
  { routeId: 'R2', alias: 'AVENIDA' },                       // shared -> ambiguity
  { routeId: 'R3', alias: 'MESA' },                          // suffix of next alias
  { routeId: 'R4', alias: 'SM STA. MESA' },
  { routeId: 'R9', alias: 'BACLARAN', direction: 'SOUTHBOUND' }, // must be filtered out below
];
const a = compileStopAutomaton('STOP_01', 'NORTHBOUND', entries);

const run = (text: string) => {
  const { normalized } = normalizeSignboard(text);
  let q = a.startState;
  for (const ch of normalized) q = getTransition(a, q, ch);
  const s = a.states[q];
  return { q: stateName(a, q), exact: s.exactRoutes, output: s.output, wholeString: s.depth === normalized.length };
};

check('MCU -> R1 exact', eq(run('MCU').exact, ['R1']) && run('MCU').wholeString, run('MCU'));
check('LETRE -> R2 exact', eq(run('LETRE').exact, ['R2']) && run('LETRE').wholeString, run('LETRE'));
check('AVENIDA -> {R1,R2} (|O|>1)', eq(run('AVENIDA').output, ['R1', 'R2']), run('AVENIDA'));
check('prefix "mc" is not accepting', run('MC').output.length === 0, run('MC'));
check('gibberish -> no output', run('ZZZ').output.length === 0, run('ZZZ'));
check('"xmcu": suffix output R1 but NOT whole-string', eq(run('xmcu').output, ['R1']) && !run('xmcu').wholeString, run('xmcu'));
check('suffix merge: "sm sta mesa" O(q)={R3,R4}, exact={R4}', eq(run('SM STA MESA').output, ['R3', 'R4']) && eq(run('SM STA MESA').exact, ['R4']), run('SM STA MESA'));
check('direction filter drops R9', !a.routeIds.includes('R9') && a.stats.patternCount === 6, a.stats);
check('q_null absorbing + out-of-Σ -> q_null', getTransition(a, a.nullState, 'a') === a.nullState && getTransition(a, 0, '#') === a.nullState);
check('δ total: every entry is a valid state id', a.transitions.every((t) => t >= 0 && t < a.states.length));

console.log(`\n|Q|=${a.stats.stateCount} (trie ${a.stats.trieStateCount} + q_null), patterns=${a.stats.patternCount}`);
process.exit(failed ? 1 : 0);