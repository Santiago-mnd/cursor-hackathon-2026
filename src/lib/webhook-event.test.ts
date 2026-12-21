import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toStoredEvent } from './webhook-event.ts';

test('toStoredEvent deja fuera lo que no está en la lista', () => {
  const stored = toStoredEvent({
    type: 'codi.pn.payment_received',
    transactionId: '01TESTTRANSACTION000000000',
    datePaid: 1790000000,
    amount: 25,
    payerName: 'Persona Inventada',
    metadata: { clabe: '000000000000000000' },
    newField: '000000000000000000',
  });
  assert.deepEqual(stored, { type: 'codi.pn.payment_received', transactionId: '01TESTTRANSACTION000000000', datePaid: 1790000000 });
});

test('toStoredEvent toma los identificadores que vengan dentro de data', () => {
  const stored = toStoredEvent({ type: 'codi.qr.payment_received', data: { codiQrId: 'abc123', metadata: { clabe: '000000000000000000' } } });
  assert.deepEqual(stored, { type: 'codi.qr.payment_received', codiQrId: 'abc123' });
});

test('toStoredEvent descarta un campo permitido que no trae el tipo esperado', () => {
  const stored = toStoredEvent({ type: 'codi.qr.payment_received', status: { clabe: '000000000000000000' }, datePaid: '000000000000000000' });
  assert.deepEqual(stored, { type: 'codi.qr.payment_received' });
});
