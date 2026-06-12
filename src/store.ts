import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Chunk } from "./figma.js";

export interface StoredItem extends Chunk {
  vector: number[];
}

export interface Store {
  model: string;
  builtAt: string;
  items: StoredItem[];
}

export interface SearchHit {
  chunk: Chunk;
  score: number;
}

export async function saveStore(path: string, store: Store): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(store), "utf8");
}

export async function loadStore(path: string): Promise<Store> {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as Store;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Busca top-k por similaridade de cosseno (vetores ja normalizados). */
export function search(
  store: Store,
  queryVector: number[],
  k: number,
): SearchHit[] {
  return store.items
    .map((item) => {
      const { vector, ...chunk } = item;
      return { chunk: chunk as Chunk, score: dot(queryVector, vector) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
