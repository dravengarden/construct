// Independent per-entity seed; no mutable global PRNG/order coupling.
export function entitySeed(storyId: string, fixtureName: string, entityPath: string): number {
  let hash = 2166136261;
  for (const ch of JSON.stringify([storyId, fixtureName, entityPath])) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  }
  return hash >>> 0;
}
