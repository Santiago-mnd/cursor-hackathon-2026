import { expect, test, type APIRequestContext } from '@playwright/test';
import { LISTED, PROJECT } from '../playwright.config';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '';
let counter = 0;

async function clearData(request: APIRequestContext): Promise<void> {
  await request.delete(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
  await request.delete(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`);
}

async function googleIdToken(request: APIRequestContext, email: string): Promise<string> {
  counter += 1;
  const idToken = JSON.stringify({ sub: `google-e2e-${counter}`, email, email_verified: true });
  const response = await request.post(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`,
    {
      data: {
        postBody: `id_token=${encodeURIComponent(idToken)}&providerId=google.com`,
        requestUri: 'http://localhost',
        returnSecureToken: true,
        returnIdpCredential: true,
      },
    },
  );
  const data = (await response.json()) as { idToken?: string };
  if (!data.idToken) throw new Error('El emulador de Auth no entregó token');
  return data.idToken;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await clearData(request);
});

test('sin sesión, Cobrar manda a entrar y la API rechaza el cobro', async ({ page }) => {
  await page.goto('/cobrar');
  await expect(page).toHaveURL(/\/entrar\?next=/);
  const response = await page.request.post('/api/charges', { data: { amount: 25, concept: 'Tacos', method: 'qr' } });
  expect(response.status()).toBe(401);
});

test('una cuenta de Google fuera de la lista no entra', async ({ page }) => {
  const idToken = await googleIdToken(page.request, 'visita@example.test');
  const response = await page.request.post('/api/session', { data: { idToken } });
  expect(response.status()).toBe(403);
  const cookies = await page.context().cookies();
  expect(cookies.find((cookie) => cookie.name === 'deuna_session')).toBeUndefined();
  await page.goto('/cobrar');
  await expect(page).toHaveURL(/\/entrar\?next=/);
});

test('una cuenta de la lista entra, cobra con QR y el pago simulado se marca como recibido', async ({ page }) => {
  const idToken = await googleIdToken(page.request, LISTED);
  const session = await page.request.post('/api/session', { data: { idToken } });
  expect(session.status()).toBe(200);

  await page.goto('/cobrar');
  await expect(page).toHaveURL(/\/cobrar$/);
  const notice = page.getByRole('dialog', { name: 'Cobros de prueba' });
  if (await notice.isVisible().catch(() => false)) await notice.getByRole('button').click();

  const amountTab = page.getByRole('tab', { name: 'Escribir monto' });
  await expect(async () => {
    await amountTab.click();
    await expect(amountTab).toHaveAttribute('aria-selected', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  for (const key of ['2', '5']) await page.getByRole('button', { name: key, exact: true }).click();
  await page.getByPlaceholder('Concepto (opcional)').fill('Tacos de prueba');

  const created = page.waitForResponse((response) => response.url().endsWith('/api/charges') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Mostrar QR' }).click();
  expect((await created).status()).toBe(201);
  await expect(page.getByText('Esperando pago')).toBeVisible();

  await page.getByRole('button', { name: 'Simular pago' }).click();
  await expect(page.getByText('¡Pagado!')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Dinero en tu cuenta, sin comisión')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hacer otro cobro' })).toBeVisible();

  await page.goto('/cobros');
  await expect(page).toHaveURL(/\/cobros$/);
  await expect(page.getByText('Tacos de prueba').first()).toBeVisible();
});
