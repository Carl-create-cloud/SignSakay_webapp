/**
 * SignSakay — corridor dataset schema (pure TypeScript, no DOM).
 * Pilot corridor: Rizal Avenue – EDSA Taft (Monumento <-> Baclaran).
 */

import type { RouteAliasEntry } from '../src/engine/compiler';
import { normalizeSignboard } from '../src/engine/parser';

/** NORTHBOUND = toward Monumento, SOUTHBOUND = toward Baclaran. */
export type Direction = 'NORTHBOUND' | 'SOUTHBOUND';
export const DIRECTIONS: readonly Direction[] = ['NORTHBOUND', 'SOUTHBOUND'];

export interface Landmark {
  name: string;
  type: string;
  /** Approximate walking time from the stop, in minutes (illustrative). */
  walkMinutes: number;
}

export interface Stop {
  id: string;
  name: string;
  /** 1 = northernmost (Monumento) ... N = southernmost (Baclaran). */
  order: number;
  landmarks: Landmark[];
}

export interface Route {
  id: string;
  name: string;
  description: string;
}

export interface AliasRecord {
  id: string;
  routeId: string;
  /** Signboard text as it would be read on the placard. Normalized by ν at compile time. */
  alias: string;
  /** Directions in which a vehicle shows this placard at the listed stops. */
  directions: Direction[];
  /** Stops where this placard is valid, or 'ALL'. */
  stopIds: string[] | 'ALL';
}

export interface CorridorDataset {
  meta: {
    corridorId: string;
    name: string;
    terminals: { north: string; south: string };
    disclaimer: string;
  };
  directions: Record<Direction, { label: string; headingToward: string }>;
  stops: Stop[];
  routes: Route[];
  aliases: AliasRecord[];
}

/** Expand alias records into per-(stop, direction) entries for compileStopAutomaton(). */
export function toRouteAliasEntries(ds: CorridorDataset): RouteAliasEntry[] {
  const out: RouteAliasEntry[] = [];
  const allStops = ds.stops.map((s) => s.id);
  for (const a of ds.aliases) {
    const stopIds = a.stopIds === 'ALL' ? allStops : a.stopIds;
    for (const stopId of stopIds) {
      for (const direction of a.directions) {
        out.push({ routeId: a.routeId, alias: a.alias, stopId, direction });
      }
    }
  }
  return out;
}

/** Referential-integrity checks. Returns a list of problems (empty = valid). */
export function validateCorridorDataset(ds: CorridorDataset): string[] {
  const problems: string[] = [];
  const stopIds = new Set(ds.stops.map((s) => s.id));
  const routeIds = new Set(ds.routes.map((r) => r.id));

  if (stopIds.size !== ds.stops.length) problems.push('duplicate stop id');
  if (routeIds.size !== ds.routes.length) problems.push('duplicate route id');

  const orders = ds.stops.map((s) => s.order).sort((a, b) => a - b);
  orders.forEach((o, i) => {
    if (o !== i + 1) problems.push(`stop orders are not 1..N (found ${orders.join(',')})`);
  });
  for (const s of ds.stops) if (s.landmarks.length === 0) problems.push(`stop ${s.id} has no landmarks`);

  const aliasIds = new Set<string>();
  for (const a of ds.aliases) {
    if (aliasIds.has(a.id)) problems.push(`duplicate alias id ${a.id}`);
    aliasIds.add(a.id);
    if (!routeIds.has(a.routeId)) problems.push(`${a.id}: unknown route ${a.routeId}`);
    if (normalizeSignboard(a.alias).normalized === '') problems.push(`${a.id}: alias normalizes to empty`);
    if (a.directions.length === 0) problems.push(`${a.id}: no directions`);
    for (const d of a.directions) if (!DIRECTIONS.includes(d)) problems.push(`${a.id}: bad direction ${d}`);
    if (a.stopIds !== 'ALL') {
      if (a.stopIds.length === 0) problems.push(`${a.id}: empty stopIds`);
      for (const sid of a.stopIds) if (!stopIds.has(sid)) problems.push(`${a.id}: unknown stop ${sid}`);
    }
  }
  for (const r of ds.routes) {
    if (!ds.aliases.some((a) => a.routeId === r.id)) problems.push(`route ${r.id} has no aliases`);
  }
  return problems;
}