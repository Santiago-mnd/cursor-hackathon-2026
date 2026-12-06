import { defineMiddleware } from 'astro:middleware';
import { readSession, sessionMode } from './lib/session';

const PROTECTED_PAGES = ['/cobrar', '/cobros', '/cuenta'];

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
};

function withSecurityHeaders(response: Response): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!response.headers.has(name)) response.headers.set(name, value);
  }
  return response;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const isPage = PROTECTED_PAGES.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const isApi = pathname.startsWith('/api/charges');
  if (!isPage && !isApi && pathname !== '/' && pathname !== '/entrar') return withSecurityHeaders(await next());

  if ((isPage || isApi) && sessionMode === 'unavailable') {
    if (isApi) return Response.json({ error: 'Servicio no disponible.' }, { status: 503 });
    return new Response('Servicio no disponible.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  const user = await readSession(context.cookies);
  if (user) context.locals.user = user;
  if ((isPage || isApi) && !user) {
    if (isApi) return withSecurityHeaders(Response.json({ error: 'Entra con Google para cobrar.' }, { status: 401 }));
    return withSecurityHeaders(context.redirect(`/entrar?next=${encodeURIComponent(pathname)}`));
  }
  return withSecurityHeaders(await next());
});
