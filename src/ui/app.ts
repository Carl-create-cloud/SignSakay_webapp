/**
 * SignSakay — mobile-first PWA UI.
 * Thin view layer: all automata logic lives in src/engine/* (zero DOM there).
 *
 * Flow:
 *   dataset JSON -> per-(stop, direction) automaton -> user input
 *   -> verifySignboard() -> render verdict + state trace.
 *
 * The page is laid out as three explicit steps so a first-time commuter can
 * follow it without instructions: pick a stop, pick a direction, type the
 * signboard. The placard at the top echoes what the machine is reading.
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

// Formal reason code -> short human label.
const REASON_LABEL: Record<VerificationResult['reason'], string> = {
  UNIQUE_MATCH: 'Unique match',
  AMBIGUOUS_ROUTE: 'Ambiguous route',
  NO_MATCH: 'No match',
  EMPTY_INPUT: 'Empty input',
};

// Plain-language headline: the takeaway a commuter needs, not the engine code.
const RESULT_HEADLINE: Record<VerificationResult['reason'], string> = {
  UNIQUE_MATCH: 'This signboard is valid here',
  AMBIGUOUS_ROUTE: 'This could be more than one route',
  NO_MATCH: 'No route matches this signboard',
  EMPTY_INPUT: 'Type the signboard to check it',
};

// One-line next action shown under the headline.
const RESULT_HINT: Record<VerificationResult['reason'], string> = {
  UNIQUE_MATCH: 'Board this jeepney — it matches the route below.',
  AMBIGUOUS_ROUTE: 'Ask the driver which route they take before boarding.',
  NO_MATCH: 'Check the spelling, or tap a suggestion below.',
  EMPTY_INPUT: 'Enter what you read on the signboard, then tap Check.',
};

// Demo chips. Each recreates a required test scenario (T1-T6).
const EXAMPLES: ReadonlyArray<{ label: string; stopId: string; direction: Direction; text: string }> = [
  { label: 'MCU · valid', stopId: 'monumento', direction: 'NORTHBOUND', text: 'MCU' },
  { label: 'Full placard', stopId: 'monumento', direction: 'NORTHBOUND', text: 'MONUMENTO - SM STA. MESA VIA ESPANA' },
  { label: 'AVENIDA · ambiguous', stopId: 'doroteo-jose', direction: 'NORTHBOUND', text: 'AVENIDA' },
  { label: 'MONUMETO · typo', stopId: 'fifth-avenue', direction: 'NORTHBOUND', text: 'MONUMETO' },
  { label: 'XYZ123 · gibberish', stopId: 'monumento', direction: 'SOUTHBOUND', text: 'XYZ123' },
  { label: 'LETRE · wrong way', stopId: 'blumentritt', direction: 'NORTHBOUND', text: 'LETRE' },
];

// Escape text before inserting it into innerHTML (prevents HTML injection).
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

// Show a visible symbol for the space character in the trace table.
function displayChar(ch: string): string {
  if (ch === ' ') return '␣';
  return ch;
}

// Check / cross glyph for the verdict stamp.
function stampIcon(accept: boolean): string {
  return accept
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
}

// Everything the UI needs to remember between renders.
interface UiState {
  stopId: string;
  direction: Direction;
  input: string;
  result: VerificationResult | null;
}

export function mountApp(root: HTMLElement): void {
  // Load the bundled corridor data and expand it into flat alias entries.
  const dataset = seed as unknown as CorridorDataset;
  const problems = validateCorridorDataset(dataset);
  const entries = toRouteAliasEntries(dataset);
  const stops: Stop[] = [...dataset.stops].sort((a, b) => a.order - b.order);
  const routeById = new Map(dataset.routes.map((r) => [r.id, r]));

  // Automata are compiled lazily, one per (stop, direction), then cached.
  const automatonCache = new Map<string, CompiledStopAutomaton>();

  const state: UiState = {
    stopId: stops[0].id,
    direction: 'NORTHBOUND',
    input: '',
    result: null,
  };

  // Return the cached DFA for this stop/direction, compiling it on first use.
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

  const dirMeta = dataset.directions;
  const stopNodes = stops
    .map((s) => {
      const near = s.landmarks[0];
      const role =
        s.order === 1
          ? 'North terminal'
          : s.order === stops.length
            ? 'South terminal'
            : `${near.walkMinutes} min walk`;
      const active = s.id === state.stopId;
      return `
        <button type="button" class="stop-node${active ? ' is-active' : ''}" data-stop="${escapeHtml(s.id)}" aria-pressed="${active}">
          <span class="stop-dot">${s.order}</span>
          <span class="stop-body">
            <span class="stop-name">${escapeHtml(s.name)}</span>
            <span class="stop-near">${escapeHtml(near.name)} · ${escapeHtml(role)}</span>
          </span>
          <span class="stop-you" aria-hidden="true">You are here</span>
        </button>`;
    })
    .join('');

  // Build the static page shell once. Dynamic regions are filled below.
  root.innerHTML = `
    <main class="app">
      <header class="topbar">
        <div class="wordmark">
          <span class="wordmark-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 13l1.6-4.4A2 2 0 0 1 6.5 7.2h8.2a2 2 0 0 1 1.7 1l2.4 4.1" />
              <path d="M3 13h18v4.2a1 1 0 0 1-1 1h-1.4a1 1 0 0 1-1-1V16H6.4v1.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
              <path d="M7.5 16.8h.01M16.5 16.8h.01" />
              <path d="M7 13V9.6M12 13V9.6M17 13V9.6" />
            </svg>
          </span>
          <span class="wordmark-text">
            <span class="wordmark-name">SignSakay</span>
            <span class="wordmark-tag">Know before you board</span>
          </span>
        </div>
        <span class="corridor-badge">${escapeHtml(dataset.meta.name)}</span>
      </header>

      <section class="hero" aria-label="Current check">
        <div class="hero-context">
          <svg class="hero-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.4-6-10a6 6 0 0 1 12 0c0 4.6-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></svg>
          <span class="hero-context-label">Checking a ride at</span>
          <strong id="hero-stop">${escapeHtml(currentStop().name)}</strong>
          <span class="hero-arrow" aria-hidden="true">→</span>
          <span id="hero-dir">${escapeHtml(dirMeta[state.direction].label)}</span>
        </div>
        <div class="placard">
          <span class="placard-tab" aria-hidden="true">Signboard</span>
          <p class="placard-text is-empty" id="placard-text">What does the signboard say?</p>
        </div>
        <p class="hero-help">Type the words on the front of the jeepney. SignSakay checks them against every route that serves this stop and direction.</p>
      </section>

      <section class="flow" aria-label="How to check a signboard">
        <article class="step">
          <div class="step-head"><span class="step-no">1</span><h2>Pick your stop</h2></div>
          <p class="step-note">Tap your station on the route map.</p>
          <div class="route-map" id="stop-line" role="group" aria-label="Choose your stop">
            <div class="route-map-head">
              <span class="route-map-name">${escapeHtml(dataset.meta.name)}</span>
              <span class="route-map-compass" aria-hidden="true">N
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
              </span>
            </div>
            <div class="route-stops">${stopNodes}</div>
          </div>
          <div class="landmarks" id="landmarks" aria-label="Nearby landmarks"></div>
        </article>

        <article class="step">
          <div class="step-head"><span class="step-no">2</span><h2>Choose your direction</h2></div>
          <div class="segmented" role="group" aria-label="Direction of travel">
            <button type="button" class="dir-btn" data-direction="NORTHBOUND">
              <svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
              <span class="dir-label">${escapeHtml(dirMeta.NORTHBOUND.label)}</span>
              <span class="dir-toward">toward ${escapeHtml(dirMeta.NORTHBOUND.headingToward)}</span>
            </button>
            <button type="button" class="dir-btn" data-direction="SOUTHBOUND">
              <svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>
              <span class="dir-label">${escapeHtml(dirMeta.SOUTHBOUND.label)}</span>
              <span class="dir-toward">toward ${escapeHtml(dirMeta.SOUTHBOUND.headingToward)}</span>
            </button>
          </div>
        </article>

        <article class="step">
          <div class="step-head"><span class="step-no">3</span><h2>Type the signboard</h2></div>
          <div class="input-row">
            <label class="sr-only" for="signboard-input">Signboard text</label>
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
            <button type="button" id="validate-btn" class="validate-btn" aria-label="Check signboard">Check</button>
          </div>
          <div class="normalized-preview" id="normalized-preview"></div>
          <div class="examples-wrap">
            <span class="examples-label">Try an example</span>
            <div class="examples" id="examples" aria-label="Example signboards"></div>
          </div>
        </article>
      </section>

      <section class="result-region" id="result-region" aria-live="polite"></section>

      <section class="trace-panel" id="trace-panel"></section>

      <footer class="app-footer">
        <p>${escapeHtml(dataset.meta.disclaimer)}</p>
        <p class="footnote">6-tuple Moore FST · Aho-Corasick multi-pattern recognition</p>
      </footer>
    </main>
  `;

  // Cache the elements we update often.
  const heroStop = root.querySelector<HTMLElement>('#hero-stop')!;
  const heroDir = root.querySelector<HTMLElement>('#hero-dir')!;
  const placardText = root.querySelector<HTMLElement>('#placard-text')!;
  const landmarks = root.querySelector<HTMLElement>('#landmarks')!;
  const input = root.querySelector<HTMLInputElement>('#signboard-input')!;
  const normalizedPreview = root.querySelector<HTMLElement>('#normalized-preview')!;
  const examples = root.querySelector<HTMLElement>('#examples')!;
  const resultRegion = root.querySelector<HTMLElement>('#result-region')!;
  const tracePanel = root.querySelector<HTMLElement>('#trace-panel')!;

  // Highlight the active direction button and echo it in the hero.
  function renderDirection(): void {
    heroDir.textContent = dirMeta[state.direction].label;
    for (const btn of root.querySelectorAll<HTMLButtonElement>('.dir-btn')) {
      const active = btn.dataset.direction === state.direction;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  // Reflect the input in the big placard, or show the prompt when empty.
  function renderPlacard(): void {
    const { normalized } = normalizeSignboard(state.input);
    if (normalized === '') {
      placardText.textContent = 'What does the signboard say?';
      placardText.classList.add('is-empty');
      return;
    }
    placardText.textContent = normalized;
    placardText.classList.remove('is-empty');
  }

  // Highlight the active stop, show its landmarks, and refresh the hero.
  function renderStopMeta(centerActive = false): void {
    const stop = currentStop();
    heroStop.textContent = stop.name;

    for (const node of root.querySelectorAll<HTMLButtonElement>('.stop-node')) {
      const active = node.dataset.stop === state.stopId;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-pressed', String(active));
      if (active && centerActive) {
        node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    landmarks.innerHTML = stop.landmarks
      .map(
        (lm) =>
          `<span class="chip"><span class="chip-name">${escapeHtml(lm.name)}</span><span class="chip-meta">${lm.walkMinutes} min walk</span></span>`,
      )
      .join('');

    renderDirection();
    renderPlacard();
  }

  // Render the demo scenario chips (T1-T6 shortcuts).
  function renderExamples(): void {
    examples.innerHTML = EXAMPLES.map(
      (ex, i) => `<button type="button" class="example-chip" data-example="${i}">${escapeHtml(ex.label)}</button>`,
    ).join('');
  }

  // Live preview: how the machine reads the signboard, plus stripped characters.
  function renderNormalizedPreview(): void {
    const { normalized, removedChars } = normalizeSignboard(state.input);
    if (normalized === '') {
      normalizedPreview.innerHTML = '<span class="muted">Reads as: —</span>';
      return;
    }
    const removed = removedChars.length
      ? ` <span class="removed">stripped: ${removedChars.map((c) => escapeHtml(c)).join(' ')}</span>`
      : '';
    normalizedPreview.innerHTML = `<span class="preview-label">Reads as</span><code class="preview-code">${escapeHtml(normalized)}</code>${removed}`;
  }

  // One route badge: route ID plus its human-readable name.
  function routeChip(routeId: string): string {
    const route = routeById.get(routeId);
    return `<span class="route-chip"><span class="route-id">${escapeHtml(routeId)}</span><span class="route-name">${escapeHtml(route?.name ?? 'Unknown route')}</span></span>`;
  }

  // Build the verdict card, or the "nothing checked yet" invitation.
  function renderResult(): void {
    const result = state.result;
    if (!result) {
      resultRegion.innerHTML = `
        <div class="empty-state">
          <p class="empty-eyebrow">Verdict</p>
          <p class="empty-title">Nothing checked yet</p>
          <p class="empty-copy">Follow steps 1–3 above. The result appears here the moment you type a signboard.</p>
        </div>`;
      return;
    }

    const isAccept = result.status === 'ACCEPT';
    const automaton = automatonFor(state.stopId, state.direction);
    const headline = RESULT_HEADLINE[result.reason];
    const hint = RESULT_HINT[result.reason];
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
          <span class="verdict-stamp">${stampIcon(isAccept)}</span>
          <div class="verdict-head-main">
            <p class="verdict-headline">${escapeHtml(headline)}</p>
            <span class="reason-pill">${result.status} · ${reasonLabel}</span>
          </div>
        </div>
        <p class="verdict-hint">${escapeHtml(hint)}</p>
        <p class="verdict-input"><span class="muted">You typed</span> <code>${escapeHtml(result.normalizedInput || '—')}</code></p>
        ${routeSection}
        ${fuzzySection}
        <dl class="stats-grid">
          <div><dt>Final state</dt><dd>${escapeHtml(result.finalStateName)}</dd></div>
          <div><dt>States</dt><dd>${automaton.stats.stateCount}</dd></div>
          <div><dt>Patterns</dt><dd>${automaton.stats.patternCount}</dd></div>
          <div><dt>Failure jumps</dt><dd>${result.failureJumps}</dd></div>
        </dl>
      </div>`;
  }

  // Build the collapsible state-trace table for the last verification.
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

  // Run the FST for the current input, then repaint the result and trace.
  function runVerify(): void {
    const automaton = automatonFor(state.stopId, state.direction);
    state.result = verifySignboard(automaton, state.input);
    renderResult();
    renderTrace();
  }

  // Read the input box: verify when non-empty, clear the panels when blank.
  function syncFromInput(): void {
    state.input = input.value;
    renderNormalizedPreview();
    renderPlacard();
    if (state.input.trim() === '') {
      state.result = null;
      renderResult();
      renderTrace();
    } else {
      runVerify();
    }
  }

  // Change stop, reset the verdict, and re-verify the current input.
  function setStop(stopId: string): void {
    if (!stops.some((s) => s.id === stopId)) return;
    state.stopId = stopId;
    state.result = null;
    renderStopMeta(true);
    syncFromInput();
  }

  // Change direction, reset the verdict, and re-verify the current input.
  function setDirection(direction: Direction): void {
    state.direction = direction;
    state.result = null;
    renderDirection();
    syncFromInput();
  }

  // ---- events ----
  root.addEventListener('click', (event) => {
    // Event delegation: one listener handles every dynamic button.
    const target = event.target as HTMLElement;

    // Stop node on the route map.
    const stopBtn = target.closest<HTMLButtonElement>('[data-stop]');
    if (stopBtn?.dataset.stop) {
      setStop(stopBtn.dataset.stop);
      return;
    }

    // Direction toggle.
    const directionBtn = target.closest<HTMLButtonElement>('[data-direction]');
    if (directionBtn) {
      setDirection(directionBtn.dataset.direction as Direction);
      return;
    }

    // "Did you mean...?" suggestion: fill the input and re-run.
    const fillBtn = target.closest<HTMLButtonElement>('[data-fill]');
    if (fillBtn) {
      input.value = fillBtn.dataset.fill ?? '';
      syncFromInput();
      input.focus();
      return;
    }

    // Demo scenario chip: apply its stop, direction, and signboard text.
    const exampleBtn = target.closest<HTMLButtonElement>('[data-example]');
    if (exampleBtn) {
      const ex = EXAMPLES[Number(exampleBtn.dataset.example)];
      if (ex) {
        state.direction = ex.direction;
        state.stopId = ex.stopId;
        input.value = ex.text;
        renderStopMeta(true);
        syncFromInput();
      }
      return;
    }

    // Check button: re-run and bring the verdict into view.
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
