import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ORIGIN, cookieHeader, createTestApp, resetDb, signUp, type TestContext } from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.handle.close();
});
beforeEach(async () => {
  await resetDb(ctx.handle);
});

describe('auth', () => {
  it('signs up, returns the session user, and rejects anonymous requests', async () => {
    const cookie = await signUp(ctx.app, 'ada@example.com');
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('ada@example.com');

    const anon = await ctx.app.inject({ method: 'GET', url: '/api/me' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json().code).toBe('unauthorized');
  });

  it('signs in with the right password only', async () => {
    await signUp(ctx.app, 'bob@example.com', 'right-password-1');
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: ORIGIN },
      payload: { email: 'bob@example.com', password: 'wrong-password-1' },
    });
    expect(bad.statusCode).toBe(401);

    const ok = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: ORIGIN },
      payload: { email: 'bob@example.com', password: 'right-password-1' },
    });
    expect(ok.statusCode).toBe(200);
    const cookie = cookieHeader(ok.headers['set-cookie']);
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.json().user.email).toBe('bob@example.com');
  });

  it('rejects duplicate emails and short passwords', async () => {
    await signUp(ctx.app, 'cy@example.com');
    await expect(signUp(ctx.app, 'cy@example.com')).rejects.toThrow(/sign-up failed/);
    await expect(signUp(ctx.app, 'short@example.com', 'abc')).rejects.toThrow(/sign-up failed/);
  });

  it('signs out', async () => {
    const cookie = await signUp(ctx.app, 'dee@example.com');
    const out = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { cookie, origin: ORIGIN },
    });
    expect(out.statusCode).toBe(200);
    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });
});
