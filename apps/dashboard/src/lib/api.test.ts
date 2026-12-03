import { describe, expect, it } from 'vitest';
import { ApiError, createApi } from './api';
import { makeState } from './testing';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe('createApi', () => {
  it('sends the bearer token and validates the state', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const api = createApi('t0ken', (url, init) => {
      calls.push([url, init]);
      return Promise.resolve(json(200, makeState()));
    });
    const state = await api.state();
    expect(state.counts.open).toBe(0);
    expect(new Headers(calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer t0ken');
  });

  it('rejects a state that does not match the schema', async () => {
    const api = createApi('t', () => Promise.resolve(json(200, { nope: true })));
    await expect(api.state()).rejects.toBeInstanceOf(ApiError);
  });

  it('maps 429 to ApiError with Retry-After seconds', async () => {
    const api = createApi('t', () =>
      Promise.resolve(json(429, { error: 'Too many scans' }, { 'retry-after': '12' })),
    );
    const err = await api.scan().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, retryAfter: 12 });
  });
});
