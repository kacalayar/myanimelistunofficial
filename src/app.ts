import { serveStatic } from '@hono/node-server/serve-static';
import { OpenAPIHono } from '@hono/zod-openapi';
import { apiReference } from '@scalar/hono-api-reference';
import { cors } from 'hono/cors';
import type { AnimeService } from './services/anime-service.js';
import type { ExtraService } from './services/extra-service.js';
import { UpstreamError } from './upstream/rate-queue.js';
import { createAnimeRoutes } from './routes/anime.js';
import { createCharacterRoutes } from './routes/characters.js';
import { createCommunityRoutes } from './routes/community.js';
import { createDiscoveryRoutes } from './routes/discovery.js';
import { createMangaRoutes } from './routes/manga.js';
import { createNewsRoutes } from './routes/news.js';
import { createPeopleRoutes } from './routes/people.js';
import { createProducerRoutes } from './routes/producers.js';
import { createSeasonRoutes } from './routes/seasons.js';
import { createSystemRoutes } from './routes/system.js';
import { createTopRoutes } from './routes/top.js';

export interface CreateAppOptions {
  adminToken?: string | null;
  rateLimitMaxPerMin?: number;
}

export function createApp(
  service: AnimeService,
  extra?: ExtraService,
  options: CreateAppOptions = {},
): OpenAPIHono {
  const startedAtMs = Date.now();
  const app = new OpenAPIHono();
  const maxPerMin = options.rateLimitMaxPerMin ?? 120;
  const ipHits = new Map<string, { count: number; resetAt: number }>();

  app.use('*', cors());

  app.use('*', async (c, next) => {
    const start = performance.now();
    await next();
    const durationMs = Math.round(performance.now() - start);
    c.header('X-Response-Time', `${durationMs}ms`);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
  });

  app.use('/v4/*', async (c, next) => {
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0].trim() ||
      c.req.header('x-real-ip') ||
      'local';
    const now = Date.now();
    if (ipHits.size > 5000) {
      for (const [k, v] of ipHits) {
        if (v.resetAt <= now) ipHits.delete(k);
      }
    }
    const entry = ipHits.get(ip);
    if (!entry || entry.resetAt <= now) {
      ipHits.set(ip, { count: 1, resetAt: now + 60_000 });
    } else if (entry.count >= maxPerMin) {
      return c.json({ status: 429, type: 'RateLimitError', message: 'Too many requests' }, 429);
    } else {
      entry.count += 1;
    }
    return next();
  });

  app.onError((err, c) => {
    if (err instanceof UpstreamError) {
      const status = err.statusCode === 404 ? 404 : 502;
      return c.json(
        {
          status,
          type: 'UpstreamError',
          message: status === 404 ? 'Resource not found' : 'Upstream request failed',
        },
        status,
      );
    }

    console.error('[InternalError]', err);
    return c.json(
      {
        status: 500,
        type: 'InternalError',
        message: 'Internal Server Error',
      },
      500,
    );
  });

  app.route('/', createSystemRoutes(service, startedAtMs, options.adminToken ?? null));
  app.route('/', createAnimeRoutes(service, extra));
  app.route('/', createMangaRoutes(service, extra));
  app.route('/', createNewsRoutes(service));
  app.route('/', createTopRoutes(service, extra));
  app.route('/', createSeasonRoutes(service, extra));
  if (extra) {
    app.route('/', createCharacterRoutes(extra));
    app.route('/', createPeopleRoutes(extra));
    app.route('/', createProducerRoutes(extra));
    app.route('/', createDiscoveryRoutes(extra));
    app.route('/', createCommunityRoutes(extra));
  }

  app.doc('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'MAL Unofficial API',
      version: '1.0.0',
      description:
        'Fast, timeout-resistant Unofficial MyAnimeList API (Jikan v4 compatible) powered by Hybrid MAL API v2 + Scraper, Singleflight, and SQLite SWR Cache.',
    },
  });

  app.get(
    '/docs',
    apiReference({
      spec: { url: '/openapi.json' },
      theme: 'purple',
    }),
  );

  app.use('/*', serveStatic({ root: './public' }));

  return app;
}
