import { generateKeyPairSync } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

export const APP_PORT = 4412;
export const PROJECT = 'demo-deuna';
export const LISTED = 'ana@example.test';

if (!process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Las pruebas e2e solo corren contra los emuladores (pnpm test:e2e).');
}

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: `pnpm exec astro dev --port ${APP_PORT} --host 127.0.0.1 --ignore-lock`,
    url: `http://127.0.0.1:${APP_PORT}/entrar`,
    env: {
      PUBLIC_FIREBASE_API_KEY: 'demo',
      PUBLIC_FIREBASE_AUTH_DOMAIN: `${PROJECT}.firebaseapp.com`,
      PUBLIC_FIREBASE_PROJECT_ID: PROJECT,
      PUBLIC_FIREBASE_APP_ID: 'demo',
      GCLOUD_PROJECT: PROJECT,
      PEY_MOCK: 'true',
      PEY_API_KEY: '',
      PEY_CHARGE_CAP: '',
      ALLOWED_VENDOR_EMAILS: `${LISTED},otra@example.test`,
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
        type: 'service_account',
        project_id: PROJECT,
        private_key: privateKey,
        client_email: `pruebas@${PROJECT}.iam.gserviceaccount.com`,
      }),
    },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
