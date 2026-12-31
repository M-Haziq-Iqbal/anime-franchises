// Build the static Stremio catalog addon and AIOMetadata collection layouts
// from the scraped AniList franchise data.
//
// Usage:
//   node scripts/build.mjs --base-url http://127.0.0.1:8787
//   node scripts/build.mjs --base-url https://yourname.github.io/anime-franchises

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const SITE = path.join(ROOT, 'docs');
const COLLECTIONS = path.join(ROOT, 'collections');
const PICKER_SRC = path.join(ROOT, 'picker-src');

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const BASE_URL = arg('base-url', 'http://127.0.0.1:8787').replace(/\/+$/, '');
const MANIFEST_ID = 'com.anilist.animefranchises';
const MANIFEST_ID_SAFE = MANIFEST_ID.replace(/[^a-zA-Z0-9]/g, '_');
const PAGE_SIZE = 20;
const NOW = new Date().toISOString();
const BUILD_TAG = Date.now().toString(36);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}
async function writeJson(file, value, pretty = false) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, pretty ? 2 : 0));
}

function largePoster(url = '') {
  return url.replace(/\/small\.jpg$/, '/large.jpg');
}

function genreList(franchise) {
  const tags = new Map();
  for (const item of franchise.items) {
    for (const tag of item.genres || item.tags || []) {
      tags.set(tag, (tags.get(tag) || 0) + 1);
    }
  }
  return [...tags.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag)
    .slice(0, 20);
}

function catalogId(franchise) {
  return `franchise-${franchise.id}`;
}

function aiometadataId(franchise) {
  const raw = catalogId(franchise).replace(/[^a-zA-Z0-9]/g, '_');
  return `custom.${MANIFEST_ID_SAFE}.anime.${raw}`;
}

function catalogUrl(franchise) {
  return `${BASE_URL}/catalog/anime/${catalogId(franchise)}.json`;
}

function stremioItem(item) {
  const year = ((item.date || item.premiere || '').match(/\b(19|20)\d{2}\b/) || [])[0];
  return {
    id: item.imdbId,
    type: item.type,
    name: item.title,
    poster: largePoster(item.poster),
    posterShape: 'poster',
    genres: item.genres || item.tags || [],
    ...(year ? { releaseInfo: year, year } : {}),
  };
}

function blueprint(franchise, genres) {
  const id = catalogId(franchise);
  const name = franchise.title;
  const extra = [
    { name: 'genre', options: ['None', ...genres], isRequired: true, default: 'None' },
    { name: 'skip' },
  ];
  return {
    id: aiometadataId(franchise),
    type: 'anime',
    name,
    source: 'custom',
    enabled: true,
    showInHome: false,
    cacheTTL: 86400,
    sourceUrl: catalogUrl(franchise),
    genres,
    enableRatingPosters: true,
    manifestData: {
      id,
      type: 'anime',
      name,
      genres,
      extra,
      idPrefixes: ['tt'],
    },
  };
}

function sourceDraft(franchise, genres) {
  return {
    catalogId: aiometadataId(franchise),
    type: 'anime',
    name: franchise.title,
    genre: 'None',
    baseType: 'anime',
    aiometadata: {
      version: 1,
      catalog: blueprint(franchise, genres),
    },
  };
}

function folderDraft(franchise, genres) {
  return {
    id: `folder-${franchise.id}`,
    title: franchise.title,
    shape: 'POSTER',
    hideTitle: false,
    coverImageUrl: largePoster(franchise.items[0]?.poster || ''),
    coverEmoji: '',
    focusGifUrl: '',
    focusGifEnabled: true,
    heroBackdropUrl: '',
    heroVideoUrl: '',
    titleLogoUrl: '',
    sources: [sourceDraft(franchise, genres)],
  };
}

function collectionEntry({ id, title, franchises, showAllTab, genresById, pinToTop = true }) {
  return {
    kind: 'collection',
    id,
    title,
    hideTitle: false,
    backdropImageUrl: '',
    pinToTop,
    focusGlowEnabled: true,
    viewMode: 'TABBED_GRID',
    showAllTab,
    folders: franchises.map((f) => folderDraft(f, genresById.get(f.id) || [])),
  };
}

function layoutFile(entries) {
  return {
    exportType: 'aiometadataCollections',
    exportVersion: 1,
    entries,
  };
}

async function main() {
  const franchises = await readJson(path.join(DATA, 'franchises.json'));
  let banners = {};
  try {
    banners = JSON.parse(await fs.readFile(path.join(DATA, 'banners.json'), 'utf8'));
  } catch {
    banners = {};
  }
  const byFavorites = [...franchises].sort((a, b) => (b.favorites || 0) - (a.favorites || 0) || a.title.localeCompare(b.title));
  const byAlphabet = [...franchises].sort((a, b) => a.title.localeCompare(b.title));
  const genresById = new Map(franchises.map((f) => [f.id, genreList(f)]));

  // Fresh site directory
  await fs.rm(SITE, { recursive: true, force: true });
  await fs.mkdir(SITE, { recursive: true });
  await fs.mkdir(COLLECTIONS, { recursive: true });

  const manifestCatalogs = [];
  let catalogFiles = 0;

  for (const franchise of byAlphabet) {
    const items = franchise.items.map(stremioItem);
    const genres = genresById.get(franchise.id);
    const base = `catalog/anime/${catalogId(franchise)}`;

    // Base catalog file: first page (or all items when it fits on one page).
    await writeJson(path.join(SITE, `${base}.json`), { metas: items.slice(0, PAGE_SIZE) });
    catalogFiles += 1;

    // AIOMetadata asks for following pages as /catalog/anime/<id>/skip=20.json
    for (let skip = PAGE_SIZE; skip < items.length; skip += PAGE_SIZE) {
      await writeJson(path.join(SITE, `${base}/skip=${skip}.json`), { metas: items.slice(skip, skip + PAGE_SIZE) });
      catalogFiles += 1;
    }

    manifestCatalogs.push({
      type: 'anime',
      id: catalogId(franchise),
      name: franchise.title,
      genres,
      extra: [
        { name: 'genre', options: ['None'], isRequired: false },
        { name: 'skip' },
      ],
    });
  }

  const manifest = {
    id: MANIFEST_ID,
    version: '1.0.0',
    name: 'Anime Franchises (AniList)',
    description: 'Anime franchises grouped from AniList relation data, with each franchise as a catalog of its installments. Built for AIOMetadata.',
    resources: ['catalog'],
    types: ['anime'],
    idPrefixes: ['tt'],
    catalogs: manifestCatalogs,
    behaviorHints: { configurable: false },
  };
  await writeJson(path.join(SITE, 'manifest.json'), manifest, true);

  // Data for the static franchise picker page (docs/picker/).
  const pickerFranchises = byFavorites.map((franchise, index) => {
    const genres = genresById.get(franchise.id) || [];
    return {
      id: franchise.id,
      title: franchise.title,
      year: franchise.year ?? null,
      itemCount: franchise.items.length,
      installmentCount: franchise.installmentCount ?? franchise.installments?.length ?? franchise.items.length,
      genres,
      cover: largePoster(franchise.items[0]?.poster || ''),
      banner: banners[franchise.id] || null,
      tmdb: franchise.tmdb || null,
      tvdb: franchise.tvdb || null,
      rank: index + 1,
      catalogId: aiometadataId(franchise),
      sourceUrl: catalogUrl(franchise),
      blueprint: blueprint(franchise, genres),
      titles: (franchise.installments || franchise.items.map((item) => ({ ...item, status: 'catalog' }))).map((item) => {
        const year = ((item.date || item.premiere || '').match(/\b(19|20)\d{2}\b/) || [])[0];
        return {
          title: item.title,
          year: item.year ?? (year ? Number(year) : null),
          kind: item.kind || '',
          type: item.type || 'series',
          imdbId: item.imdbId || '',
          status: item.status || (item.imdbId ? 'catalog' : 'unmapped'),
          groupedUnder: item.groupedUnder || '',
          anilistId: item.anilistId ?? null,
        };
      }),
    };
  });
  await writeJson(path.join(SITE, 'picker-data.json'), {
    generatedAt: NOW,
    baseUrl: BASE_URL,
    manifestId: MANIFEST_ID,
    total: pickerFranchises.length,
    franchises: pickerFranchises,
  });

  // Layout files -------------------------------------------------------------
  const top100 = byFavorites.slice(0, 100);
  const top250 = byFavorites.slice(0, 250);
  const all = byAlphabet;

  await writeJson(
    path.join(COLLECTIONS, 'anime-franchises-top-100.aiometadata.json'),
    layoutFile([
      collectionEntry({
        id: 'anime-franchises-top-100',
        title: 'Anime Franchises',
        franchises: top100,
        showAllTab: true,
        genresById,
      }),
    ]),
    true
  );

  await writeJson(
    path.join(COLLECTIONS, 'anime-franchises-top-250.aiometadata.json'),
    layoutFile([
      collectionEntry({
        id: 'anime-franchises-top-250',
        title: 'Anime Franchises · Top 250',
        franchises: top250,
        showAllTab: true,
        genresById,
      }),
    ]),
    true
  );

  await writeJson(
    path.join(COLLECTIONS, 'anime-franchises-all.aiometadata.json'),
    layoutFile([
      collectionEntry({
        id: 'anime-franchises-all',
        title: 'Anime Franchises · Complete',
        franchises: all,
        showAllTab: false,
        genresById,
      }),
    ]),
    true
  );

  // A–Z split: one layout with several smaller collections, easier for the
  // builder and client to handle than a single 1,000+ folder collection.
  const ranges = [
    ['A–C', /^[A-C]/i],
    ['D–F', /^[D-F]/i],
    ['G–I', /^[G-I]/i],
    ['J–L', /^[J-L]/i],
    ['M–O', /^[M-O]/i],
    ['P–R', /^[P-R]/i],
    ['S–U', /^[S-U]/i],
    ['V–Z', /^[V-Z]/i],
    ['#', /^[^A-Za-z]/],
  ];
  const splitEntries = [];
  const assigned = new Set();
  for (const [label, regex] of ranges) {
    const chunk = all.filter((f) => !assigned.has(f.id) && regex.test(f.title.trim()));
    for (const f of chunk) assigned.add(f.id);
    if (chunk.length === 0) continue;
    splitEntries.push(
      collectionEntry({
        id: `anime-franchises-az-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'other'}`,
        title: `Anime Franchises · ${label}`,
        franchises: chunk,
        showAllTab: false,
        genresById,
        pinToTop: false,
      })
    );
  }
  await writeJson(path.join(COLLECTIONS, 'anime-franchises-a-z.aiometadata.json'), layoutFile(splitEntries), true);

  // The picker is the site's main page. Copy its static assets to the root;
  // picker-data.json is already written at the root next to manifest.json.
  // Appending a build tag to the CSS/JS URLs busts GitHub Pages' cache on every
  // rebuild so a corrected picker is picked up immediately.
  await fs.copyFile(path.join(PICKER_SRC, 'app.js'), path.join(SITE, 'app.js'));
  await fs.copyFile(path.join(PICKER_SRC, 'style.css'), path.join(SITE, 'style.css'));
  const pickerHtml = (await fs.readFile(path.join(PICKER_SRC, 'index.html'), 'utf8'))
    .replace('href="style.css"', `href="style.css?v=${BUILD_TAG}"`)
    .replace('src="app.js"', `src="app.js?v=${BUILD_TAG}"`);
  await fs.writeFile(path.join(SITE, 'index.html'), pickerHtml);
  await fs.writeFile(path.join(SITE, '.nojekyll'), '');

  // Old /picker/ links (including shared #ids=... links) redirect to the root.
  const redirectHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0; url=../">
  <link rel="canonical" href="../">
  <title>Anime Franchises Picker</title>
  <script>location.replace('../' + location.search + location.hash);</script>
</head>
<body>
  <p>This page moved to the <a href="../">Anime Franchises picker</a>.</p>
</body>
</html>
`;
  await fs.mkdir(path.join(SITE, 'picker'), { recursive: true });
  await fs.writeFile(path.join(SITE, 'picker', 'index.html'), redirectHtml);

  const summary = {
    generatedAt: NOW,
    baseUrl: BASE_URL,
    manifestId: MANIFEST_ID,
    franchiseCount: all.length,
    catalogTitleCount: franchises.reduce((n, f) => n + f.items.length, 0),
    installmentCount: franchises.reduce((n, f) => n + (f.installments?.length ?? f.items.length), 0),
    catalogFiles,
    franchisePages: manifestCatalogs.length,
    largest: [...franchises].sort((a, b) => b.items.length - a.items.length).slice(0, 10).map((f) => ({ title: f.title, items: f.items.length })),
  };
  await writeJson(path.join(DATA, 'build-summary.json'), summary, true);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
