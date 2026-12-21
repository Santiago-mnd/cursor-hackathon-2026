import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Webhook } from 'standardwebhooks';

const PROJECT = 'demo-deuna';
const PORT = 4411;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const COOKIE = 'deuna_session';
const LISTED = 'ana@example.test';
const PER_HOUR = 30;
const MAX_WAITING = 5;
const WEBHOOK_SECRET = `whsec_${randomBytes(32).toString('base64')}`;

if (!AUTH_HOST || !FIRESTORE_HOST) throw new Error('Estas pruebas solo corren contra los emuladores (pnpm test:integration).');

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const FAKE_SERVICE_ACCOUNT = JSON.stringify({
  type: 'service_account',
  project_id: PROJECT,
  private_key: privateKey,
  client_email: `pruebas@${PROJECT}.iam.gserviceaccount.com`,
});

const BASE_ENV: Record<string, string> = {
  PUBLIC_FIREBASE_API_KEY: 'demo',
  PUBLIC_FIREBASE_AUTH_DOMAIN: `${PROJECT}.firebaseapp.com`,
  PUBLIC_FIREBASE_PROJECT_ID: PROJECT,
  PUBLIC_FIREBASE_APP_ID: 'demo',
  GCLOUD_PROJECT: PROJECT,
};

let server: ChildProcess | null = null;
let counter = 0;

async function startServer(env: Record<string, string>): Promise<void> {
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('PEY_') && name !== 'FIREBASE_SERVICE_ACCOUNT' && name !== 'ALLOWED_VENDOR_EMAILS'),
  );
  const child = spawn('pnpm', ['exec', 'astro', 'dev', '--port', String(PORT), '--host', '127.0.0.1', '--ignore-lock'], {
    env: { ...clean, ...BASE_ENV, ...env },
    detached: true,
    stdio: 'ignore',
  });
  server = child;
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`El servidor de pruebas terminó con código ${child.exitCode}`);
    const ready = await fetch(`${ORIGIN}/entrar`, { redirect: 'manual' }).then((response) => response.status === 200, () => false);
    if (ready) return;
    if (Date.now() > deadline) throw new Error('El servidor de pruebas no arrancó a tiempo');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function stopServer(): Promise<void> {
  const child = server;
  server = null;
  if (!child?.pid) return;
  const closed = new Promise((resolve) => child.once('exit', resolve));
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    return;
  }
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 8000))]);
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {}
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const busy = await fetch(`${ORIGIN}/entrar`).then(() => true, () => false);
    if (!busy) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function clearData(): Promise<void> {
  await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}

async function googleIdToken(email: string, verified = true): Promise<string> {
  counter += 1;
  const idToken = JSON.stringify({ sub: `google-${counter}`, email, email_verified: verified });
  const response = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      postBody: `id_token=${encodeURIComponent(idToken)}&providerId=google.com`,
      requestUri: 'http://localhost',
      returnSecureToken: true,
      returnIdpCredential: true,
    }),
  });
  const data = (await response.json()) as { idToken?: string };
  if (!data.idToken) throw new Error(`El emulador de Auth no entregó token: ${JSON.stringify(data)}`);
  return data.idToken;
}

async function mintCookie(idToken: string): Promise<string> {
  const response = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}:createSessionCookie`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ idToken, validDuration: '3600' }),
  });
  const data = (await response.json()) as { sessionCookie?: string };
  if (!data.sessionCookie) throw new Error(`El emulador de Auth no entregó cookie: ${JSON.stringify(data)}`);
  return `${COOKIE}=${data.sessionCookie}`;
}

async function openSession(idToken: string): Promise<{ status: number; cookie: string }> {
  const response = await fetch(`${ORIGIN}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  const value = response.headers.getSetCookie().find((entry) => entry.startsWith(`${COOKIE}=`))?.split(';')[0] ?? '';
  return { status: response.status, cookie: value };
}

function createCharge(cookie: string, body: Record<string, unknown> = { amount: 25, concept: 'Tacos', method: 'qr' }): Promise<Response> {
  return fetch(`${ORIGIN}/api/charges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function chargeId(response: Response): Promise<string> {
  return ((await response.json()) as { id: string }).id;
}

function page(path: string, cookie = ''): Promise<Response> {
  return fetch(`${ORIGIN}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
}

function simulatePaid(cookie: string, id: string): Promise<Response> {
  return fetch(`${ORIGIN}/api/charges/${id}/simulate-paid`, { method: 'POST', headers: cookie ? { Cookie: cookie } : {} });
}

function sendNotice(eventId: string, event: Record<string, unknown>): Promise<Response> {
  const payload = JSON.stringify(event);
  const sentAt = new Date();
  return fetch(`${ORIGIN}/api/webhooks/pey`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': eventId,
      'webhook-timestamp': String(Math.floor(sentAt.getTime() / 1000)),
      'webhook-signature': new Webhook(WEBHOOK_SECRET).sign(eventId, sentAt, payload),
    },
    body: payload,
  });
}

async function storedNotice(eventId: string): Promise<{ updateTime: string; fields: Record<string, unknown> }> {
  const response = await fetch(`http://${FIRESTORE_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/webhookEvents/${eventId}`, {
    headers: { Authorization: 'Bearer owner' },
  });
  assert.equal(response.status, 200);
  return (await response.json()) as { updateTime: string; fields: Record<string, unknown> };
}

function paymentNotice(peyRef: string): Record<string, unknown> {
  return {
    type: 'codi.qr.payment_received',
    codiQrId: peyRef,
    transactionId: '01TESTTRANSACTION000000000',
    datePaid: 1790000000,
    amount: 25,
    concept: 'Tacos',
    payerName: 'Persona Inventada',
    metadata: { clabe: '000000000000000000', bankCode: 99999, externalMetadata: { note: 'dato inventado' } },
  };
}

describe('con lista de cuentas y cobros simulados', () => {
  before(async () => {
    await clearData();
    await startServer({ PEY_MOCK: 'true', FIREBASE_SERVICE_ACCOUNT: FAKE_SERVICE_ACCOUNT, ALLOWED_VENDOR_EMAILS: ` ${LISTED.toUpperCase()} , otra@example.test` });
  });
  after(stopServer);

  it('sin sesión no se crean cobros y las páginas mandan a entrar', async () => {
    assert.equal((await createCharge('')).status, 401);
    const response = await page('/cobrar');
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /^\/entrar\?next=/);
  });

  it('una cuenta de Google fuera de la lista no abre sesión', async () => {
    const { status, cookie } = await openSession(await googleIdToken('visita@example.test'));
    assert.equal(status, 403);
    assert.equal(cookie, '');
  });

  it('una cuenta de la lista con el correo sin verificar no abre sesión', async () => {
    const { status } = await openSession(await googleIdToken(LISTED, false));
    assert.equal(status, 403);
  });

  it('una cookie vigente de una cuenta fuera de la lista ya no sirve', async () => {
    const cookie = await mintCookie(await googleIdToken('visita@example.test'));
    assert.equal((await createCharge(cookie)).status, 401);
    assert.equal((await page('/cobrar', cookie)).status, 302);
    assert.equal((await page('/entrar', cookie)).status, 200);
  });

  it('una cuenta de la lista entra, ve sus páginas y cobra', async () => {
    const { status, cookie } = await openSession(await googleIdToken(LISTED));
    assert.equal(status, 200);
    assert.notEqual(cookie, '');
    for (const path of ['/cobrar', '/cobros', '/cuenta']) assert.equal((await page(path, cookie)).status, 200, path);
    const created = await createCharge(cookie);
    assert.equal(created.status, 201);
    const id = await chargeId(created);
    const status1 = await fetch(`${ORIGIN}/api/charges/${id}`, { headers: { Cookie: cookie } });
    assert.equal(((await status1.json()) as { status: string }).status, 'waiting');
    assert.equal((await simulatePaid(cookie, id)).status, 200);
    const status2 = await fetch(`${ORIGIN}/api/charges/${id}`, { headers: { Cookie: cookie } });
    assert.equal(((await status2.json()) as { status: string }).status, 'paid');
    assert.equal((await createCharge(cookie, { amount: 10, concept: '', method: 'phone', phoneNumber: '5512345678' })).status, 201);
    assert.equal((await createCharge(cookie, { amount: 0, method: 'qr' })).status, 400);
  });

  it(`una cuenta no junta más de ${MAX_WAITING} cobros en espera, y al pagarse uno se libera el lugar`, async () => {
    await clearData();
    const { cookie } = await openSession(await googleIdToken(LISTED));
    const ids: string[] = [];
    for (let index = 0; index < MAX_WAITING; index += 1) {
      const response = await createCharge(cookie);
      assert.equal(response.status, 201, `cobro ${index + 1}`);
      ids.push(await chargeId(response));
    }
    const blocked = await createCharge(cookie);
    assert.equal(blocked.status, 429);
    assert.equal(typeof ((await blocked.json()) as { error?: unknown }).error, 'string');
    assert.equal((await simulatePaid(cookie, ids[0]!)).status, 200);
    assert.equal((await createCharge(cookie)).status, 201);
    assert.equal((await createCharge(cookie)).status, 429);
  });

  it(`una cuenta no crea más de ${PER_HOUR} cobros por hora, aunque los anteriores ya estén pagados`, async () => {
    await clearData();
    const { cookie } = await openSession(await googleIdToken(LISTED));
    for (let index = 0; index < PER_HOUR; index += 1) {
      const response = await createCharge(cookie);
      assert.equal(response.status, 201, `cobro ${index + 1}`);
      assert.equal((await simulatePaid(cookie, await chargeId(response))).status, 200);
    }
    assert.equal((await createCharge(cookie)).status, 429);
  });

  it('el límite es por cuenta: otra cuenta de la lista sigue cobrando', async () => {
    const { cookie } = await openSession(await googleIdToken('otra@example.test'));
    assert.equal((await createCharge(cookie)).status, 201);
  });

  it('las solicitudes simultáneas no rebasan el máximo en espera', async () => {
    await clearData();
    const { cookie } = await openSession(await googleIdToken(LISTED));
    const responses = await Promise.all(Array.from({ length: MAX_WAITING + 4 }, () => createCharge(cookie)));
    assert.equal(responses.filter((response) => response.status === 201).length, MAX_WAITING);
    assert.equal(responses.filter((response) => response.status === 429).length, 4);
  });
});

describe('sin lista de cuentas y con cobros reales', () => {
  before(async () => {
    await clearData();
    await startServer({ PEY_MOCK: 'false', FIREBASE_SERVICE_ACCOUNT: FAKE_SERVICE_ACCOUNT });
  });
  after(stopServer);

  it('ninguna cuenta abre sesión ni crea cobros', async () => {
    const idToken = await googleIdToken(LISTED);
    assert.equal((await openSession(idToken)).status, 403);
    assert.equal((await createCharge(await mintCookie(idToken))).status, 401);
  });
});

describe('sin lista de cuentas, en desarrollo y con cobros simulados', () => {
  before(async () => {
    await clearData();
    await startServer({ PEY_MOCK: 'true', FIREBASE_SERVICE_ACCOUNT: FAKE_SERVICE_ACCOUNT });
  });
  after(stopServer);

  it('cualquier cuenta de Google entra y cobra, con los mismos límites', async () => {
    const { status, cookie } = await openSession(await googleIdToken('quien-sea@example.test'));
    assert.equal(status, 200);
    for (let index = 0; index < MAX_WAITING; index += 1) assert.equal((await createCharge(cookie)).status, 201);
    assert.equal((await createCharge(cookie)).status, 429);
  });
});

describe('modo local: en desarrollo y sin cuenta de servicio', () => {
  before(async () => {
    await startServer({ PEY_MOCK: 'true' });
  });
  after(stopServer);

  it('se cobra sin sesión, en memoria y con los mismos límites', async () => {
    assert.equal((await page('/cobrar')).status, 200);
    const ids: string[] = [];
    for (let index = 0; index < MAX_WAITING; index += 1) {
      const response = await createCharge('');
      assert.equal(response.status, 201);
      ids.push(await chargeId(response));
    }
    assert.equal((await createCharge('')).status, 429);
    assert.equal((await simulatePaid('', ids[0]!)).status, 200);
    assert.equal((await createCharge('')).status, 201);
  });
});

describe('avisos de pago firmados', () => {
  before(async () => {
    await clearData();
    await startServer({
      PEY_MOCK: 'true',
      PEY_API_KEY: '',
      PEY_CHARGE_CAP: '',
      PEY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      FIREBASE_SERVICE_ACCOUNT: FAKE_SERVICE_ACCOUNT,
      ALLOWED_VENDOR_EMAILS: LISTED,
    });
  });
  after(stopServer);

  it('marca el cobro como pagado y del aviso solo guarda los campos de la lista', async () => {
    const { cookie } = await openSession(await googleIdToken(LISTED));
    const charge = (await (await createCharge(cookie)).json()) as { id: string; peyRef: string };
    const response = await sendNotice('msg_lista', paymentNotice(charge.peyRef));
    assert.equal(response.status, 200);
    const current = await fetch(`${ORIGIN}/api/charges/${charge.id}`, { headers: { Cookie: cookie } });
    assert.equal(((await current.json()) as { status: string }).status, 'paid');

    const { fields } = await storedNotice('msg_lista');
    assert.doesNotMatch(JSON.stringify(fields), /\d{18}/);
    assert.deepEqual(Object.keys(fields).sort(), ['event', 'receivedAt']);
    assert.deepEqual(fields['event'], {
      mapValue: {
        fields: {
          type: { stringValue: 'codi.qr.payment_received' },
          codiQrId: { stringValue: charge.peyRef },
          transactionId: { stringValue: '01TESTTRANSACTION000000000' },
          datePaid: { integerValue: '1790000000' },
        },
      },
    });
  });

  it('un aviso repetido se reconoce y no se vuelve a guardar', async () => {
    const first = await sendNotice('msg_repetido', paymentNotice('SINCOBRO'));
    assert.equal(await first.text(), 'ok');
    const saved = await storedNotice('msg_repetido');

    const second = await sendNotice('msg_repetido', paymentNotice('SINCOBRO'));
    assert.equal(second.status, 200);
    assert.equal(await second.text(), 'duplicado');
    assert.equal((await storedNotice('msg_repetido')).updateTime, saved.updateTime);
  });
});
