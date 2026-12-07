# SignSakay

Mobile-first Progressive Web App that validates Metro Manila jeepney signboards along the
**Rizal Avenue – EDSA Taft** pilot corridor (Monumento → Baclaran) using a formal
**6-tuple Moore Finite State Transducer** with **Aho-Corasick** multi-pattern recognition:

```
M = (Q, Σ, Δ, δ, λ, q0)
```

- **Σ** — 39 symbols: `a–z`, `0–9`, space, `-`, `/`
- **δ** — complete flat transition table (Trie edges + BFS failure links), O(n) scan
- **λ(q)** — suffix-merged route outputs stored on states (not transitions)
- **Decision** — `O_total = ⋃ λ(qᵢ)` over visited states:
  - `|O_total| === 1` → **ACCEPT** (GREEN, `UNIQUE_MATCH`)
  - `|O_total| > 1` → **REJECT** (RED, `AMBIGUOUS_ROUTE`)
  - `|O_total| === 0` → **REJECT** (RED, `NO_MATCH`) → fuzzy fallback

## Stack

TypeScript + Vite, vanilla DOM (no UI framework). Engine and baselines are pure TypeScript with
zero DOM/browser dependencies, so the Vite UI and the Node (`tsx`) test/benchmark runners share the
exact same code.

The UI is a three-step flow — pick a stop, choose a direction, type the signboard — with a
signboard placard that echoes the normalized text and a plain-language verdict. Display and body
fonts (Anton, Instrument Sans, JetBrains Mono) are bundled via `@fontsource`, so the app keeps its
look offline.

## Project layout

```
data/
  schema.ts             # corridor dataset types, expansion + validation
  seed_corridor.json    # 9 stops, 6 routes (R1–R6), 59 signboard aliases
src/
  engine/
    parser.ts           # ν normalizer + Σ
    compiler.ts         # Trie + BFS failure links + flat δ + λ(q) + q_null
    fuzzyFallback.ts    # Levenshtein + Jaro-Winkler (NO_MATCH only)
    automaton.ts        # verifySignboard() runtime traversal
  baselines/
    naiveMatcher.ts     # O(n·m·k)
    kmpMatcher.ts       # O(k·(n+m))
    trieMatcher.ts      # O(n·m) (no failure links)
  ui/
    app.ts              # three-step view layer (placard, controls, verdict, trace)
    styles.css          # design system, responsive, light/dark
  main.ts               # mounts UI + registers service worker
public/
  manifest.webmanifest  # installable PWA
  sw.js                 # offline app-shell cache
tests/
  verify_wave1.ts       # parser + compiler (12 checks)
  verify_wave2.ts       # T1–T6 verification matrix
  benchmark_t7.ts       # T7 scaling k = 10..500 vs Naive/KMP/Trie
```

## Scripts

```bash
npm install
npm run dev       # local dev server
npm run build     # tsc + vite build (outputs dist/)
npm run preview   # preview production build
```

## Verification

```bash
npx tsc --noEmit
npx tsx tests/verify_wave1.ts
npx tsx tests/verify_wave2.ts
npx tsx tests/benchmark_t7.ts
```

## Deployment

Configured for GitHub Pages at base path `/SignSakay_webapp/` (`vite.config.ts`). Publish the
`dist/` output to the `gh-pages` branch (or use a Pages workflow).

## Scope

In scope: client-side PWA, typed normalization, stop/direction-specific Aho-Corasick Moore DFA,
ambiguity rejection, and Levenshtein/Jaro-Winkler fallback on `NO_MATCH`.

Out of scope: native APK builds, camera OCR, LLM/NLP guessing inside state transitions, live GPS
tracking, real-time transit APIs, navigation, and fare payments.

> Illustrative academic dataset. Signboard validity is approximate and must not be used as the
> sole basis for real commuting decisions.
