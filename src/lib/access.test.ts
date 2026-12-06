import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accessConfig, isAllowedVendor, parseAllowedEmails, sessionMode } from './access.ts';

test('sessionMode: con cuenta de servicio siempre se verifica la sesión', () => {
  assert.equal(sessionMode(true, false), 'firebase');
  assert.equal(sessionMode(true, true), 'firebase');
});

test('sessionMode: sin cuenta de servicio solo hay modo local en desarrollo', () => {
  assert.equal(sessionMode(false, true), 'local');
  assert.equal(sessionMode(false, false), 'unavailable');
});

test('parseAllowedEmails normaliza mayúsculas, espacios y separadores', () => {
  assert.deepEqual([...parseAllowedEmails(' Ana@Example.test , beto@example.test;carla@example.test\n')], ['ana@example.test', 'beto@example.test', 'carla@example.test']);
  assert.equal(parseAllowedEmails(undefined).size, 0);
  assert.equal(parseAllowedEmails('').size, 0);
  assert.equal(parseAllowedEmails(' , ,').size, 0);
  assert.equal(parseAllowedEmails('*').size, 0);
});

test('con lista, solo entran sus correos verificados', () => {
  const config = accessConfig('ana@example.test', false, false);
  assert.equal(isAllowedVendor({ email: 'ANA@example.test', emailVerified: true }, config), true);
  assert.equal(isAllowedVendor({ email: 'ana@example.test', emailVerified: false }, config), false);
  assert.equal(isAllowedVendor({ email: 'ana@example.test' }, config), false);
  assert.equal(isAllowedVendor({ email: 'visita@example.test', emailVerified: true }, config), false);
  assert.equal(isAllowedVendor({ email: null, emailVerified: true }, config), false);
  assert.equal(isAllowedVendor({}, config), false);
});

test('con lista, el modo de desarrollo con cobros simulados no abre la puerta', () => {
  const config = accessConfig('ana@example.test', true, true);
  assert.equal(config.openToAnyone, false);
  assert.equal(isAllowedVendor({ email: 'visita@example.test', emailVerified: true }, config), false);
});

test('sin lista se rechaza a todos, salvo en desarrollo con cobros simulados', () => {
  const identity = { email: 'ana@example.test', emailVerified: true };
  assert.equal(isAllowedVendor(identity, accessConfig(undefined, false, false)), false);
  assert.equal(isAllowedVendor(identity, accessConfig('', false, true)), false);
  assert.equal(isAllowedVendor(identity, accessConfig('', true, false)), false);
  assert.equal(isAllowedVendor(identity, accessConfig(' ', true, true)), true);
  assert.equal(isAllowedVendor({}, accessConfig(undefined, true, true)), true);
});
