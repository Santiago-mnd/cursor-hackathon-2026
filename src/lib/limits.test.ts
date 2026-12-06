import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHARGE_LIMITS, HOUR_MS, admitCharge, normalizeUsage, pruneUsage, releaseCharge, type VendorUsage } from './limits.ts';

const NOW = 1_800_000_000_000;
const TTL = 360_000;
const empty: VendorUsage = { attempts: [], open: {} };

function admitMany(count: number, start: VendorUsage = empty, paid = true): VendorUsage {
  let usage = start;
  for (let index = 0; index < count; index += 1) {
    const result = admitCharge(usage, `c${index}`, NOW + index, NOW + index + TTL);
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error('rechazado');
    usage = paid ? releaseCharge(result.usage, `c${index}`) : result.usage;
  }
  return usage;
}

test('el primer cobro entra y queda en espera', () => {
  const result = admitCharge(empty, 'a', NOW, NOW + TTL);
  assert.deepEqual(result, { ok: true, usage: { attempts: [NOW], open: { a: NOW + TTL } } });
});

test('se rechaza al llegar al máximo en espera', () => {
  const usage = admitMany(CHARGE_LIMITS.maxWaiting, empty, false);
  assert.deepEqual(admitCharge(usage, 'x', NOW + 100, NOW + 100 + TTL), { ok: false, reason: 'waiting' });
});

test('un cobro pagado o vencido libera su lugar', () => {
  const usage = admitMany(CHARGE_LIMITS.maxWaiting, empty, false);
  assert.equal(admitCharge(releaseCharge(usage, 'c0'), 'x', NOW + 100, NOW + 100 + TTL).ok, true);
  assert.equal(admitCharge(usage, 'x', NOW + TTL + 1, NOW + 2 * TTL).ok, true);
});

test('se rechaza al llegar al máximo por hora aunque todo esté pagado', () => {
  const usage = admitMany(CHARGE_LIMITS.perHour);
  assert.deepEqual(admitCharge(usage, 'x', NOW + 1000, NOW + 1000 + TTL), { ok: false, reason: 'hour' });
});

test('los intentos de hace más de una hora ya no cuentan', () => {
  const usage = admitMany(CHARGE_LIMITS.perHour);
  const later = NOW + HOUR_MS + CHARGE_LIMITS.perHour;
  assert.equal(admitCharge(usage, 'x', later, later + TTL).ok, true);
  assert.deepEqual(pruneUsage(usage, later), empty);
});

test('un intento que falló sigue contando para la hora', () => {
  const first = admitCharge(empty, 'a', NOW, NOW + TTL);
  if (!first.ok) throw new Error('rechazado');
  const released = releaseCharge(first.usage, 'a');
  assert.deepEqual(released, { attempts: [NOW], open: {} });
});

test('normalizeUsage tolera documentos vacíos o con basura', () => {
  assert.deepEqual(normalizeUsage(undefined), empty);
  assert.deepEqual(normalizeUsage({ attempts: 'x', open: [] }), empty);
  assert.deepEqual(normalizeUsage({ attempts: [1, 'a', Number.NaN, 2], open: { a: 5, b: 'x' } }), { attempts: [1, 2], open: { a: 5 } });
});

test('las marcas de tiempo del futuro no cuentan', () => {
  assert.deepEqual(pruneUsage({ attempts: [NOW + 10], open: {} }, NOW), empty);
});
