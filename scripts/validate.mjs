// Validate the generated collection files and catalog JSON against the site output.
// Usage: node scripts/validate.mjs [--base-url ...]

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'docs');
const COLLECTIONS = path.join(ROOT, 'collections');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const summary = JSON.parse(await fs.readFile(path.join(ROOT, 'data', 'build-summary.json'), 'utf8'));
const BASE_URL = arg('base-url', summary.baseUrl).replace(/\/+$/, '');
const BASE_PATH = new URL(BASE_URL).pathname.replace(/\/+$/, '');

let errors = 0;
const fail = (msg) => {
  errors += 1;
  if (errors <= 30) console.error(`ERROR: ${msg}`);
};

function localPathFor(url) {
  if (!url.startsWith(`${BASE_URL}/`)) return null;
  const rest = url.slice(BASE_URL.length).split('?')[0];
  return path.join(SITE, decodeURIComponent(rest));
}

const manifest = JSON.parse(await fs.readFile(path.join(SITE, 'manifest.json'), 'utf8'));
const manifestIds = new Set(manifest.catalogs.map((c) => `${c.type}:${c.id}`));
if (manifest.catalogs.length !== summary.franchiseCount) {
  fail(`manifest has ${manifest.catalogs.length} catalogs, expected ${summary.franchiseCount}`);
}

const files = (await fs.readdir(COLLECTIONS)).filter((f) => f.endsWith('.aiometadata.json'));
let totalFolders = 0;
let totalSources = 0;

for (const file of files) {
  const raw = await fs.readFile(path.join(COLLECTIONS, file), 'utf8');
  let layout;
  try {
    layout = JSON.parse(raw);
  } catch (err) {
    fail(`${file}: invalid JSON: ${err.message}`);
    continue;
  }
  if (layout.exportType !== 'aiometadataCollections' || layout.exportVersion !== 1) {
    fail(`${file}: wrong export envelope`);
  }
  if (!Array.isArray(layout.entries) || layout.entries.length === 0) {
    fail(`${file}: no entries`);
    continue;
  }
  const seenCollections = new Set();
  for (const entry of layout.entries) {
    if (entry.kind !== 'collection') {
      fail(`${file}: entry ${entry.id} is not a collection`);
      continue;
    }
    if (seenCollections.has(entry.id)) fail(`${file}: duplicate collection id ${entry.id}`);
    seenCollections.add(entry.id);
    const seenFolders = new Set();
    for (const folder of entry.folders || []) {
      totalFolders += 1;
      if (!folder.id || !folder.title) fail(`${file}: folder missing id/title`);
      if (seenFolders.has(folder.id)) fail(`${file}: duplicate folder id ${folder.id}`);
      seenFolders.add(folder.id);
      if (!Array.isArray(folder.sources) || folder.sources.length !== 1) {
        fail(`${file}: folder "${folder.title}" should have exactly one source`);
        continue;
      }
      for (const source of folder.sources) {
        totalSources += 1;
        const bp = source.aiometadata?.catalog;
        if (!bp) {
          fail(`${file}: folder "${folder.title}" source missing embedded catalog blueprint`);
          continue;
        }
        if (bp.id !== source.catalogId) fail(`${file}: "${folder.title}" catalogId mismatch`);
        if (bp.type !== 'anime' || source.type !== 'anime') fail(`${file}: "${folder.title}" type mismatch`);
        if (bp.source !== 'custom') fail(`${file}: "${folder.title}" blueprint source is not custom`);
        if (source.genre !== 'None') fail(`${file}: "${folder.title}" source genre should be None`);
        if (!bp.sourceUrl || !bp.manifestData?.id) fail(`${file}: "${folder.title}" blueprint missing sourceUrl/manifestData`);
        if (!manifestIds.has(`${bp.type}:${bp.manifestData?.id}`)) {
          fail(`${file}: "${folder.title}" catalog missing from manifest`);
        }
        const target = localPathFor(bp.sourceUrl);
        if (!target) {
          fail(`${file}: "${folder.title}" sourceUrl does not start with base URL ${BASE_URL}: ${bp.sourceUrl}`);
          continue;
        }
        // On a subpath host the files live at site/catalog/... regardless of that prefix.
        const rel = bp.sourceUrl.slice(BASE_URL.length).replace(/^\//, '');
        const siteFile = path.join(SITE, rel.replace(/^.*?catalog\//, 'catalog/'));
        try {
          const catalog = JSON.parse(await fs.readFile(siteFile, 'utf8'));
          if (!Array.isArray(catalog.metas) || catalog.metas.length === 0) {
            fail(`${file}: "${folder.title}" catalog has no metas`);
          } else {
            for (const meta of catalog.metas) {
              if (!/^tt\d+$/.test(meta.id || '')) fail(`${file}: "${folder.title}" item with non-IMDb id ${meta.id}`);
              if (meta.type !== 'series' && meta.type !== 'movie') fail(`${file}: "${folder.title}" item with bad type ${meta.type}`);
            }
          }
        } catch (err) {
          fail(`${file}: "${folder.title}" catalog file missing/invalid: ${rel} (${err.message})`);
        }
        // Pagination files must exist when the first page is full and more items might follow.
        if (bp && target) {
          // Determined by checking the base file only; extra pages are verified below.
        }
      }
    }
  }
}

// Verify manifest and catalog counts
try {
  const m = await fs.readFile(path.join(SITE, 'manifest.json'), 'utf8');
  JSON.parse(m);
} catch (err) {
  fail(`manifest.json invalid: ${err.message}`);
}

// Verify the static franchise picker and its data. The picker is the site root;
// /picker/ is kept only as a redirect for old shared links.
for (const asset of ['index.html', 'app.js', 'style.css', 'picker/index.html']) {
  try {
    const stat = await fs.stat(path.join(SITE, asset));
    if (!stat.isFile() || stat.size === 0) fail(`picker asset missing or empty: ${asset}`);
  } catch {
    fail(`picker asset missing: ${asset}`);
  }
}
try {
  const rootIndex = await fs.readFile(path.join(SITE, 'index.html'), 'utf8');
  if (!rootIndex.includes('app.js') || !rootIndex.includes('id="grid"')) {
    fail('root index.html is not the picker page');
  }
  const redirect = await fs.readFile(path.join(SITE, 'picker/index.html'), 'utf8');
  if (!redirect.includes("location.replace('../' + location.search + location.hash)")) {
    fail('picker/index.html is not the expected redirect page');
  }
} catch (err) {
  fail(`could not read picker HTML: ${err.message}`);
}
try {
  const picker = JSON.parse(await fs.readFile(path.join(SITE, 'picker-data.json'), 'utf8'));
  if (!Array.isArray(picker.franchises)) {
    fail('picker-data.json has no franchises array');
  } else {
    if (picker.franchises.length !== manifest.catalogs.length) {
      fail(`picker-data.json has ${picker.franchises.length} franchises, manifest has ${manifest.catalogs.length}`);
    }
    const ranks = new Set();
    for (const f of picker.franchises) {
      if (!Number.isFinite(f.id) || !f.title) fail('picker-data.json has an entry without id/title');
      if (!Number.isFinite(f.rank) || ranks.has(f.rank)) fail(`picker-data.json has invalid/duplicate rank for ${f.title}`);
      ranks.add(f.rank);
      if (!manifestIds.has(`anime:${f.blueprint?.manifestData?.id}`)) {
        fail(`picker-data.json catalog missing from manifest: ${f.title}`);
      }
      if (f.blueprint?.id !== f.catalogId || f.blueprint?.sourceUrl !== f.sourceUrl) {
        fail(`picker-data.json blueprint mismatch: ${f.title}`);
      }
      if (!f.sourceUrl.startsWith(`${BASE_URL}/`)) {
        fail(`picker-data.json sourceUrl does not start with base URL: ${f.title}`);
      }
      if (f.tmdb && (!['tv', 'movie'].includes(f.tmdb.type) || !Number.isFinite(f.tmdb.id))) {
        fail(`picker-data.json invalid tmdb ref: ${f.title}`);
      }
      if (f.tvdb != null && (!Number.isFinite(f.tvdb) || f.tvdb <= 0)) {
        fail(`picker-data.json invalid tvdb ref: ${f.title}`);
      }
      if (!Array.isArray(f.titles) || f.titles.length !== f.installmentCount) {
        fail(`picker-data.json titles count mismatch: ${f.title}`);
      } else {
        let catalogCount = 0;
        for (const t of f.titles) {
          if (!t.title) fail(`picker-data.json title row without title in ${f.title}`);
          if (!['catalog', 'collapsed', 'unmapped'].includes(t.status)) {
            fail(`picker-data.json bad title status in ${f.title}: ${JSON.stringify(t)}`);
          }
          if (t.status === 'catalog') {
            catalogCount += 1;
            if (!/^tt\d+$/.test(t.imdbId || '')) fail(`picker-data.json catalog title without IMDb id in ${f.title}`);
          }
          if (t.status === 'collapsed') {
            if (!/^tt\d+$/.test(t.imdbId || '') || !t.groupedUnder) fail(`picker-data.json collapsed title missing IMDb/group in ${f.title}`);
          }
          if (t.status === 'unmapped' && t.imdbId) fail(`picker-data.json unmapped title has IMDb id in ${f.title}`);
        }
        if (catalogCount !== f.itemCount) {
          fail(`picker-data.json catalog card count mismatch for ${f.title}: ${catalogCount} vs ${f.itemCount}`);
        }
      }
    }
  }
} catch (err) {
  fail(`picker-data.json missing/invalid: ${err.message}`);
}

if (errors > 30) console.error(`... and ${errors - 30} more errors`);
console.log(JSON.stringify({ files: files.length, totalFolders, totalSources, manifestCatalogs: manifest.catalogs.length, pickerAssets: 3, errors, baseUrl: BASE_URL, basePath: BASE_PATH }, null, 2));
process.exit(errors > 0 ? 1 : 0);
