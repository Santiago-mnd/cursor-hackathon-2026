export const CHARGE_LIMITS = { perHour: 30, maxWaiting: 5 } as const;

export const HOUR_MS = 60 * 60 * 1000;

export type LimitReason = 'hour' | 'waiting';

export interface ChargeLimits {
  perHour: number;
  maxWaiting: number;
}

export interface VendorUsage {
  attempts: number[];
  open: Record<string, number>;
}

export type Admission = { ok: true; usage: VendorUsage } | { ok: false; reason: LimitReason };

export class ChargeLimitError extends Error {
  readonly reason: LimitReason;

  constructor(reason: LimitReason) {
    super(`límite de cobros: ${reason}`);
    this.reason = reason;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeUsage(data: unknown): VendorUsage {
  const raw = isRecord(data) ? data : {};
  const attempts = Array.isArray(raw['attempts']) ? raw['attempts'].filter(isTime) : [];
  const open: Record<string, number> = {};
  if (isRecord(raw['open'])) {
    for (const [id, expiresAt] of Object.entries(raw['open'])) {
      if (isTime(expiresAt)) open[id] = expiresAt;
    }
  }
  return { attempts, open };
}

export function pruneUsage(usage: VendorUsage, now: number): VendorUsage {
  const attempts = usage.attempts.filter((at) => at > now - HOUR_MS && at <= now);
  const open = Object.fromEntries(Object.entries(usage.open).filter(([, expiresAt]) => expiresAt > now));
  return { attempts, open };
}

export function admitCharge(usage: VendorUsage, chargeId: string, now: number, expiresAt: number, limits: ChargeLimits = CHARGE_LIMITS): Admission {
  const current = pruneUsage(usage, now);
  if (current.attempts.length >= limits.perHour) return { ok: false, reason: 'hour' };
  if (Object.keys(current.open).length >= limits.maxWaiting) return { ok: false, reason: 'waiting' };
  return { ok: true, usage: { attempts: [...current.attempts, now], open: { ...current.open, [chargeId]: expiresAt } } };
}

export function releaseCharge(usage: VendorUsage, chargeId: string): VendorUsage {
  const open = Object.fromEntries(Object.entries(usage.open).filter(([id]) => id !== chargeId));
  return { attempts: usage.attempts, open };
}
