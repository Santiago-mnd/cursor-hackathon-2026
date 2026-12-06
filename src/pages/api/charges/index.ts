import type { APIRoute } from 'astro';
import { ChargeInputError, createCharge, parseNewCharge } from '../../../lib/charges';
import { ChargeLimitError } from '../../../lib/limits';
import { PeyError } from '../../../lib/pey';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const input = parseNewCharge(await request.json().catch(() => null));
    const charge = await createCharge(input, locals.user!.uid);
    return Response.json(charge, { status: 201 });
  } catch (error) {
    if (error instanceof ChargeInputError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ChargeLimitError) {
      const message =
        error.reason === 'hour'
          ? 'Llegaste al límite de cobros por hora. Intenta más tarde.'
          : 'Tienes varios cobros en espera. Espera a que se paguen o venzan.';
      return Response.json({ error: message }, { status: 429 });
    }
    if (error instanceof PeyError) {
      console.error('pey', error.status, error.body);
      return Response.json({ error: 'No se pudo crear el cobro.' }, { status: 502 });
    }
    console.error(error);
    return Response.json({ error: 'No se pudo crear el cobro.' }, { status: 500 });
  }
};
