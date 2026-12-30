import type { PrivacyTier } from '@optima/core-schema';
import type { Context } from 'hono';
import { defineMiddleware } from 'hono/handler';
import type { AppEnv } from '../types.ts';
import type { TokenRegistry } from './registry.ts';
import { tierScope, type CapabilityScope } from './scopes.ts';

const BEARER = /^Bearer[ ]+([\x21-\x7e]{1,512})$/i;

/** Rejects requests without a valid `Authorization: Bearer <token>` header (401). */
export function requireAuth(registry: TokenRegistry) {
  return defineMiddleware<AppEnv>(async (c, next) => {
    const match = BEARER.exec(c.req.header('Authorization') ?? '');
    const auth = match?.[1] ? registry.authenticate(match[1]) : null;
    if (!auth) {
      c.header('WWW-Authenticate', 'Bearer realm="optima"');
      c.header('Cache-Control', 'no-store');
      return c.json({ error: 'unauthorized' }, 401);
    }
    c.set('auth', auth);
    // Set up front so every downstream response (403/4xx/5xx included) inherits it; re-applied
    // afterwards for handlers that return a raw Response.
    c.header('Cache-Control', 'no-store');
    await next();
    c.header('Cache-Control', 'no-store');
    return undefined;
  });
}

/** Rejects authenticated tokens that lack a route capability scope (403). */
export function requireScope(scope: CapabilityScope) {
  return defineMiddleware<AppEnv>(async (c, next) => {
    if (!c.var.auth.scopes.has(scope)) {
      return c.json({ error: 'forbidden', required_scope: scope }, 403);
    }
    await next();
    return undefined;
  });
}

export function hasTier(c: Context<AppEnv>, tier: PrivacyTier): boolean {
  return c.var.auth.scopes.has(tierScope(tier));
}

export function forbiddenTier(c: Context<AppEnv>, tier: PrivacyTier): Response {
  return c.json({ error: 'forbidden', required_scope: tierScope(tier) }, 403);
}
