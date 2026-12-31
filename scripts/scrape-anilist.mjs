// Build anime franchise groups from AniList's public relation graph and map
// every entry to an IMDb ID with Fribb's anime-list dataset.
//
// AniList's API is public and rate-limited to 30 requests/minute. We walk the
// 5,000 most popular anime (100 pages), keep every anime-to-anime relation
// edge, and find connected components (franchises).
//
// Usage: node scripts/scrape-anilist.mjs
// Output: data/franchises.json, data/franchises-empty.json, data/anilist-analysis.json

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const PAGE_DIR = path.join(DATA, 'anilist-pages');
const FRIBB_URL = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json';
const FRIBB_CACHE = path.join(DATA, 'anime-list-full.json');
const API = 'https://graphql.anilist.co';
const MAX_PAGES = 100;
const PER_PAGE = 50;
const REQUEST_GAP_MS = 2100;

const ANIME_FORMATS = new Set(['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']);
// Formats that usually root a franchise. A component containing one of these
// is an "anchor"; standalone movies/OVAs/specials are attached to an anchor
// only when they point at a single anchor, so crossover films do not join two
// unrelated franchises.
const ANCHOR_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);
// Main-story links are trusted to define the core of a franchise.
const STRONG_RELATIONS = new Set(['PREQUEL', 'SEQUEL', 'ALTERNATIVE', 'SUMMARY', 'COMPILATION', 'CONTAINS']);
// Side links are trusted only when they are leaves hanging off one core
// (movies, OVAs, recap specials), or a mutual single spin-off/ona link.
const WEAK_RELATIONS = new Set(['PARENT', 'SIDE_STORY', 'SPIN_OFF']);
const RELATION_TYPES = new Set([...STRONG_RELATIONS, ...WEAK_RELATIONS]);

// Higher rank wins when two AniList entries map to the same IMDb ID (e.g. a
// TV special and the TV series it previews, or multiple seasons of one show).
const FORMAT_RANK = { TV: 7, ONA: 6, TV_SHORT: 5, MOVIE: 4, OVA: 3, SPECIAL: 2 };
const MAIN_FORMAT_ORDER = ['TV', 'TV_SHORT', 'ONA', 'MOVIE', 'OVA', 'SPECIAL'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

const QUERY = `query ($page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { total currentPage lastPage hasNextPage }
    media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
      id
      idMal
      title { romaji english }
      format
      popularity
      favourites
      startDate { year month day }
      genres
      coverImage { large extraLarge }
      relations {
        edges {
          relationType
          node {
            id
            idMal
            title { romaji english }
            format
            startDate { year month day }
            coverImage { large }
          }
        }
      }
    }
  }
}`;

async function fetchPage(page) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    let res;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query: QUERY, variables: { page, perPage: PER_PAGE } }),
        signal: AbortSignal.timeout(45000),
      });
    } catch (err) {
      console.error(`  page ${page}: network error (attempt ${attempt}): ${err.message}`);
      await sleep(3000 * attempt);
      continue;
    }
    if (res.status === 429) {
      const retry = Number(res.headers.get('retry-after')) || 60;
      console.error(`  page ${page}: 429, waiting ${retry}s`);
      await sleep((retry + 2) * 1000);
      continue;
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.data?.Page) {
      console.error(`  page ${page}: HTTP ${res.status} ${JSON.stringify(body?.errors || body).slice(0, 200)} (attempt ${attempt})`);
      await sleep(3000 * attempt);
      continue;
    }
    return body.data.Page;
  }
  throw new Error(`Could not fetch AniList page ${page}`);
}

async function fetchFribb() {
  const cached = await readJson(FRIBB_CACHE);
  if (Array.isArray(cached) && cached.length > 10000) return cached;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await fetch(FRIBB_URL, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      await fs.writeFile(FRIBB_CACHE, JSON.stringify(data));
      return data;
    } catch (err) {
      if (attempt === 4) throw err;
      await sleep(1000 * attempt);
    }
  }
}

function firstImdb(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.find((id) => typeof id === 'string' && /^tt\d+$/.test(id)) || null;
}

function dateOf(node) {
  const d = node?.startDate || {};
  const y = d.year ?? 9999;
  const m = d.month ?? 12;
  const day = d.day ?? 31;
  return { y, m, d: day, key: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
}

function normalizeTmdb(value) {
  if (!value || typeof value !== 'object') return null;
  const tv = Number(value.tv ?? 0);
  if (Number.isFinite(tv) && tv > 0) return { type: 'tv', id: tv };
  const movie = Number(value.movie ?? 0);
  if (Number.isFinite(movie) && movie > 0) return { type: 'movie', id: movie };
  return null;
}

function normalizeTvdb(value) {
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function titleOf(node) {
  return node?.title?.english || node?.title?.romaji || node?.title?.native || `Anime #${node?.id}`;
}

function romajiOf(node) {
  return node?.title?.romaji || '';
}

async function main() {
  await fs.mkdir(PAGE_DIR, { recursive: true });

  let lastPage = MAX_PAGES;
  let fetchedThisRun = 0;
  for (let page = 1; page <= lastPage; page += 1) {
    const file = path.join(PAGE_DIR, `page-${String(page).padStart(3, '0')}.json`);
    const cached = await readJson(file);
    if (cached?.media) {
      lastPage = Math.min(lastPage, cached.lastPage || MAX_PAGES);
      continue;
    }
    if (fetchedThisRun > 0) await sleep(REQUEST_GAP_MS);
    console.error(`Fetching AniList page ${page}/${lastPage}...`);
    const data = await fetchPage(page);
    fetchedThisRun += 1;
    lastPage = Math.min(lastPage, data.pageInfo?.lastPage || MAX_PAGES);
    await fs.writeFile(file, JSON.stringify({ page, lastPage, media: data.media }));
  }

  const media = [];
  let actualPages = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const file = path.join(PAGE_DIR, `page-${String(page).padStart(3, '0')}.json`);
    const cached = await readJson(file);
    if (!cached?.media) break;
    actualPages += 1;
    media.push(...cached.media);
  }
  console.error(`Loaded ${media.length} anime from ${actualPages} AniList pages`);

  console.error('Fetching Fribb anime-list...');
  const fribb = await fetchFribb();
  const byAnilist = new Map();
  const byMal = new Map();
  for (const row of fribb) {
    const imdbId = firstImdb(row.imdb_id);
    if (!imdbId) continue;
    const slim = {
      imdbId,
      type: row.type || '',
      malId: row.mal_id ?? null,
      anilistId: row.anilist_id ?? null,
      tmdb: row.themoviedb_id || null,
      tvdb: normalizeTvdb(row.tvdb_id),
    };
    if (row.anilist_id != null) {
      if (!byAnilist.has(row.anilist_id)) byAnilist.set(row.anilist_id, []);
      byAnilist.get(row.anilist_id).push(slim);
    }
    if (row.mal_id != null) {
      if (!byMal.has(row.mal_id)) byMal.set(row.mal_id, []);
      byMal.get(row.mal_id).push(slim);
    }
  }

  // Build the node/edge graph. Nodes from the top 5,000 keep all fields;
  // relation-only nodes keep what the relation edge carries.
  const nodes = new Map();
  const edgeSet = new Map(); // "a|b" -> { a, b, types:Set }
  const relationTypeCounts = {};
  const otherExamples = [];

  const addEdge = (a, b, relationType) => {
    if (a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!edgeSet.has(key)) edgeSet.set(key, { a, b, types: new Set() });
    edgeSet.get(key).types.add(relationType);
  };

  for (const m of media) {
    if (!nodes.has(m.id)) nodes.set(m.id, { ...m, __top: true });
  }
  for (const m of media) {
    for (const edge of m.relations?.edges || []) {
      const rel = edge?.relationType || 'UNKNOWN';
      const n = edge?.node;
      if (!n?.id) continue;
      if (!ANIME_FORMATS.has(n.format)) continue;
      relationTypeCounts[rel] = (relationTypeCounts[rel] || 0) + 1;
      if (rel === 'OTHER' || rel === 'CHARACTER') {
        if (otherExamples.length < 25) {
          const from = nodes.get(m.id);
          otherExamples.push({ rel, from: titleOf(from), fromId: m.id, to: titleOf(n), toId: n.id });
        }
      }
      if (!RELATION_TYPES.has(rel)) continue;
      if (!nodes.has(n.id)) {
        nodes.set(n.id, {
          id: n.id,
          idMal: n.idMal ?? null,
          title: n.title || {},
          format: n.format,
          popularity: 0,
          favourites: 0,
          startDate: n.startDate || {},
          genres: [],
          coverImage: n.coverImage || {},
          __top: false,
        });
      }
      addEdge(m.id, n.id, rel);
    }
  }

  // Union-find over all nodes/edges
  const parent = new Map();
  const find = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(x) !== r) {
      const next = parent.get(x);
      parent.set(x, r);
      x = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const id of nodes.keys()) parent.set(id, id);

  // 1) Core franchise: union along strong relations only.
  for (const { a, b, types } of edgeSet.values()) {
    if ([...types].some((t) => STRONG_RELATIONS.has(t))) union(a, b);
  }
  const strongRootOf = new Map();
  const strongComps = new Map();
  for (const [id, node] of nodes) {
    const root = find(id);
    strongRootOf.set(id, root);
    if (!strongComps.has(root)) strongComps.set(root, []);
    strongComps.get(root).push(id);
  }
  const anchors = new Set();
  for (const [id, node] of nodes) {
    if (ANCHOR_FORMATS.has(node.format)) anchors.add(strongRootOf.get(id));
  }

  // 2) Weak relation graph between strong components.
  const weakAdj = new Map(); // strong root -> Map(other strong root -> Set(relation types))
  const addWeak = (a, b, type) => {
    if (a === b) return;
    if (!weakAdj.has(a)) weakAdj.set(a, new Map());
    if (!weakAdj.has(b)) weakAdj.set(b, new Map());
    const ab = weakAdj.get(a);
    if (!ab.has(b)) ab.set(b, new Set());
    ab.get(b).add(type);
    const ba = weakAdj.get(b);
    if (!ba.has(a)) ba.set(a, new Set());
    ba.get(a).add(type);
  };
  for (const { a, b, types } of edgeSet.values()) {
    const ca = strongRootOf.get(a);
    const cb = strongRootOf.get(b);
    if (ca === cb) continue;
    for (const t of types) {
      if (WEAK_RELATIONS.has(t)) addWeak(ca, cb, t);
    }
  }

  // 3) Leaf groups: non-anchor strong components linked only through weak
  // relations. They attach to an anchor only when the whole leaf group points
  // at exactly one anchor. A crossover film/special points at two or more
  // anchors (e.g. Lupin vs Detective Conan) and is left out instead.
  const nonAnchor = new Set([...strongComps.keys()].filter((r) => !anchors.has(r)));
  const leafVisited = new Set();
  let attachedLeafGroups = 0;
  let skippedCrossoverGroups = 0;
  for (const start of nonAnchor) {
    if (leafVisited.has(start)) continue;
    const group = [];
    const queue = [start];
    leafVisited.add(start);
    while (queue.length > 0) {
      const cur = queue.shift();
      group.push(cur);
      for (const next of weakAdj.get(cur)?.keys() || []) {
        if (nonAnchor.has(next) && !leafVisited.has(next)) {
          leafVisited.add(next);
          queue.push(next);
        }
      }
    }
    const neighborAnchors = new Set();
    for (const member of group) {
      for (const next of weakAdj.get(member)?.keys() || []) {
        if (anchors.has(next)) neighborAnchors.add(next);
      }
    }
    if (neighborAnchors.size === 1) {
      const anchor = [...neighborAnchors][0];
      for (const member of group) union(member, anchor);
      attachedLeafGroups += 1;
    } else if (neighborAnchors.size > 1) {
      skippedCrossoverGroups += 1;
    }
  }

  // 4) Anchor-to-anchor weak links: merge only a mutual, exclusive SPIN_OFF
  // (a spin-off TV series that points only at its parent, and vice versa).
  // Broader hubs (Isekai Quartet, Nisekoimonogatari, crossover specials) stay
  // separate.
  const anchorRoots = [...anchors];
  let spinOffMerges = 0;
  const anchorWeak = (root) => [...(weakAdj.get(root)?.entries() || [])]
    .filter(([other]) => anchors.has(other) && other !== root);
  for (const root of anchorRoots) {
    const mine = anchorWeak(root);
    if (mine.length !== 1) continue;
    const [other, types] = mine[0];
    if (root > other) continue;
    if (!types.has('SPIN_OFF')) continue;
    if (types.has('PARENT') || types.has('SIDE_STORY')) continue;
    const theirs = anchorWeak(other);
    if (theirs.length !== 1) continue;
    union(root, other);
    spinOffMerges += 1;
  }

  const components = new Map();
  for (const id of nodes.keys()) {
    const root = find(id);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(id);
  }
  console.error(`Graph: ${nodes.size} anime nodes, ${edgeSet.size} relation edges, ${components.size} final components (${strongComps.size} strong, ${anchors.size} anchors, ${attachedLeafGroups} leaf groups attached, ${skippedCrossoverGroups} crossover groups skipped, ${spinOffMerges} spin-off merges)`);

  const pickMapping = (node) => {
    const byA = byAnilist.get(node.id) || [];
    const byM = node.idMal != null ? byMal.get(node.idMal) || [] : [];
    return byA[0] || byM[0] || null;
  };
  const formatRank = (node) => FORMAT_RANK[node.format] || 1;
  const isBetterForSameImdb = (candidate, current) => {
    const rc = formatRank(candidate);
    const rp = formatRank(current);
    if (rc !== rp) return rc > rp;
    const dc = dateOf(candidate).key;
    const dp = dateOf(current).key;
    if (dc !== dp) return dc < dp;
    return (candidate.popularity || 0) > (current.popularity || 0);
  };

  const records = [];
  let skippedSmall = 0;
  let skippedNoImdb = 0;
  for (const ids of components.values()) {
    const members = ids.map((id) => nodes.get(id));
    const skipped = [];
    const mappingByNode = new Map();
    const bestByImdb = new Map();
    const sortedMembers = [...members].sort((a, b) => {
      const da = dateOf(a), db = dateOf(b);
      return da.key.localeCompare(db.key) || (b.popularity || 0) - (a.popularity || 0);
    });
    for (const node of sortedMembers) {
      const mapping = pickMapping(node);
      if (!mapping) {
        skipped.push({ anilistId: node.id, malId: node.idMal ?? null, title: titleOf(node), format: node.format });
        continue;
      }
      mappingByNode.set(node.id, mapping);
      const current = bestByImdb.get(mapping.imdbId);
      if (!current || isBetterForSameImdb(node, current.node)) {
        bestByImdb.set(mapping.imdbId, { node, mapping });
      }
    }
    const mapped = [...bestByImdb.values()]
      .map(({ node, mapping }) => {
        const date = dateOf(node);
        return {
          imdbId: mapping.imdbId,
          type: (mapping.type || '').toLowerCase() === 'movie' ? 'movie' : 'series',
          title: titleOf(node),
          altTitle: romajiOf(node),
          anilistId: node.id,
          malId: node.idMal ?? mapping.malId ?? null,
          kind: node.format || mapping.type || '',
          date: date.y === 9999 ? '' : date.key,
          poster: node.coverImage?.extraLarge || node.coverImage?.large || '',
          genres: node.genres || [],
          popularity: node.popularity || 0,
          tmdb: normalizeTmdb(mapping.tmdb),
          tvdb: normalizeTvdb(mapping.tvdb),
        };
      })
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || b.popularity - a.popularity);

    // Every AniList installment, including ones collapsed onto an existing IMDb
    // card or lacking an IMDb mapping. The picker shows these for reference.
    const installments = sortedMembers.map((node) => {
      const mapping = mappingByNode.get(node.id) || null;
      const date = dateOf(node);
      let status = 'unmapped';
      let groupedUnder = '';
      if (mapping) {
        const chosen = bestByImdb.get(mapping.imdbId);
        if (chosen?.node.id === node.id) status = 'catalog';
        else if (chosen) {
          status = 'collapsed';
          groupedUnder = titleOf(chosen.node);
        }
      }
      const type = mapping
        ? ((mapping.type || '').toLowerCase() === 'movie' ? 'movie' : 'series')
        : (node.format === 'MOVIE' ? 'movie' : 'series');
      return {
        title: titleOf(node),
        altTitle: romajiOf(node),
        anilistId: node.id,
        malId: node.idMal ?? mapping?.malId ?? null,
        kind: node.format || mapping?.type || '',
        type,
        date: date.y === 9999 ? '' : date.key,
        year: date.y === 9999 ? null : date.y,
        imdbId: mapping?.imdbId || null,
        status,
        ...(groupedUnder ? { groupedUnder } : {}),
      };
    });

    // A franchise needs at least two AniList installments and at least one
    // IMDb-mapped title to open as a non-empty folder.
    if (members.length < 2) {
      skippedSmall += 1;
      continue;
    }
    if (mapped.length < 1) {
      skippedNoImdb += 1;
      continue;
    }

    // Representative: the earliest TV work; if none, the earliest of the next
    // preferred format (TV short, ONA, movie, OVA, special).
    let main = null;
    for (const format of MAIN_FORMAT_ORDER) {
      const pool = members.filter((m) => m.format === format && dateOf(m).y !== 9999);
      if (pool.length === 0) continue;
      main = pool.sort((a, b) => {
        const dc = dateOf(a).key.localeCompare(dateOf(b).key);
        return dc || (b.popularity || 0) - (a.popularity || 0);
      })[0];
      break;
    }
    if (!main) {
      main = [...members].sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
    }

    const genreCounts = new Map();
    for (const m of members) {
      for (const g of m.genres || []) genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
    }
    const genres = [...genreCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);

    const popularity = members.reduce((n, m) => n + (m.popularity || 0), 0);
    const favourites = members.reduce((n, m) => n + (m.favourites || 0), 0);
    const mainDate = dateOf(main);
    const tmdb = normalizeTmdb(mappingByNode.get(main.id)?.tmdb) || mapped.map((item) => item.tmdb).find(Boolean) || null;
    const tvdb = normalizeTvdb(mappingByNode.get(main.id)?.tvdb) || mapped.map((item) => item.tvdb).find(Boolean) || null;

    records.push({
      id: main.id,
      title: titleOf(main),
      url: `https://anilist.co/anime/${main.id}`,
      favorites: popularity,
      popularity,
      favourites,
      mainAnilistId: main.id,
      mainFormat: main.format || '',
      year: mainDate.y === 9999 ? null : mainDate.y,
      tmdb,
      tvdb,
      totalEntries: members.length,
      itemCount: mapped.length,
      installmentCount: installments.length,
      items: mapped,
      installments,
      skipped,
    });
  }

  // Resolve duplicate titles by appending the main year or id.
  const titleCounts = new Map();
  for (const r of records) {
    const key = r.title.trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }
  for (const r of records) {
    const key = r.title.trim().toLowerCase();
    if ((titleCounts.get(key) || 0) > 1) r.title = `${r.title}${r.year ? ` (${r.year})` : ` (#${r.id})`}`;
  }

  records.sort((a, b) => b.popularity - a.popularity);
  const totalItems = records.reduce((n, r) => n + r.items.length, 0);
  const totalInstallments = records.reduce((n, r) => n + r.installments.length, 0);
  const singleCard = records.filter((r) => r.items.length === 1).length;
  console.error(`Done: ${records.length} franchises (>=2 installments, >=1 mapped title), ${totalItems} IMDb-mapped catalog titles, ${totalInstallments} AniList installments (${singleCard} franchises with a single catalog card). Skipped: ${skippedSmall} singletons, ${skippedNoImdb} components with no IMDb mapping.`);
  console.error('Top 15:', records.slice(0, 15).map((r) => `${r.title} (${r.items.length} cards/${r.installments.length} installments)`).join(' | '));

  await fs.writeFile(path.join(DATA, 'franchises.json'), JSON.stringify(records, null, 2));
  await fs.writeFile(path.join(DATA, 'franchises-empty.json'), JSON.stringify([], null, 2));
  await fs.writeFile(path.join(DATA, 'anilist-analysis.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    topMediaFetched: media.length,
    nodes: nodes.size,
    edges: edgeSet.size,
    components: components.size,
    franchises: records.length,
    mappedItems: totalItems,
    totalInstallments,
    singleCardFranchises: singleCard,
    skippedSingletons: skippedSmall,
    skippedNoImdb,
    relationTypeCounts,
    excludedOtherCharacterExamples: otherExamples,
    topFranchises: records.slice(0, 30).map((r) => ({ title: r.title, year: r.year, entries: r.items.length, installments: r.installments.length, popularity: r.popularity })),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
