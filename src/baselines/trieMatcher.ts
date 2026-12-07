/**
 * Baseline 3 — Trie-only substring scan (no failure links).
 * For each start position, walk the Trie as far as possible.
 * Worst case O(n · m) over input length n and pattern length m.
 */

import { type BaselinePattern, type Matcher, uniqueSorted } from './types';

interface TrieNode {
  children: Map<string, number>;
  outputs: string[];
}

export interface CompiledTrie {
  nodes: TrieNode[];
}

export function compileTrie(patterns: readonly BaselinePattern[]): CompiledTrie {
  const nodes: TrieNode[] = [{ children: new Map(), outputs: [] }];
  for (const pattern of patterns) {
    if (pattern.normalizedAlias === '') continue;
    let q = 0;
    for (const ch of pattern.normalizedAlias) {
      let next = nodes[q].children.get(ch);
      if (next === undefined) {
        next = nodes.length;
        nodes.push({ children: new Map(), outputs: [] });
        nodes[q].children.set(ch, next);
      }
      q = next;
    }
    nodes[q].outputs.push(pattern.routeId);
  }
  return { nodes };
}

export function trieMatchCompiled(input: string, trie: CompiledTrie): string[] {
  const matched: string[] = [];
  const n = input.length;
  for (let start = 0; start < n; start++) {
    let q = 0;
    for (let i = start; i < n; i++) {
      const next = trie.nodes[q].children.get(input[i]);
      if (next === undefined) break;
      q = next;
      for (const routeId of trie.nodes[q].outputs) matched.push(routeId);
    }
  }
  return uniqueSorted(matched);
}

export const trieMatch: Matcher = (
  input: string,
  patterns: readonly BaselinePattern[],
): string[] => trieMatchCompiled(input, compileTrie(patterns));
