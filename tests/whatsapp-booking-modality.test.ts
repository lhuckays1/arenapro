import assert from 'node:assert/strict';
import test from 'node:test';
import handler, { matchesCourtLabel } from '../api/whatsapp/agent.js';
import type { ApiRequest, ApiResponse } from '../src/server/whatsapp.js';

const beachCourt = 'Quadra Demo 1 — Areia';
const beachCourtId = 'de000000-0000-4000-8000-000000000002';
const footvolleyCourtId = 'de000000-0000-4000-8000-000000000003';
const startAt = '2026-12-03T22:00:00Z';

test('known spellings of Beach Tennis match without merging other sports', () => {
  for (const spelling of ['Beach Tenis', 'Beach Tênis', 'Beach Tennis', ' BEACH  TÊNIS ']) {
    assert.equal(matchesCourtLabel(beachCourt, 'Beach Tennis', 'Quadra Demo 1', spelling), true);
    assert.equal(matchesCourtLabel(beachCourt, 'Beach Tennis', `${beachCourt} (${spelling.trim()})`, spelling), true);
    assert.equal(matchesCourtLabel('Quadra Demo 2', 'Futevôlei', 'Quadra Demo 2', spelling), false);
  }
  assert.equal(matchesCourtLabel(beachCourt, 'Beach Tennis', beachCourt, 'Tênis'), false);
  assert.equal(matchesCourtLabel(beachCourt, 'Beach Tennis', beachCourt, 'Futevôlei'), false);
  assert.equal(matchesCourtLabel('Quadra Demo 1 — Beach Tenis', 'Areia', 'Quadra Demo 1', 'Beach Tennis'), true);
});

test('offer API accepts the exact Beach Tênis payload from the failed turn at 19h', async (t) => {
  const env = { VITE_SUPABASE_URL: 'https://test.invalid', VITE_SUPABASE_ANON_KEY: 'test-key' };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }

  const mockOffer = { price: 90, confirmation_code: 'A1B2C3D4' };
  const offerCalls: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const endpoint = new URL(String(url)).pathname.split('/').at(-1);
    if (endpoint === 'whatsapp_authorize_instance') {
      return Response.json([{ arena_id: 'demo', timezone: 'America/Sao_Paulo' }]);
    }
    if (endpoint === 'whatsapp_get_availability') {
      assert.equal(JSON.parse(String(init?.body)).p_date, '2026-12-03');
      return Response.json([
        { court_id: footvolleyCourtId, court_name: 'Quadra Demo 2', modality: 'Futevôlei', start_at: startAt },
        { court_id: beachCourtId, court_name: beachCourt, modality: 'Beach Tennis', start_at: startAt },
      ]);
    }
    if (endpoint === 'whatsapp_create_booking_period_offer') {
      offerCalls.push(JSON.parse(String(init?.body)));
      return Response.json(mockOffer);
    }
    throw new Error(`Unexpected RPC: ${endpoint}`);
  });

  async function request(modality: string, courtName: string, time = '19:00') {
    const req = {
      method: 'POST',
      headers: { 'x-arenapro-webhook': 'a'.repeat(64) },
      body: {
        action: 'create_offer',
        instanceName: `arenapro-${'a'.repeat(32)}`,
        senderPhone: '5500000000000',
        customerName: 'Cliente Teste',
        durationHours: 1,
        availabilityDate: '2026-12-03',
        time,
        courtName,
        modality,
      },
    } as unknown as ApiRequest;
    let statusCode: number | undefined;
    let body: unknown;
    const res = {
      status(code: number) { statusCode = code; return this; },
      json(payload: unknown) { body = payload; },
    } as unknown as ApiResponse;
    await handler(req, res);
    return { statusCode, body };
  }

  assert.deepEqual(await request('Beach Tênis', 'Quadra Demo 1'), {
    statusCode: 200, body: { offer: mockOffer },
  });
  assert.equal(offerCalls[0]?.p_court_id, beachCourtId);
  assert.equal(offerCalls[0]?.p_start_at, startAt);
  assert.equal((await request('Beach Tenis', 'Quadra Demo 2')).statusCode, 409);
  assert.deepEqual(await request('Beach Tenis', 'Quadra Demo 1', '20:00'), {
    statusCode: 200, body: { offer: null, reason: 'slot_unavailable' },
  });
  assert.equal(offerCalls.length, 1);
});
