import type { Checked } from './validate.js';

/**
 * A player's cloud saves: one JSON payload per slot, overwritten with a higher
 * revision each time (the `saves` table refuses nothing older). What a payload
 * holds is the client's business (it validates it before use); this module
 * bounds what is sent and read back, the same on every backend.
 */

/** The in-progress game, and the mission records. */
export const SAVE_SLOTS = ['game', 'records'] as const;
export type SaveSlot = (typeof SAVE_SLOTS)[number];

/** Payloads above this many characters of JSON are not sent (the table refuses 4 MiB). */
export const MAX_SAVE_CHARS = 3_000_000;
/** Highest format a payload may declare (the table checks the same). */
const MAX_FORMAT = 100;

/** One slot as stored. */
export interface CloudSave {
  slot: SaveSlot;
  /** Grows with each write of the slot, on whichever device. */
  revision: number;
  /** Version of the payload's format. */
  format: number;
  data: Record<string, unknown>;
  /** When the server stored it (ISO date); absent in a write. */
  updatedAt?: string;
}

const isSlot = (v: unknown): v is SaveSlot => SAVE_SLOTS.some((s) => s === v);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A slot written or read back: known slot, positive revision, known format, a bounded JSON object. */
export function checkCloudSave(raw: unknown): Checked<CloudSave> {
  if (!isObject(raw)) return { ok: false, reason: 'save' };
  const { slot, revision, format, data, updatedAt } = raw;
  if (!isSlot(slot)) return { ok: false, reason: 'slot' };
  if (!Number.isSafeInteger(revision) || (revision as number) < 1) return { ok: false, reason: 'revision' };
  if (!Number.isInteger(format) || (format as number) < 1 || (format as number) > MAX_FORMAT) return { ok: false, reason: 'format' };
  if (!isObject(data) || JSON.stringify(data).length > MAX_SAVE_CHARS) return { ok: false, reason: 'data' };
  if (updatedAt !== undefined && typeof updatedAt !== 'string') return { ok: false, reason: 'updatedAt' };
  return { ok: true, value: { slot, revision: revision as number, format: format as number, data, ...(typeof updatedAt === 'string' ? { updatedAt } : {}) } };
}
