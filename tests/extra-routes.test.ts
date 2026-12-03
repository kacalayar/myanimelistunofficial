import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { SwrCache } from '../src/cache/sqlite-swr.js';
import { AnimeService } from '../src/services/anime-service.js';
import { ExtraService } from '../src/services/extra-service.js';
import { MalScraper } from '../src/upstream/mal-scraper.js';
import { MalWebClient } from '../src/upstream/mal-web-client.js';
import { RateLimitedQueue } from '../src/upstream/rate-queue.js';
import { DiscoveryScraper } from '../src/upstream/scrapers/discovery-scraper.js';
import { EntitiesScraper } from '../src/upstream/scrapers/entities-scraper.js';
import { SubresourcesScraper } from '../src/upstream/scrapers/subresources-scraper.js';

function createTestHarness() {
  const cache = new SwrCache({ dbPath: ':memory:', freshTtlMs: 60_000, staleTtlMs: 120_000 });
  const queue = new RateLimitedQueue(2, 0);
  const web = new MalWebClient(queue, 5000);
  const animeService = new AnimeService(cache, null, new MalScraper(web, 5000));
  const subresources = new SubresourcesScraper(web);
  const discovery = new DiscoveryScraper(web);
  const entities = new EntitiesScraper(web);
  const extra = new ExtraService(cache, animeService, subresources, discovery, entities);
  const app = createApp(animeService, extra, { adminToken: 'test-token', rateLimitMaxPerMin: 100 });
  return { cache, animeService, subresources, discovery, entities, extra, app };
}

describe('System, Discovery, Community & ExtraService routes', () => {
  it('serves /health and /api/stats from system.ts', async () => {
    const { app, cache } = createTestHarness();

    const healthRes = await app.request('/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { status: string; mode: string };
    expect(health.status).toBe('ok');
    expect(health.mode).toBe('scraper');

    const statsRes = await app.request('/api/stats');
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as { cache: { totalEntries: number } };
    expect(stats.cache.totalEntries).toBe(0);

    cache.close();
  });

  it('serves /v4/schedules and /v4/genres/anime from discovery.ts and caches results', async () => {
    const { app, discovery, cache } = createTestHarness();

    const spySchedules = vi.spyOn(discovery, 'getSchedules').mockResolvedValue([
      {
        mal_id: 1,
        url: 'https://myanimelist.net/anime/1',
        images: { jpg: { image_url: null } },
        trailer: { youtube_id: null, url: null, embed_url: null },
        approved: true,
        title: 'Test Monday Show',
        title_english: null,
        title_japanese: null,
        title_synonyms: [],
        titles: [{ type: 'Default', title: 'Test Monday Show' }],
        type: 'TV',
        source: null,
        episodes: 12,
        status: null,
        airing: true,
        aired: {
          from: null,
          to: null,
          prop: { from: { day: null, month: null, year: null }, to: { day: null, month: null, year: null } },
          string: null,
        },
        duration: null,
        rating: null,
        score: 8.1,
        scored_by: null,
        rank: null,
        popularity: null,
        members: 1000,
        favorites: null,
        synopsis: null,
        background: null,
        season: null,
        year: null,
        broadcast: { day: null, time: null, timezone: null, string: null },
        producers: [],
        licensors: [],
        studios: [],
        genres: [{ mal_id: 1, type: 'anime', name: 'Action', url: 'https://myanimelist.net/anime/genre/1' }],
        explicit_genres: [],
        themes: [],
        demographics: [],
      },
    ]);

    const res1 = await app.request('/v4/schedules?filter=monday&sfw=true');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Cache')).toBe('MISS');
    const json1 = (await res1.json()) as { data: Array<{ title: string }> };
    expect(json1.data[0].title).toBe('Test Monday Show');

    const res2 = await app.request('/v4/schedules?filter=monday&sfw=true');
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Cache')).toBe('HIT');
    expect(spySchedules).toHaveBeenCalledTimes(1);

    vi.spyOn(discovery, 'getGenres').mockResolvedValue([
      { mal_id: 1, name: 'Action', url: 'https://myanimelist.net/anime/genre/1', count: 5000 },
    ]);
    const genresRes = await app.request('/v4/genres/anime');
    expect(genresRes.status).toBe(200);
    const genresJson = (await genresRes.json()) as { data: Array<{ name: string }> };
    expect(genresJson.data[0].name).toBe('Action');

    cache.close();
  });

  it('serves /v4/users/:username and /v4/clubs/:id from community.ts', async () => {
    const { app, entities, cache } = createTestHarness();

    vi.spyOn(entities, 'getUserProfile').mockResolvedValue({
      username: 'Xinil',
      url: 'https://myanimelist.net/profile/Xinil',
      images: { jpg: { image_url: null } },
      last_online: 'Now',
      about: 'MAL creator',
    });

    const userRes = await app.request('/v4/users/Xinil');
    expect(userRes.status).toBe(200);
    const userJson = (await userRes.json()) as { data: { username: string } };
    expect(userJson.data.username).toBe('Xinil');

    vi.spyOn(entities, 'getClubById').mockResolvedValue({
      mal_id: 1,
      url: 'https://myanimelist.net/clubs.php?cid=1',
      name: 'Cowboy Bebop Club',
      members: 1200,
    });

    const clubRes = await app.request('/v4/clubs/1');
    expect(clubRes.status).toBe(200);
    const clubJson = (await clubRes.json()) as { data: { name: string } };
    expect(clubJson.data.name).toBe('Cowboy Bebop Club');

    cache.close();
  });
});
