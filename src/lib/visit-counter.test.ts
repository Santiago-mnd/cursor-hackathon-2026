import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { VISIT_COUNTER } from './visit-counter.ts';

const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');
const count = (text: string): number => text.match(/<VisitCounter \/>/g)?.length ?? 0;

test('el contador va una vez en la portada y en ninguna pantalla de cobro o de cuenta', () => {
  const pages = readdirSync(new URL('../pages/', import.meta.url)).filter((file) => file.endsWith('.astro'));
  assert.deepEqual(pages.filter((file) => count(read(`../pages/${file}`)) > 0), ['index.astro']);
  assert.equal(count(read('../pages/index.astro')), 1);
  for (const layout of ['BaseLayout', 'AppLayout']) assert.equal(count(read(`../layouts/${layout}.astro`)), 0);
});

test('el contador solo se prende en la dirección publicada', () => {
  assert.equal(VISIT_COUNTER.host, 'deuna.cattion.com');
  assert.match(VISIT_COUNTER.token, /^[0-9a-f]{32}$/);
  assert.equal(new URL(VISIT_COUNTER.script).host, 'static.cloudflareinsights.com');
  assert.match(read('../components/VisitCounter.astro'), /if \(location\.host === host\) \{/);
});
