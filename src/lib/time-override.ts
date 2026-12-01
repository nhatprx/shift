// time-override.ts — Pure helpers for per-tab virtual clock / time travel.

import type { TimeOverride } from './types.js';

export function isValidTimeOverride(value: unknown): value is TimeOverride {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.enabled === 'boolean' &&
    typeof v.offsetMs === 'number' &&
    Number.isFinite(v.offsetMs) &&
    typeof v.frozen === 'boolean' &&
    typeof v.frozenAtMs === 'number' &&
    Number.isFinite(v.frozenAtMs)
  );
}

export function computeVirtualNow(
  override: TimeOverride | null | undefined,
  realNowMs: number
): number {
  if (!override || !override.enabled) return realNowMs;
  if (override.frozen) return override.frozenAtMs;
  return realNowMs + override.offsetMs;
}

export function createTimeOverrideForTarget(
  targetMs: number,
  realNowMs: number,
  frozen = false
): TimeOverride {
  return {
    enabled: true,
    offsetMs: targetMs - realNowMs,
    frozen,
    frozenAtMs: targetMs,
  };
}

export function shiftTimeOverride(
  current: TimeOverride | null | undefined,
  deltaMs: number,
  realNowMs: number
): TimeOverride {
  const currentVirtual = computeVirtualNow(current, realNowMs);
  const nextTarget = currentVirtual + deltaMs;
  const frozen = Boolean(current?.enabled && current.frozen);
  return createTimeOverrideForTarget(nextTarget, realNowMs, frozen);
}

export function toggleFreezeTimeOverride(
  current: TimeOverride | null | undefined,
  realNowMs: number
): TimeOverride {
  const currentVirtual = computeVirtualNow(current, realNowMs);
  const nextFrozen = !(current?.enabled && current.frozen);
  return createTimeOverrideForTarget(currentVirtual, realNowMs, nextFrozen);
}

/** Format a timestamp (ms) into `YYYY-MM-DDTHH:mm:ss` in local time for `<input type="datetime-local">`. */
export function formatDateTimeLocal(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Parse a `YYYY-MM-DDTHH:mm` or `YYYY-MM-DDTHH:mm:ss` local string into epoch ms, or null if invalid. */
export function parseDateTimeLocal(value: string): number | null {
  if (!value || typeof value !== 'string') return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}
