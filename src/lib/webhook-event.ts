import type { PeyEvent } from './webhook';

const STORED_FIELDS = {
  type: 'string',
  codiQrId: 'string',
  transactionId: 'string',
  status: 'string',
  datePaid: 'number',
} as const;

export type StoredEvent = Partial<Record<keyof typeof STORED_FIELDS, string | number>>;

export function toStoredEvent(event: PeyEvent): StoredEvent {
  const nested = typeof event['data'] === 'object' && event['data'] !== null ? (event['data'] as Record<string, unknown>) : {};
  const stored: StoredEvent = {};
  for (const [field, kind] of Object.entries(STORED_FIELDS) as [keyof typeof STORED_FIELDS, 'string' | 'number'][]) {
    const value = [event[field], nested[field]].find((candidate): candidate is string | number => typeof candidate === kind);
    if (value !== undefined) stored[field] = value;
  }
  return stored;
}
