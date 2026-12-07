/**
 * SignSakay — mobile-first PWA UI.
 * Thin view layer: all automata logic lives in src/engine/* (zero DOM there).
 */

import seed from '../../data/seed_corridor.json';
import {
  type CorridorDataset,
  type Direction,
  type Stop,
  toRouteAliasEntries,
  validateCorridorDataset,
} from '../../data/schema';
import { compileStopAutomaton, type CompiledStopAutomaton } from '../engine/compiler';
import { normalizeSignboard } from '../engine/parser';
import { verifySignboard, type VerificationResult } from '../engine/automaton';

const REASON_LABEL: Record<VerificationResult['reason'], string> = {
  UNIQUE_MATCH: 'Unique match',
  AMBIGUOUS_ROUTE: 'Ambiguous route',
  NO_MATCH: 'No match',
  EMPTY_INPUT: 'Empty input',
};

const EXAMPLES: ReadonlyArray<{ label: string; stopId: string; direction: Direction; text: string }> = [
  { label: 'MCU', stopId: 'monumento', direction: 'NORTHBOUND', text: 'MCU' },
  { label: 'Full placard', stopId: 'monumento', direction: 'NORTHBOUND', text: 'MONUMENTO - SM STA. MESA VIA ESPANA' },
  { label: 'AVENIDA (ambiguous)', stopId: 'doroteo-jose', direction: 'NORTHBOUND', text: 'AVENIDA' },
  { label: 'MONUMETO (typo)', stopId: 'fifth-avenue', direction: 'NORTHBOUND', text: 'MONUMETO' },
  { label: 'XYZ123 (gibberish)', stopId: 'monumento', direction: 'SOUTHBOUND', text: 'XYZ123' },
  { label: 'LETRE (wrong direction)', stopId: 'blumentritt', direction: 'NORTHBOUND', text: 'LETRE' },
];

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function displayChar(ch: string): string {
  if (ch === ' ') return '␣';
  return ch;
}

interface UiState {
  stopId: string;
  direction: Direction;
  input: string;
  result: VerificationResult | null;
}

export function mountApp(root: HTMLElement): void {
  const dataset = seed as unknown as CorridorDataset;
  const problems = validateCorridorDataset(dataset);
  const entries = toRouteAliasEntries(dataset);
  const stops: Stop[] = [...dataset.stops].sort((a, b) => a.order - b.order);
  const routeById = new Map(dataset.routes.map((r) => [r.id, r]));
  const automatonCache = new Map<string, CompiledStopAutomaton>();

  const state: UiState = {
    stopId: stops[0].id,
    direction: 'NORTHBOUND',
    input: '',
    result: null,
  };

  function automatonFor(stopId: string, direction: Direction): CompiledStopAutomaton {
    const key = `${stopId}|${direction}`;
    const cached = automatonCache.get(key);
    if (cached) return cached;
    const built = compileStopAutomaton(stopId, direction, entries);
    automatonCache.set(key, built);
    return built;
  }

  function currentStop(): Stop {
    return stops.find((s) => s.id === state.stopId) ?? stops[0];
  }

  root.innerHTML = `
    <main class="app">
      <header class="app-header">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 13l1.6-4.4A2 2 0 0 1 6.5 7.2h8.2a2 2 0 0 1 1.7 1l2.4 4.1" />
              <path d="M3 13h18v4.2a1 1 0 0 1-1 1h-1.4a1 1 0 0 1-1-1V16H6.4v1.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
              <path d="M7.5 16.8h.01M16.5 16.8h.01" />
              <path d="M7 13V9.6M12 13V9.6M17 13V9.6" />
            </svg>
          </span>
          <div class="brand-text">
            <h1>SignSakay</h1>
            <p>Jeepney signboard validator</p>
          </div>
        </div>
        <p class="corridor-name">${escapeHtml(dataset.meta.name)}</p>
      </header>

      <section class="panel" aria-label="Route context">
        <div class="field">
          <label class="field-label" for="stop-select">Where are you boarding?</label>
          <select id="stop-select" class="select">
            ${stops
              .map(
                (s) =>
                  `<option value="${escapeHtml(s.id)}"${s.id === state.stopId ? ' selected' : ''}>${s.order}. ${escapeHtml(s.name)}</option>`,
              )
              .join('')}
          </select>
        </div>

        <div class="field">
          <span class="field-label">Direction of travel</span>
          <div class="segmented" role="group" aria-label="Direction of travel">
            <button type="button" class="seg-btn" data-direction="NORTHBOUND">Northbound</button>
            <button type="button" class="seg-btn" data-direction="SOUTHBOUND">Southbound</button>
          </div>
          <p class="direction-hint" id="direction-hint"></p>
        </div>

        <div class="landmarks" id="landmarks" aria-label="Nearby landmarks"></div>
      </section>

      <section class="panel" aria-label="Signboard input">
        <div class="field">
          <label class="field-label" for="signboard-input">What does the signboard say?</label>
          <div class="input-row">
            <input
              id="signboard-input"
              class="text-input"
              type="text"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              placeholder="e.g. MCU"
              value="${escapeHtml(state.input)}"
            />
            <button type="button" id="validate-btn" class="validate-btn">Check</button>
          </div>
        </div>

        <div class="normalized-preview" id="normalized-preview"></div>

        <div class="examples" id="examples" aria-label="Example signboards"></div>
      </section>

      <section class="result-region" id="result-region" aria-live="polite"></section>

      <section class="panel trace-panel" id="trace-panel"></section>

      <footer class="app-footer">
        <p>${escapeHtml(dataset.meta.disclaimer)}</p>
        <p class="footnote">6-tuple Moore FST · Aho-Corasick multi-pattern recognition</p>
      </footer>
    </main>
  `;

  const stopSelect = root.querySelector<HTMLSelectElement>('#stop-select')!;
  const directionHint = root.querySelector<HTMLElement>('#direction-hint')!;
  const landmarks = root.querySelector<HTMLElement>('#landmarks')!;
  const input = root.querySelector<HTMLInputElement>('#signboard-input')!;
  const normalizedPreview = root.querySelector<HTMLElement>('#normalized-preview')!;
  const examples = root.querySelector<HTMLElement>('#examples')!;
  const resultRegion = root.querySelector<HTMLElement>('#result-region')!;
  const tracePanel = root.querySelector<HTMLElement>('#trace-panel')!;

  function renderDirection(): void {
    directionHint.textContent = `Heading toward ${dataset.directions[state.direction].headingToward}`;
    for (const btn of root.querySelectorAll<HTMLButtonElement>('.seg-btn')) {
      btn.classList.toggle('is-active', btn.dataset.direction === state.direction);
    }
  }

  function renderStopMeta(): void {
    const stop = currentStop();
    landmarks.innerHTML = stop.landmarks
      .map(
        (lm) =>
          `<span class="chip"><span class="chip-name">${escapeHtml(lm.name)}</span><span class="chip-meta">${lm.walkMinutes} min walk</span></span>`,
      )
      .join('');
    renderDirection();
  }

  function renderExamples(): void {
    examples.innerHTML = EXAMPLES.map(
      (ex, i) => `<button type="button" class="example-chip" data-example="${i}">${escapeHtml(ex.label)}</button>`,
    ).join('');
  }

  function renderNormalizedPreview(): void {
    const { normalized, removedChars } = normalizeSignboard(state.input);
    if (normalized === '') {
      normalizedPreview.innerHTML = '<span class="muted">Normalized (ν): —</span>';
      return;
    }
    const removed = removedChars.length
      ? ` <span class="removed">stripped: ${removedChars.map((c) => escapeHtml(c)).join(' ')}</span>`
      : '';
    normalizedPreview.innerHTML = `<span class="preview-label">ν</span><code class="preview-code">${escapeHtml(normalized)}</code>${removed}`;
  }

  function routeChip(routeId: string): string {
    const route = routeById.get(routeId);
    return `<span class="route-chip"><span class="route-id">${escapeHtml(routeId)}</span><span class="route-name">${escapeHtml(route?.name ?? 'Unknown route')}</span></span>`;
  }

  function renderResult(): void {
    const result = state.result;
    if (!result) {
      resultRegion.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Ready to check</p>
          <p class="muted">Type what you read on the jeepney signboard, then tap Check. Verdicts are computed by the Moore FST for the selected stop and direction.</p>
        </div>`;
      return;
    }

    const isAccept = result.status === 'ACCEPT';
    const automaton = automatonFor(state.stopId, state.direction);
    const reasonLabel = REASON_LABEL[result.reason];

    const routeSection = result.matchedRoutes.length
      ? `<div class="route-list">${result.matchedRoutes.map(routeChip).join('')}</div>`
      : '';

    const fuzzySection =
      result.fuzzySuggestions.length > 0
        ? `<div class="fuzzy">
             <p class="fuzzy-title">Did you mean…?</p>
             <div class="fuzzy-list">
               ${result.fuzzySuggestions
                 .map(
                   (s, i) =>
                     `<button type="button" class="fuzzy-item" data-fill="${escapeHtml(s.alias)}">
                        <span class="fuzzy-rank">${i + 1}</span>
                        <span class="fuzzy-alias">${escapeHtml(s.alias)}</span>
                        <span class="fuzzy-score">${(s.score * 100).toFixed(0)}%</span>
                      </button>`,
                 )
                 .join('')}
             </div>
           </div>`
        : '';

    resultRegion.innerHTML = `
      <div class="verdict ${isAccept ? 'accept' : 'reject'}">
        <div class="verdict-head">
          <span class="verdict-status">${result.status}</span>
          <span class="reason-pill">${reasonLabel}</span>
        </div>
        <p class="verdict-input"><span class="muted">input</span> <code>${escapeHtml(result.normalizedInput || '—')}</code></p>
        ${routeSection}
        ${fuzzySection}
        <dl class="stats-grid">
          <div><dt>Final state</dt><dd>${escapeHtml(result.finalStateName)}</dd></div>
          <div><dt>|Q|</dt><dd>${automaton.stats.stateCount}</dd></div>
          <div><dt>Patterns</dt><dd>${automaton.stats.patternCount}</dd></div>
          <div><dt>Failure jumps</dt><dd>${result.failureJumps}</dd></div>
        </dl>
      </div>`;
  }

  function renderTrace(): void {
    const result = state.result;
    const automaton = automatonFor(state.stopId, state.direction);

    if (!result || result.traversalPath.length === 0) {
      tracePanel.innerHTML = `
        <details class="trace-details">
          <summary>Automaton state trace <span class="muted">(no input yet)</span></summary>
          <p class="muted trace-empty">The trace will list every δ(q, c) transition, failure-link jump, and λ(q) output for the input.</p>
        </details>`;
      return;
    }

    const rows = result.traversalPath
      .map(
        (step) => `
          <tr class="${step.failureJumpUsed ? 'is-failure' : ''}">
            <td class="num">${step.stepIndex}</td>
            <td class="mono center">${escapeHtml(displayChar(step.char))}</td>
            <td class="mono">${escapeHtml(step.fromStateName)} → ${escapeHtml(step.toStateName)}</td>
            <td>${step.failureJumpUsed ? '<span class="tag warn">f(q)</span>' : '<span class="tag">edge</span>'}</td>
            <td class="mono">${step.stateOutput.length ? escapeHtml(step.stateOutput.join(', ')) : '∅'}</td>
          </tr>`,
      )
      .join('');

    tracePanel.innerHTML = `
      <details class="trace-details"${result ? ' open' : ''}>
        <summary>Automaton state trace <span class="muted">(${result.traversalPath.length} steps · ${automaton.stats.stateCount} states · max depth ${automaton.stats.maxDepth})</span></summary>
        <div class="trace-scroll">
          <table class="trace-table">
            <thead>
              <tr><th>#</th><th>char</th><th>δ transition</th><th>kind</th><th>λ(q)</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>`;
  }

  function runVerify(): void {
    const automaton = automatonFor(state.stopId, state.direction);
    state.result = verifySignboard(automaton, state.input);
    renderResult();
    renderTrace();
  }

  function syncFromInput(): void {
    state.input = input.value;
    renderNormalizedPreview();
    if (state.input.trim() === '') {
      state.result = null;
      renderResult();
      renderTrace();
    } else {
      runVerify();
    }
  }

  function setStop(stopId: string): void {
    if (!stops.some((s) => s.id === stopId)) return;
    state.stopId = stopId;
    stopSelect.value = stopId;
    state.result = null;
    renderStopMeta();
    syncFromInput();
  }

  function setDirection(direction: Direction): void {
    state.direction = direction;
    state.result = null;
    renderDirection();
    syncFromInput();
  }

  // ---- events ----
  stopSelect.addEventListener('change', () => setStop(stopSelect.value));

  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const directionBtn = target.closest<HTMLButtonElement>('[data-direction]');
    if (directionBtn) {
      setDirection(directionBtn.dataset.direction as Direction);
      return;
    }

    const fillBtn = target.closest<HTMLButtonElement>('[data-fill]');
    if (fillBtn) {
      input.value = fillBtn.dataset.fill ?? '';
      syncFromInput();
      input.focus();
      return;
    }

    const exampleBtn = target.closest<HTMLButtonElement>('[data-example]');
    if (exampleBtn) {
      const ex = EXAMPLES[Number(exampleBtn.dataset.example)];
      if (ex) {
        state.direction = ex.direction;
        state.stopId = ex.stopId;
        stopSelect.value = ex.stopId;
        input.value = ex.text;
        renderStopMeta();
        syncFromInput();
      }
      return;
    }

    if (target.closest('#validate-btn')) {
      syncFromInput();
      resultRegion.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });

  input.addEventListener('input', syncFromInput);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      syncFromInput();
    }
  });

  // ---- initial paint ----
  if (problems.length > 0) {
    console.warn('[SignSakay] dataset problems:', problems);
  }
  renderStopMeta();
  renderExamples();
  renderNormalizedPreview();
  renderResult();
  renderTrace();
}
