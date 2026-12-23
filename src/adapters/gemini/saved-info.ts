import type { MemoryEntry } from '../../model/memory';

/**
 * "Your instructions for Gemini" (Saved info), read by `ZKcapf` from
 * `/saved-info` (docs/platforms-gemini.md): `[pageSize, token]` gives
 * `[[item…], nextToken]`, and `[]` once there is no more. An item is
 * `[id, text, [createdSec, nanos], null, [updatedSec, nanos], …]`.
 */
export const SAVED_INFO_RPC = 'ZKcapf';
export const SAVED_INFO_PATH = '/saved-info';

const seconds = (value: unknown): string | null => {
  const s: unknown = Array.isArray(value) ? (value as unknown[])[0] : null;
  return typeof s === 'number' && s > 0 ? new Date(s * 1000).toISOString() : null;
};

export function parseSavedInfoPage(raw: unknown): { items: MemoryEntry[]; token: string | null } {
  if (!Array.isArray(raw) || !Array.isArray(raw[0])) return { items: [], token: null };
  const items: MemoryEntry[] = [];
  for (const item of raw[0] as unknown[]) {
    if (!Array.isArray(item)) continue;
    const [id, text] = item as unknown[];
    if (typeof id !== 'string' || typeof text !== 'string' || !text.trim()) continue;
    items.push({ id, text: text.trim(), updatedAt: seconds(item[4]) ?? seconds(item[2]) });
  }
  const token = typeof raw[1] === 'string' && raw[1] ? raw[1] : null;
  return { items, token };
}
