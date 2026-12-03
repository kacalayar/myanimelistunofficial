import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { AnimeService } from '../services/anime-service.js';

function isTokenValid(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function createSystemRoutes(
  service: AnimeService,
  startedAtMs: number,
  adminToken: string | null = null,
): Hono {
  const app = new Hono();

  app.get('/health', (c) => {
    return c.json({
      status: 'ok',
      mode: service.mode,
      uptimeSeconds: Math.round((Date.now() - startedAtMs) / 1000),
    });
  });

  app.get('/api/stats', (c) => {
    return c.json({
      mode: service.mode,
      uptimeSeconds: Math.round((Date.now() - startedAtMs) / 1000),
      cache: service.getCacheStats(),
    });
  });

  app.post('/api/cache/clear', (c) => {
    if (!adminToken) {
      return c.json({ status: 403, message: 'ADMIN_TOKEN is not configured on this server' }, 403);
    }
    const authHeader = c.req.header('Authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const headerToken = c.req.header('X-Admin-Token')?.trim() || bearer;

    if (!isTokenValid(headerToken, adminToken)) {
      return c.json({ status: 401, message: 'Unauthorized' }, 401);
    }

    service.clearCache();
    return c.json({ status: 'cleared' });
  });

  return app;
}
