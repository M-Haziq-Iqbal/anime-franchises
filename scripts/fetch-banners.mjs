// Fetch AniList banner images (landscape artwork) for each franchise's main
// entry and cache them in data/banners.json for the picker's horizontal layout.
//
// Usage: node scripts/fetch-banners.mjs

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const CACHE = path.join(DATA, 'banners.json');
const API = 'https://graphql.anilist.co';
const BATCH = 50;
const REQUEST_GAP_MS = 2100;

const QUERY = `query ($ids: [Int]) {
  Page(page: 1, perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id
      bannerImage
    }
  }
}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchBatch(ids) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    let res;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query: QUERY, variables: { ids } }),
        signal: AbortSignal.timeout(45000),
      });
    } catch (err) {
      console.error(`  network error (attempt ${attempt}): ${err.message}`);
      await sleep(3000 * attempt);
      continue;
    }
    if (res.status === 429) {
      const retry = Number(res.headers.get('retry-after')) || 60;
      console.error(`  429, waiting ${retry}s`);
      await sleep((retry + 2) * 1000);
      continue;
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.data?.Page?.media) {
      console.error(`  HTTP ${res.status} ${JSON.stringify(body?.errors || body).slice(0, 200)} (attempt ${attempt})`);
      await sleep(3000 * attempt);
      continue;
    }
    return body.data.Page.media;
  }
  throw new Error(`Could not fetch banner batch: ${ids.join(',')}`);
}

async function main() {
  const franchises = await readJson(path.join(DATA, 'franchises.json'), []);
  if (!Array.isArray(franchises) || franchises.length === 0) {
    throw new Error('data/franchises.json missing; run scripts/scrape-anilist.mjs first');
  }
  await fs.mkdir(DATA, { recursive: true });
  const banners = await readJson(CACHE, {});
  const ids = [...new Set(franchises.map((f) => f.id))];
  const missing = ids.filter((id) => !(id in banners));
  console.error(`Banners: ${ids.length} franchise ids, ${ids.length - missing.length} cached, ${missing.length} to fetch`);

  let fetched = 0;
  for (let i = 0; i < missing.length; i += BATCH) {
    if (fetched > 0) await sleep(REQUEST_GAP_MS);
    const batch = missing.slice(i, i + BATCH);
    const media = await fetchBatch(batch);
    for (const item of media) banners[item.id] = item.bannerImage || null;
    for (const id of batch) {
      if (!(id in banners)) banners[id] = null;
    }
    fetched += batch.length;
    await fs.writeFile(CACHE, JSON.stringify(banners));
    console.error(`  ${Math.min(i + BATCH, missing.length)}/${missing.length}`);
  }

  const withBanner = ids.filter((id) => banners[id]).length;
  console.error(`Done: ${withBanner}/${ids.length} franchises have a banner image.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
