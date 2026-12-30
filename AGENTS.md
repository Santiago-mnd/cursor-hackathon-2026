# AGENTS.md

Cómo se trabaja en este repo.

## Stack
- Astro 7 en modo servidor con `@astrojs/vercel`, islas de Svelte 5 (runas) y Tailwind v4.
- Firebase Auth con Google (cookie de sesión `deuna_session`, HttpOnly) y Firestore, en plan Spark. Sin Functions por ahora.
- TypeScript estricto y pnpm. Nada de npm ni de JavaScript.

## Capas
- `src/pages`: rutas y endpoints (`api/`). Piden datos y llaman a `lib`.
- `src/layouts`: esqueleto de página con la meta de cada ruta.
- `src/templates`: composición de un tipo de página.
- `src/components`: piezas de UI sin acceso a datos.
- `src/lib`: lógica. `pey.ts` (cliente de la API y consulta de pago), `charges.ts` (crear cobros y tope), `webhook.ts` (firma Standard Webhooks), `session.ts` (sesión), `register.svelte.ts` (catálogo en el navegador), `firebase/admin.ts` (solo servidor) y `firebase/client.ts` (navegador).
- `src/styles/global.css`: los tokens viven en `@theme` y no se repiten.

## Seguridad
- La llave de pey y la cuenta de servicio de Firebase solo existen en el servidor (`astro:env/server`).
- El cliente nunca escribe cobros ni transacciones: lo hace el servidor con el Admin SDK. Las reglas están en `firestore.rules`.
- No se guarda la CLABE completa: solo el `bankAccountId` de pey y los últimos 4 dígitos.
- Quién cobra (6-dic-2026, rama `fix/security-2026-12-06`, sin desplegar): solo las cuentas de Google cuyo correo verificado está en `ALLOWED_VENDOR_EMAILS`. Se revisa al abrir sesión y en cada petición, así que una cookie vigente de una cuenta que no está en la lista deja de servir. Si la variable falta o está vacía, nadie entra; la única excepción es `pnpm dev` con `PEY_MOCK=true`. La lógica vive en `src/lib/access.ts`.
- Límite por vendedor en el servidor (`src/lib/limits.ts`): 30 cobros por hora y 5 en espera a la vez. Se cuenta en `vendorLimits/{uid}` dentro de una transacción, antes de llamar a pey; un intento que falla sigue contando para la hora, y un cobro pagado o vencido libera su lugar. Pasado el límite, `POST /api/charges` responde 429.
- Sin `FIREBASE_SERVICE_ACCOUNT`, el modo local (usuario `local` y cobros en memoria) solo existe en `pnpm dev`. En un build de producción las páginas protegidas y `/api/charges` responden 503.
- `src/middleware.ts` pone `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` y `Permissions-Policy` en todas las respuestas del servidor. No lleva `Cross-Origin-Opener-Policy` porque rompería la ventana de Google del login.
- `safeNext` (`src/lib/session.ts`) solo deja pasar rutas del mismo sitio: descarta diagonales invertidas, caracteres de control y todo lo que el navegador resolvería a otro dominio.

## Variables
Ver `.env.example`. Los secretos van en `.env` (ignorado) y en las variables de entorno de Vercel.

- `PEY_MOCK=true`: modo de prueba con «Simular pago». Sin llave y sin `PEY_MOCK`, crear un cobro responde 503.
- `PEY_CHARGE_CAP`: tope de lo que se manda a pey. En producción vale `0.01` mientras dure la demo, porque la llave va ligada a la CLABE de prueba de pey y lo que se paga ahí no se devuelve. Con tope, Cobrar muestra la ventana «Cobros de prueba» y la línea «Cobro real de esta venta».
- Si cambia el texto de la ventana «Cobros de prueba», se sube la versión de `NOTICE_KEY` en `ChargeFlow.svelte` (hoy `deuna.demo-notice.v2`) para que la vea de nuevo quien ya la cerró.
- `ALLOWED_VENDOR_EMAILS`: correos de las cuentas de Google que pueden cobrar, separados por comas. Sin ella, producción rechaza a todos.
- `PEY_BANK_ACCOUNT_ID` es opcional: la llave ya va ligada a una cuenta CoDi.
- Para cargar secretos, el owner corre un script con entrada oculta en otro pane: `~/personal/handoffs/2026-11-14-deuna-pey/save-pey-secrets.ts` (llave) y `save-webhook-secret.ts` (secreto del webhook). Nunca se pegan en el chat.

## pey
- Los webhooks llegan planos: `codiQrId` y `transactionId` vienen en el primer nivel, no dentro de `data`.
- El webhook se registra en el portal de pey: Desarrollador → engrane de la llave → «Crear Secreto de Webhook», con `https://deuna.cattion.com/api/webhooks/pey`. Abrir esa URL en el navegador da 404 porque solo acepta POST.
- Respaldo: mientras un cobro espera, `GET /api/charges/[id]` le pregunta a pey si ya se pagó (`/transaction/codi/qr/{IDC}` o `/transaction/{transactionId}`).
- pey sí tiene entorno de pruebas (`https://api.dev.pey.mx`, portal `portal.dev.mipey.mx`), pero la demo se probó en producción con $0.01 y la CLABE pre-autorizada que pey dio en el evento.
- La API no tiene endpoint para listar cuentas: `GET /bank-account/{id}` pide el id que devolvió `POST /bank-account`. La referencia completa está en `https://docs.pey.mx/openapi.json` y `https://docs.pey.mx/llms.txt`.

## Comandos
- `pnpm dev`: servidor local en el puerto 4400. Astro 7 lo deja en segundo plano: se revisa con `pnpm exec astro dev status` y se apaga con `pnpm exec astro dev stop` al terminar.
- `pnpm build` y `pnpm check`.
- `pnpm test`: pruebas unitarias de `src/lib` (`node --test`). `timeout 500 pnpm test:integration`: levanta los emuladores de Auth (9099) y Firestore (8780) con `firebase.test.json`, arranca `astro dev` en el 4411 con una cuenta de servicio de mentira y prueba sesión, lista de cuentas y límites contra el servidor real; apaga todo al terminar.
- `firebase deploy --only firestore:rules`: publica las reglas.

## Despliegue
- Vercel no está conectado a git. Después del merge, y solo con orden del owner: `vercel deploy --prod --yes` desde `main`.
- Para probar producción sin tocar el dominio: `vercel deploy --prod --skip-domain`, más `vercel curl <ruta> --deployment <url> -- <args de curl>`, que salta la protección. Los errores se leen con `vercel logs <url> --json`.
- El login se prueba en producción, no solo en el VPS: el runtime de Vercel no permite `require()` de módulos ESM.
- No se quita el override `jwks-rsa: ^3.2.2` de `pnpm-workspace.yaml`. jwks-rsa 4 carga jose 6 (solo ESM) y en Vercel rompe el login con `ERR_REQUIRE_ESM`. Node va fijo en 24.x, igual que el VPS.

## Contador de visitas
- Cloudflare Web Analytics, gratis y sin cookies: `src/lib/visit-counter.ts` y `src/components/VisitCounter.astro`. Solo va en la portada y solo se prende en `deuna.cattion.com`; las pantallas de cobro y de cuenta no cargan código de terceros. Usa el código manual de `cattion.com`; las cifras se ven en Cloudflare, en Web Analytics.
- Publicado el 29-dic-2026 desde `release/2026-12-29-visit-counter`, que es lo que ya estaba en línea (`f5c1905`) más el contador: `https://deuna-afq4wtx31-santiagomnds-projects.vercel.app`. Para regresar: `vercel rollback https://deuna-nzdidrkxx-santiagomnds-projects.vercel.app --scope santiagomnds-projects`.
- **`main` todavía no se publica.** Desde el 6-dic-2026 exige `ALLOWED_VENDOR_EMAILS`, que no existe en las variables de producción de Vercel; publicarlo sin ella deja el cobro cerrado para todas las cuentas. Primero se agrega la variable (la decide el owner) y luego se publica.

## Decisiones del owner
- 14-nov-2026: ningún texto público nombra a Mercado Pago; se dice «una app de cobro popular».
- 14-nov-2026: la licencia es solo AGPL-3.0, sin MIT.
- 14-nov-2026: en textos públicos se dice «comercio popular», no «comercio informal». Los datos del INEGI sobre informalidad se citan con sus propios términos.
- 15-nov-2026: mientras todos los cobros lleguen a la cuenta de prueba de pey, se avisa en tres lugares: el footer de la landing (demo del hackatón, $0.01 sin devolución, una sola cuenta de prueba, link al código y «Con tecnología de pey»), la ventana «Cobros de prueba» de Cobrar y la sección «Cuenta para cobros» de Cuenta. Cuando cada vendedor registre su CLABE, se cambian los tres juntos.
