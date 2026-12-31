const state = {
  data: null,
  franchises: [],
  byId: new Map(),
  selected: new Set(),
  query: '',
  genre: 'all',
  titlesFilter: 'any',
  installmentsFilter: 'any',
  sort: 'popular',
  view: 'all',
  layout: 'poster',
  collectionTitle: 'Anime Franchises',
  dialogId: null,
  artworkSource: 'anilist',
  tmdbKey: '',
  tmdbCache: {},
  tmdbPending: new Set(),
  tmdbQueue: [],
  tmdbActive: 0,
  tmdbSession: 0,
  tmdbAuthError: false,
  tvdbKey: '',
  tvdbPin: '',
  tvdbToken: '',
  tvdbTokenKey: '',
  tvdbCache: {},
  tvdbPending: new Set(),
  tvdbQueue: [],
  tvdbActive: 0,
  tvdbSession: 0,
  tvdbAuthError: false,
};

const DEFAULT_TITLE = 'Anime Franchises';
const PICKER_STATE_STORAGE = 'animeFranchises.pickerState.v1';
const TITLES_FILTER_VALUES = new Set(['any', '1', '2+', '3+', '5+', '10+']);
const INSTALLMENTS_FILTER_VALUES = new Set(['any', '3+', '5+', '10+', '20+', '50+']);
const SORT_VALUES = new Set(['popular', 'title', 'entries', 'items', 'year']);
const VIEW_VALUES = new Set(['all', 'selected', 'unselected']);
const TMDB_KEY_STORAGE = 'animeFranchises.tmdbKey.v1';
const TMDB_CACHE_STORAGE = 'animeFranchises.tmdbBackdrops.v1';
const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w780';
const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w500';
const TMDB_MAX_CONCURRENCY = 4;
const TVDB_KEY_STORAGE = 'animeFranchises.tvdbKey.v1';
const TVDB_PIN_STORAGE = 'animeFranchises.tvdbPin.v1';
const TVDB_CACHE_STORAGE = 'animeFranchises.tvdbArtwork.v1';
const TVDB_API = 'https://api4.thetvdb.com/v4';
const TVDB_MAX_CONCURRENCY = 4;
const TVDB_TYPE_POSTER = 2;
const TVDB_TYPE_BACKGROUND = 3;
const TVDB_TYPE_LOGO = 23;
const ARTWORK_SOURCES = new Set(['anilist', 'tmdb', 'tvdb']);
let artworkObserver = null;
let pickerSaveTimer = null;

const $ = (id) => document.getElementById(id);

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function plural(count, one, many) {
  return count === 1 ? one : many;
}

function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'anime-franchises';
}

function init() {
  bindEvents();
  return loadData().catch((err) => {
    console.error(err);
    const message = `Could not load franchise data: ${err.message}`;
    setStatus(message, true);
    const empty = $('empty');
    empty.hidden = false;
    empty.textContent = message;
    $('results-info').textContent = '';
  });
}

async function loadData() {
  const res = await fetch('./picker-data.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`picker-data.json returned HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.franchises)) throw new Error('picker-data.json has no franchises array');

  state.data = data;
  state.franchises = [...data.franchises].sort((a, b) => a.rank - b.rank);
  state.byId = new Map(state.franchises.map((f) => [f.id, f]));

  populateGenres();
  restoreState();
  initArtwork();

  $('total-count').textContent = String(state.franchises.length);
  applyLayoutUi();
  renderList();
  updateSummary();
  updateHash();
}

function selectionFromHash() {
  const match = window.location.hash.match(/(?:^#|&)ids=([^&]*)/);
  if (!match) return null;
  let value = match[1];
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw value if it is not valid percent-encoding.
  }
  const ids = new Set();
  for (const token of value.split(',')) {
    if (!token) continue;
    const id = Number(token);
    if (state.byId.has(id)) ids.add(id);
  }
  return ids;
}

function defaultSelection() {
  const ids = new Set();
  for (const f of state.franchises) {
    if (f.rank <= 100) ids.add(f.id);
  }
  return ids;
}

function loadPickerState() {
  try {
    const raw = localStorage.getItem(PICKER_STATE_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

function savePickerState() {
  if (!state.data) return;
  try {
    localStorage.setItem(PICKER_STATE_STORAGE, JSON.stringify({
      version: 1,
      selected: [...state.selected].sort((a, b) => a - b),
      query: state.query,
      genre: state.genre,
      titlesFilter: state.titlesFilter,
      installmentsFilter: state.installmentsFilter,
      sort: state.sort,
      view: state.view,
      layout: state.layout,
      collectionTitle: state.collectionTitle,
      artworkSource: state.artworkSource,
    }));
  } catch {
    // Private browsing or storage blocked; changes still work for this session.
  }
}

function scheduleSavePickerState() {
  if (pickerSaveTimer) clearTimeout(pickerSaveTimer);
  pickerSaveTimer = setTimeout(() => {
    pickerSaveTimer = null;
    savePickerState();
  }, 120);
}

function syncControlsFromState() {
  $('search').value = state.query;
  $('genre').value = state.genre;
  $('titles-filter').value = state.titlesFilter;
  $('installments-filter').value = state.installmentsFilter;
  $('sort').value = state.sort;
  $('view').value = state.view;
  $('collection-title').value = state.collectionTitle;
}

function restoreState() {
  const saved = loadPickerState();
  const fromHash = selectionFromHash();
  let hasSelection = false;

  if (fromHash) {
    state.selected = fromHash;
    hasSelection = true;
  }
  if (saved) {
    if (!fromHash && Array.isArray(saved.selected)) {
      state.selected = new Set(saved.selected.map(Number).filter((id) => state.byId.has(id)));
      hasSelection = true;
    }
    if (typeof saved.query === 'string') state.query = saved.query;
    const genres = new Set([...$('genre').options].map((option) => option.value));
    if (genres.has(saved.genre)) state.genre = saved.genre;
    if (TITLES_FILTER_VALUES.has(saved.titlesFilter)) state.titlesFilter = saved.titlesFilter;
    if (INSTALLMENTS_FILTER_VALUES.has(saved.installmentsFilter)) state.installmentsFilter = saved.installmentsFilter;
    if (SORT_VALUES.has(saved.sort)) state.sort = saved.sort;
    if (VIEW_VALUES.has(saved.view)) state.view = saved.view;
    if (saved.layout === 'horizontal' || saved.layout === 'poster') state.layout = saved.layout;
    if (ARTWORK_SOURCES.has(saved.artworkSource)) state.artworkSource = saved.artworkSource;
    else if (saved.useTmdbBackdrops === true) state.artworkSource = 'tmdb';
    else if (saved.useTmdbBackdrops === false) state.artworkSource = 'anilist';
    if (typeof saved.collectionTitle === 'string' && saved.collectionTitle.trim()) {
      state.collectionTitle = saved.collectionTitle.slice(0, 80);
    }
  }
  if (!hasSelection) state.selected = defaultSelection();
  syncControlsFromState();
}

function populateGenres() {
  const counts = new Map();
  for (const f of state.franchises) {
    for (const g of f.genres || []) counts.set(g, (counts.get(g) || 0) + 1);
  }
  const genres = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const select = $('genre');
  select.replaceChildren();
  const all = document.createElement('option');
  all.value = 'all';
  all.textContent = 'All genres';
  select.append(all);
  for (const [genre, count] of genres) {
    const option = document.createElement('option');
    option.value = genre;
    option.textContent = `${genre} (${count})`;
    select.append(option);
  }
}

function bindEvents() {
  $('search').addEventListener('input', (event) => {
    state.query = event.target.value;
    renderList();
    scheduleSavePickerState();
  });
  $('genre').addEventListener('change', (event) => {
    state.genre = event.target.value;
    renderList();
    savePickerState();
  });
  $('titles-filter').addEventListener('change', (event) => {
    state.titlesFilter = event.target.value;
    renderList();
    savePickerState();
  });
  $('installments-filter').addEventListener('change', (event) => {
    state.installmentsFilter = event.target.value;
    renderList();
    savePickerState();
  });
  $('sort').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderList();
    savePickerState();
  });
  $('view').addEventListener('change', (event) => {
    state.view = event.target.value;
    renderList();
    savePickerState();
  });

  $('preset-top100').addEventListener('click', () => {
    setSelection(state.franchises.filter((f) => f.rank <= 100).map((f) => f.id));
  });
  $('preset-top250').addEventListener('click', () => {
    setSelection(state.franchises.filter((f) => f.rank <= 250).map((f) => f.id));
  });
  $('select-shown').addEventListener('click', () => {
    for (const f of getFiltered()) state.selected.add(f.id);
    afterSelectionChange();
  });
  $('clear-all').addEventListener('click', () => setSelection([]));

  $('layout-poster').addEventListener('click', () => setLayout('poster'));
  $('layout-horizontal').addEventListener('click', () => setLayout('horizontal'));

  for (const source of ['anilist', 'tmdb', 'tvdb']) {
    $(`art-source-${source}`).addEventListener('change', (event) => {
      if (!event.target.checked) return;
      state.artworkSource = source;
      if (source !== 'tmdb') {
        state.tmdbSession += 1;
        state.tmdbQueue = [];
        state.tmdbPending.clear();
      }
      if (source !== 'tvdb') {
        state.tvdbSession += 1;
        state.tvdbQueue = [];
        state.tvdbPending.clear();
      }
      savePickerState();
      updateArtworkUi();
      renderList();
    });
  }

  $('tmdb-save').addEventListener('click', validateAndSaveTmdbKey);
  $('tmdb-clear').addEventListener('click', forgetTmdbKey);
  $('tmdb-key').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      validateAndSaveTmdbKey();
    }
  });
  $('tvdb-save').addEventListener('click', validateAndSaveTvdbKey);
  $('tvdb-clear').addEventListener('click', forgetTvdbKey);
  for (const id of ['tvdb-key', 'tvdb-pin']) {
    $(id).addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        validateAndSaveTvdbKey();
      }
    });
  }

  $('download-btn').addEventListener('click', downloadCollection);
  $('copy-btn').addEventListener('click', copyCollection);

  $('collection-title').addEventListener('input', (event) => {
    state.collectionTitle = event.target.value;
    clearStatus();
    scheduleSavePickerState();
  });

  window.addEventListener('pagehide', () => {
    if (pickerSaveTimer) {
      clearTimeout(pickerSaveTimer);
      pickerSaveTimer = null;
    }
    savePickerState();
  });

  $('home-link').addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    event.preventDefault();
    resetToPickerHome();
  });

  $('dialog-close').addEventListener('click', closeDialog);
  $('dialog-done').addEventListener('click', closeDialog);
  $('dialog-toggle').addEventListener('click', () => {
    if (state.dialogId == null) return;
    setFranchiseSelected(state.dialogId, !state.selected.has(state.dialogId));
  });
  const dialog = $('franchise-dialog');
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener('close', () => {
    state.dialogId = null;
    document.body.classList.remove('dialog-open');
  });

  // Opening or pasting a shared #ids=… URL into an already-open tab.
  window.addEventListener('hashchange', () => {
    if (!state.data) return;
    const fromHash = selectionFromHash();
    if (!fromHash) return;
    state.selected = fromHash;
    clearStatus();
    renderList();
    updateSummary();
    if (state.dialogId != null) updateDialogToggle();
    savePickerState();
  });
}

function setSelection(ids) {
  state.selected = new Set(ids);
  afterSelectionChange();
}

function applyLayoutUi() {
  const horizontal = state.layout === 'horizontal';
  $('grid').classList.toggle('is-horizontal', horizontal);
  const posterBtn = $('layout-poster');
  const horizontalBtn = $('layout-horizontal');
  posterBtn.classList.toggle('active', !horizontal);
  horizontalBtn.classList.toggle('active', horizontal);
  posterBtn.setAttribute('aria-pressed', String(!horizontal));
  horizontalBtn.setAttribute('aria-pressed', String(horizontal));
}

function setLayout(layout) {
  state.layout = layout === 'horizontal' ? 'horizontal' : 'poster';
  applyLayoutUi();
  renderList();
  savePickerState();
}

function resetToPickerHome() {
  if (!state.data) {
    window.location.href = './';
    return;
  }
  closeDialog();
  state.dialogId = null;
  document.body.classList.remove('dialog-open');

  state.selected = defaultSelection();
  state.query = '';
  state.genre = 'all';
  state.titlesFilter = 'any';
  state.installmentsFilter = 'any';
  state.sort = 'popular';
  state.view = 'all';
  state.layout = 'poster';
  state.collectionTitle = DEFAULT_TITLE;
  state.artworkSource = 'anilist';
  applyLayoutUi();
  updateArtworkUi();

  $('search').value = '';
  $('genre').value = 'all';
  $('titles-filter').value = 'any';
  $('installments-filter').value = 'any';
  $('sort').value = 'popular';
  $('view').value = 'all';
  $('collection-title').value = DEFAULT_TITLE;

  clearStatus();
  updateHash();
  renderList();
  updateSummary();
  savePickerState();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function afterSelectionChange() {
  clearStatus();
  updateHash();
  renderList();
  updateSummary();
  savePickerState();
  if (state.dialogId != null) updateDialogToggle();
}

function matchesCountFilter(value, count) {
  if (!value || value === 'any') return true;
  if (value === '1') return count === 1;
  if (value.endsWith('+')) return count >= Number(value.slice(0, -1));
  return count === Number(value);
}

function getFiltered() {
  const q = normalize(state.query.trim());
  const wantedGenre = state.genre;
  const view = state.view;

  const list = state.franchises.filter((f) => {
    if (wantedGenre !== 'all' && !(f.genres || []).includes(wantedGenre)) return false;
    if (!matchesCountFilter(state.titlesFilter, Number(f.itemCount) || 0)) return false;
    if (!matchesCountFilter(state.installmentsFilter, Number(f.installmentCount) || Number(f.itemCount) || 0)) return false;
    const isSelected = state.selected.has(f.id);
    if (view === 'selected' && !isSelected) return false;
    if (view === 'unselected' && isSelected) return false;
    if (q) {
      const haystack = normalize(`${f.title} ${f.year ?? ''} ${f.genres || []}`.replace(/,/g, ' '));
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const sorters = {
    popular: (a, b) => a.rank - b.rank,
    title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.rank - b.rank,
    entries: (a, b) => (b.itemCount || 0) - (a.itemCount || 0) || (b.installmentCount || 0) - (a.installmentCount || 0) || a.rank - b.rank,
    items: (a, b) => (b.installmentCount || 0) - (a.installmentCount || 0) || b.itemCount - a.itemCount || a.rank - b.rank,
    year: (a, b) => (b.year || 0) - (a.year || 0) || a.rank - b.rank,
  };
  return list.sort(sorters[state.sort] || sorters.popular);
}

function renderList() {
  const filtered = getFiltered();
  const grid = $('grid');
  const empty = $('empty');
  const fragment = document.createDocumentFragment();

  for (const f of filtered) fragment.append(buildCard(f));
  grid.replaceChildren(fragment);
  observeArtworkCards();

  const total = state.franchises.length;
  grid.hidden = filtered.length === 0;
  empty.hidden = filtered.length !== 0;
  empty.textContent = 'No franchises match the current filters.';

  $('results-info').textContent = filtered.length === total
    ? `Showing all ${total} franchises`
    : `Showing ${filtered.length} of ${total} franchises`;
}

function setFranchiseSelected(id, checked) {
  if (checked) state.selected.add(id);
  else state.selected.delete(id);

  const card = document.querySelector(`.card[data-id="${id}"]`);
  if (card) {
    card.classList.toggle('selected', checked);
    const input = card.querySelector('.card-check');
    if (input) {
      input.checked = checked;
      const title = state.byId.get(id)?.title || 'franchise';
      input.setAttribute('aria-label', `${checked ? 'Remove' : 'Add'} ${title}`);
    }
  }

  clearStatus();
  updateHash();
  updateSummary();
  savePickerState();
  if (state.dialogId === id) updateDialogToggle();
  if (state.view !== 'all') renderList();
}

function buildCard(f) {
  const selected = state.selected.has(f.id);
  const card = document.createElement('article');
  card.className = `card${selected ? ' selected' : ''}`;
  card.dataset.id = String(f.id);

  const selectLabel = document.createElement('label');
  selectLabel.className = 'card-select';
  selectLabel.title = 'Select franchise';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'card-check';
  input.checked = selected;
  input.setAttribute('aria-label', `${selected ? 'Remove' : 'Add'} ${f.title}`);
  input.addEventListener('change', () => {
    setFranchiseSelected(f.id, input.checked);
  });
  selectLabel.append(input);

  const rank = document.createElement('span');
  rank.className = 'card-rank';
  rank.textContent = `#${f.rank}`;
  rank.title = `Popularity rank #${f.rank}`;

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'card-open';
  open.setAttribute('aria-label', `View installments in ${f.title}`);
  open.addEventListener('click', () => openDialog(f.id));

  if (state.artworkSource === 'tmdb' && state.tmdbKey && f.tmdb && needsTmdbFetch(f.tmdb) && !state.tmdbAuthError) {
    card.dataset.artFetch = 'tmdb';
  } else if (state.artworkSource === 'tvdb' && state.tvdbKey && f.tvdb && needsTvdbFetch(f.tvdb) && !state.tvdbAuthError) {
    card.dataset.artFetch = 'tvdb';
  }

  const img = document.createElement('img');
  img.className = 'card-cover';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = '';
  const horizontal = state.layout === 'horizontal';
  const artworkUrl = horizontal ? getActiveBackdrop(f) : getActivePoster(f);
  const imageSrc = horizontal
    ? (artworkUrl || f.banner || f.cover || '')
    : (artworkUrl || f.cover || '');
  if (imageSrc) img.src = imageSrc;
  else img.classList.add('missing');
  const fallbackChain = horizontal
    ? [f.banner, f.cover].filter((url, index, list) => url && list.indexOf(url) === index)
    : [f.cover].filter(Boolean);
  const triedSources = new Set();
  img.addEventListener('error', () => {
    const current = img.getAttribute('src');
    triedSources.add(current);
    const next = fallbackChain.find((url) => !triedSources.has(url));
    if (horizontal && next) {
      triedSources.add(next);
      img.src = next;
      return;
    }
    img.classList.add('missing');
  });

  const body = document.createElement('span');
  body.className = 'card-body';

  const title = document.createElement('span');
  title.className = 'card-title';
  title.textContent = f.title;
  title.title = f.title;

  const meta = document.createElement('span');
  meta.className = 'card-meta';
  const count = Number(f.itemCount) || 0;
  const installmentCount = Number(f.installmentCount) || count;
  const metaParts = [`${count} ${plural(count, 'entry', 'entries')}`];
  if (installmentCount !== count) metaParts.push(`${installmentCount} installments`);
  meta.textContent = `${f.year || '—'} · ${metaParts.join(' · ')}`;

  const tags = document.createElement('span');
  tags.className = 'card-tags';
  const genreList = f.genres || [];
  tags.textContent = genreList.slice(0, 3).join(' · ') || 'Anime';
  if (genreList.length > 0) tags.title = genreList.join(', ');

  const cta = document.createElement('span');
  cta.className = 'card-cta';
  cta.textContent = 'View installments →';

  body.append(title, meta, tags, cta);
  open.append(img, body);
  card.append(selectLabel, rank, open);
  return card;
}

function formatLabel(kind, type) {
  const key = String(kind || '').toUpperCase();
  const labels = {
    TV: 'TV',
    TV_SHORT: 'TV Short',
    MOVIE: 'Movie',
    OVA: 'OVA',
    ONA: 'ONA',
    SPECIAL: 'Special',
    MUSIC: 'Music',
  };
  if (labels[key]) return labels[key];
  if (key) return key.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return type === 'movie' ? 'Movie' : 'Series';
}

function buildTitleItem(entry, index) {
  const status = entry.status || (entry.imdbId ? 'catalog' : 'unmapped');
  const li = document.createElement('li');
  li.className = `title-item is-${status}`;

  const num = document.createElement('span');
  num.className = 'title-num';
  num.textContent = String(index + 1);
  num.setAttribute('aria-hidden', 'true');

  const info = document.createElement('div');
  info.className = 'title-info';

  const imdbUrl = entry.imdbId ? `https://www.imdb.com/title/${entry.imdbId}/` : '';
  const anilistUrl = entry.anilistId ? `https://anilist.co/anime/${entry.anilistId}/` : '';
  const href = imdbUrl || anilistUrl;

  const name = document.createElement(href ? 'a' : 'span');
  name.className = 'title-name';
  name.textContent = entry.title;
  if (href) {
    name.href = href;
    name.target = '_blank';
    name.rel = 'noopener';
    name.title = imdbUrl ? 'Open on IMDb' : 'Open on AniList';
  }

  const meta = document.createElement('div');
  meta.className = 'title-meta';

  const year = document.createElement('span');
  year.textContent = entry.year || '—';

  const badge = document.createElement('span');
  badge.className = 'format-badge';
  badge.textContent = formatLabel(entry.kind, entry.type);

  meta.append(year, badge);

  if (imdbUrl) {
    const imdb = document.createElement('a');
    imdb.className = 'imdb-link';
    imdb.href = imdbUrl;
    imdb.target = '_blank';
    imdb.rel = 'noopener';
    imdb.textContent = `${entry.imdbId} ↗`;
    imdb.title = 'Open on IMDb';
    meta.append(imdb);
  }

  if (status === 'collapsed') {
    const stateBadge = document.createElement('span');
    stateBadge.className = 'title-state is-collapsed';
    stateBadge.textContent = entry.groupedUnder
      ? `Shares IMDb series with ${entry.groupedUnder}`
      : 'Shares an existing IMDb series';
    stateBadge.title = entry.imdbId
      ? `Grouped under the same IMDb card (${entry.imdbId})`
      : 'Grouped under the same IMDb card';
    meta.append(stateBadge);
  } else if (status === 'unmapped') {
    const stateBadge = document.createElement('span');
    stateBadge.className = 'title-state is-unmapped';
    stateBadge.textContent = 'Not in catalog — no IMDb mapping';
    meta.append(stateBadge);
  }

  info.append(name, meta);
  li.append(num, info);
  return li;
}

function openDialog(id) {
  const f = state.byId.get(id);
  if (!f) return;

  state.dialogId = id;
  const titles = Array.isArray(f.titles) ? f.titles : [];
  const statusOf = (t) => t.status || (t.imdbId ? 'catalog' : 'unmapped');
  const catalogCount = Number(f.itemCount) || titles.filter((t) => statusOf(t) === 'catalog').length;
  const installmentCount = titles.length;
  const collapsedCount = titles.filter((t) => statusOf(t) === 'collapsed').length;
  const unmappedCount = titles.filter((t) => statusOf(t) === 'unmapped').length;

  $('dialog-title').textContent = f.title;
  const countText = installmentCount === catalogCount
    ? `${catalogCount} ${plural(catalogCount, 'entry', 'entries')}`
    : `${catalogCount} catalog ${plural(catalogCount, 'entry', 'entries')} · ${installmentCount} installments`;
  $('dialog-meta').textContent = `${f.year || '—'} · ${countText} · Popularity #${f.rank}`;
  $('dialog-genres').textContent = (f.genres || []).join(' · ') || 'Anime';

  const cover = $('dialog-cover');
  const coverArt = getActivePoster(f) || f.cover || '';
  cover.classList.remove('missing');
  if (coverArt) {
    cover.src = coverArt;
    cover.alt = `${f.title} cover`;
  } else {
    cover.removeAttribute('src');
    cover.alt = '';
    cover.classList.add('missing');
  }

  $('dialog-count').textContent = `(${installmentCount})`;

  const summary = $('dialog-summary');
  if (collapsedCount > 0 || unmappedCount > 0) {
    const notes = [];
    if (collapsedCount > 0) {
      notes.push(`${collapsedCount} ${plural(collapsedCount, 'shares', 'share')} an IMDb series with another entry`);
    }
    if (unmappedCount > 0) {
      notes.push(`${unmappedCount} ${plural(unmappedCount, 'has', 'have')} no IMDb mapping`);
    }
    summary.textContent = `${catalogCount} ${plural(catalogCount, 'entry appears', 'entries appear')} as ${plural(catalogCount, 'a separate card', 'separate cards')}. Shown for reference: ${notes.join(' · ')}.`;
    summary.hidden = false;
  } else {
    summary.textContent = '';
    summary.hidden = true;
  }

  const list = $('dialog-titles');
  list.replaceChildren();
  titles.forEach((entry, index) => list.append(buildTitleItem(entry, index)));

  updateDialogToggle();

  const dialog = $('franchise-dialog');
  if (!dialog.open) {
    document.body.classList.add('dialog-open');
    dialog.showModal();
  }
  const body = dialog.querySelector('.dialog-body');
  if (body) body.scrollTop = 0;
}

function closeDialog() {
  const dialog = $('franchise-dialog');
  if (dialog.open) dialog.close();
}

function updateDialogToggle() {
  const button = $('dialog-toggle');
  if (!button || state.dialogId == null) return;
  const selected = state.selected.has(state.dialogId);
  button.textContent = selected ? 'Remove from collection' : 'Add to collection';
  button.classList.toggle('primary', !selected);
  button.setAttribute('aria-pressed', selected ? 'true' : 'false');
}

function tmdbRefKey(ref) {
  return `${ref.type}:${ref.id}`;
}

function isTmdbActive() {
  return state.artworkSource === 'tmdb' && Boolean(state.tmdbKey);
}

function isTvdbActive() {
  return state.artworkSource === 'tvdb' && Boolean(state.tvdbKey);
}

function needsTmdbFetch(ref) {
  const value = state.tmdbCache[tmdbRefKey(ref)];
  if (value === undefined) return true;
  // Older cache entries stored only a backdrop URL string.
  if (typeof value === 'string' || value === null) return true;
  if (typeof value !== 'object') return true;
  return !Object.prototype.hasOwnProperty.call(value, 'backdrop')
    || !Object.prototype.hasOwnProperty.call(value, 'poster')
    || !Object.prototype.hasOwnProperty.call(value, 'logo');
}

function needsTvdbFetch(id) {
  const value = state.tvdbCache[String(id)];
  if (!value || typeof value !== 'object') return true;
  return !Object.prototype.hasOwnProperty.call(value, 'backdrop')
    || !Object.prototype.hasOwnProperty.call(value, 'poster')
    || !Object.prototype.hasOwnProperty.call(value, 'logo');
}

function getTmdbBackdrop(f) {
  if (!isTmdbActive() || !f?.tmdb) return '';
  const value = state.tmdbCache[tmdbRefKey(f.tmdb)];
  if (typeof value === 'string') return value;
  return value && typeof value === 'object' && typeof value.backdrop === 'string' ? value.backdrop : '';
}

function getTmdbPoster(f) {
  if (!isTmdbActive() || !f?.tmdb) return '';
  const value = state.tmdbCache[tmdbRefKey(f.tmdb)];
  return value && typeof value === 'object' && typeof value.poster === 'string' ? value.poster : '';
}

function getTmdbLogo(f) {
  if (!isTmdbActive() || !f?.tmdb) return '';
  const value = state.tmdbCache[tmdbRefKey(f.tmdb)];
  return value && typeof value === 'object' && typeof value.logo === 'string' ? value.logo : '';
}

function getTvdbArtwork(f, field) {
  if (!isTvdbActive() || !f?.tvdb) return '';
  const value = state.tvdbCache[String(f.tvdb)];
  return value && typeof value === 'object' && typeof value[field] === 'string' ? value[field] : '';
}

function getActivePoster(f) {
  if (isTmdbActive()) return getTmdbPoster(f);
  if (isTvdbActive()) return getTvdbArtwork(f, 'poster');
  return '';
}

function getActiveBackdrop(f) {
  if (isTmdbActive()) return getTmdbBackdrop(f);
  if (isTvdbActive()) return getTvdbArtwork(f, 'backdrop');
  return '';
}

function getActiveLogo(f) {
  if (isTmdbActive()) return getTmdbLogo(f);
  if (isTvdbActive()) return getTvdbArtwork(f, 'logo');
  return '';
}

function getActiveHeroBackdrop(f) {
  if (isTmdbActive()) {
    const url = getTmdbBackdrop(f);
    if (url) return url.replace('/t/p/w780/', '/t/p/w1280/');
  }
  if (isTvdbActive()) {
    const url = getTvdbArtwork(f, 'backdrop');
    if (url) return url;
  }
  return f.banner || '';
}

function isTmdbJwt(key) {
  return String(key).startsWith('eyJ');
}

function readStorageObject(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function setTmdbStatus(message, kind = '') {
  const el = $('tmdb-status');
  if (!el) return;
  el.textContent = message;
  el.className = `tmdb-status${kind ? ` ${kind}` : ''}`;
}

function setTvdbStatus(message, kind = '') {
  const el = $('tvdb-status');
  if (!el) return;
  el.textContent = message;
  el.className = `tmdb-status${kind ? ` ${kind}` : ''}`;
}

function updateArtworkUi() {
  for (const source of ['anilist', 'tmdb', 'tvdb']) {
    const radio = $(`art-source-${source}`);
    if (radio) radio.checked = state.artworkSource === source;
  }
  const tmdbFields = $('tmdb-fields');
  const tvdbFields = $('tvdb-fields');
  if (tmdbFields) tmdbFields.hidden = state.artworkSource !== 'tmdb';
  if (tvdbFields) tvdbFields.hidden = state.artworkSource !== 'tvdb';
  const note = $('art-source-note');
  if (!note) return;
  if (state.artworkSource === 'tmdb') {
    note.textContent = state.tmdbKey
      ? 'Using TMDB artwork.'
      : 'Enter a TMDB key below; falling back to AniList until then.';
  } else if (state.artworkSource === 'tvdb') {
    note.textContent = state.tvdbKey
      ? 'Using TVDB artwork.'
      : 'Enter a TVDB API key below; falling back to AniList until then.';
  } else {
    note.textContent = 'Using AniList posters and banners.';
  }
  note.className = 'tmdb-status';
}

function initArtwork() {
  let tmdbKey = '';
  let tvdbKey = '';
  let tvdbPin = '';
  try {
    tmdbKey = localStorage.getItem(TMDB_KEY_STORAGE) || '';
    tvdbKey = localStorage.getItem(TVDB_KEY_STORAGE) || '';
    tvdbPin = localStorage.getItem(TVDB_PIN_STORAGE) || '';
  } catch {
    tmdbKey = '';
    tvdbKey = '';
    tvdbPin = '';
  }
  state.tmdbCache = readStorageObject(TMDB_CACHE_STORAGE);
  state.tvdbCache = readStorageObject(TVDB_CACHE_STORAGE);
  state.tmdbKey = tmdbKey;
  state.tvdbKey = tvdbKey;
  state.tvdbPin = tvdbPin;

  if (tmdbKey) {
    $('tmdb-key').value = tmdbKey;
    $('tmdb-remember').checked = true;
    const count = Object.values(state.tmdbCache).filter((v) => typeof v === 'string'
      || (v && typeof v === 'object' && (v.backdrop || v.poster || v.logo))).length;
    setTmdbStatus(`Saved key loaded from this browser${count ? ` (artwork for ${count} title${count === 1 ? '' : 's'} cached)` : ''}.`, 'ok');
  } else {
    setTmdbStatus('Optional. Enter your TMDB key above.', '');
  }

  if (tvdbKey) {
    $('tvdb-key').value = tvdbKey;
    $('tvdb-pin').value = tvdbPin;
    $('tvdb-remember').checked = true;
    const count = Object.values(state.tvdbCache).filter((v) => v && typeof v === 'object' && (v.backdrop || v.poster || v.logo)).length;
    setTvdbStatus(`Saved key loaded from this browser${count ? ` (artwork for ${count} title${count === 1 ? '' : 's'} cached)` : ''}.`, 'ok');
  } else {
    setTvdbStatus('Optional. Enter your TVDB API key above.', '');
  }

  const panel = $('artwork-panel');
  if (panel) panel.open = state.artworkSource !== 'anilist' || Boolean(tmdbKey || tvdbKey);
  updateArtworkUi();
}

async function tmdbRequest(path, key = state.tmdbKey) {
  const url = new URL(`${TMDB_API}${path}`);
  const headers = { accept: 'application/json' };
  if (isTmdbJwt(key)) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  let res;
  try {
    res = await fetch(url.toString(), { headers });
  } catch {
    const err = new Error('TMDB network error');
    err.network = true;
    throw err;
  }
  if (res.status === 401 || res.status === 403) {
    const err = new Error('TMDB authentication failed');
    err.auth = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`TMDB HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function validateAndSaveTmdbKey() {
  const input = $('tmdb-key');
  const button = $('tmdb-save');
  const key = input.value.trim();
  if (!key) {
    setTmdbStatus('Enter a TMDB key, or use Forget to clear the saved one.', 'error');
    return;
  }
  const remember = $('tmdb-remember').checked;
  const previousLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Checking...';
  setTmdbStatus('Checking key with TMDB...');
  try {
    await tmdbRequest('/configuration', key);
  } catch (err) {
    button.disabled = false;
    button.textContent = previousLabel;
    if (err && err.auth) {
      setTmdbStatus('TMDB rejected that key. Check it and try again.', 'error');
    } else if (err && err.network) {
      setTmdbStatus('Could not reach TMDB. Check your connection and try again.', 'error');
    } else {
      setTmdbStatus(`TMDB check failed (${err?.message || 'unknown error'}).`, 'error');
    }
    return;
  }
  button.disabled = false;
  button.textContent = previousLabel;
  state.tmdbSession += 1;
  state.tmdbQueue = [];
  state.tmdbPending.clear();
  state.tmdbAuthError = false;
  state.tmdbKey = key;
  try {
    if (remember) localStorage.setItem(TMDB_KEY_STORAGE, key);
    else localStorage.removeItem(TMDB_KEY_STORAGE);
  } catch {
    // Private browsing or storage blocked; the key still works for this session.
  }
  state.artworkSource = 'tmdb';
  savePickerState();
  updateArtworkUi();
  renderList();
  setTmdbStatus(
    state.layout === 'horizontal'
      ? 'Key saved. Loading TMDB 16:9 backdrops as cards come into view.'
      : 'Key saved. Loading TMDB posters as cards come into view.',
    'ok'
  );
}

function forgetTmdbKey() {
  state.tmdbSession += 1;
  state.tmdbKey = '';
  state.tmdbCache = {};
  state.tmdbQueue = [];
  state.tmdbPending.clear();
  state.tmdbAuthError = false;
  $('tmdb-key').value = '';
  $('tmdb-remember').checked = false;
  try {
    localStorage.removeItem(TMDB_KEY_STORAGE);
    localStorage.removeItem(TMDB_CACHE_STORAGE);
  } catch {
    // Ignore storage failures.
  }
  if (state.artworkSource === 'tmdb') state.artworkSource = 'anilist';
  savePickerState();
  updateArtworkUi();
  renderList();
  setTmdbStatus('TMDB key and artwork cache cleared from this browser.', 'ok');
}

function pickBestTmdbImage(list, base) {
  const items = (Array.isArray(list) ? list : []).filter((b) => b && typeof b.file_path === 'string');
  if (items.length === 0) return null;
  const langScore = (b) => (b.iso_639_1 == null ? 2 : b.iso_639_1 === 'en' ? 1 : 0);
  items.sort((a, b) => langScore(b) - langScore(a)
    || (b.vote_average || 0) - (a.vote_average || 0)
    || (b.width || 0) - (a.width || 0));
  return `${base}${items[0].file_path}`;
}

function pickBestTmdbLogo(list) {
  const items = (Array.isArray(list) ? list : []).filter((b) => b && typeof b.file_path === 'string');
  if (items.length === 0) return null;
  const langScore = (b) => (b.iso_639_1 == null ? 2 : b.iso_639_1 === 'en' ? 1 : 0);
  const isSvg = (b) => /\.svg$/i.test(b.file_path) ? 1 : 0;
  items.sort((a, b) => isSvg(a) - isSvg(b)
    || langScore(b) - langScore(a)
    || (b.vote_average || 0) - (a.vote_average || 0)
    || (b.width || 0) - (a.width || 0));
  const chosen = items[0];
  return `${isSvg(chosen) ? 'https://image.tmdb.org/t/p/original' : 'https://image.tmdb.org/t/p/w500'}${chosen.file_path}`;
}

function queueTmdbBackdrop(f) {
  if (!isTmdbActive() || !f?.tmdb || state.tmdbAuthError) return;
  const key = tmdbRefKey(f.tmdb);
  if (!needsTmdbFetch(f.tmdb) || state.tmdbPending.has(key)) return;
  state.tmdbPending.add(key);
  state.tmdbQueue.push({ key, ref: f.tmdb, franchiseId: f.id, session: state.tmdbSession });
  pumpTmdbQueue();
}

function pumpTmdbQueue() {
  while (state.tmdbActive < TMDB_MAX_CONCURRENCY && state.tmdbQueue.length > 0) {
    const job = state.tmdbQueue.shift();
    if (job.session !== state.tmdbSession) {
      state.tmdbPending.delete(job.key);
      continue;
    }
    state.tmdbActive += 1;
    fetchTmdbBackdrop(job)
      .catch(() => {})
      .finally(() => {
        state.tmdbActive -= 1;
        state.tmdbPending.delete(job.key);
        pumpTmdbQueue();
        updateTmdbIdleStatus();
      });
  }
}

async function fetchTmdbBackdrop(job) {
  let data;
  try {
    data = await tmdbRequest(`/${job.ref.type}/${job.ref.id}/images`);
  } catch (err) {
    if (job.session !== state.tmdbSession) return;
    if (err && err.auth) {
      state.tmdbAuthError = true;
      setTmdbStatus('TMDB rejected the saved key. Update it or click Forget.', 'error');
      return;
    }
    if (err && err.status === 404) {
      state.tmdbCache[job.key] = { backdrop: null, poster: null, logo: null };
      saveTmdbCache();
      return;
    }
    if (err && err.status === 429) {
      setTmdbStatus('TMDB rate limit reached. Try again in a moment.', 'error');
      return;
    }
    setTmdbStatus('Could not load artwork from TMDB. Check your connection.', 'error');
    return;
  }
  if (job.session !== state.tmdbSession) return;
  const entry = {
    backdrop: pickBestTmdbImage(data?.backdrops, TMDB_IMAGE_BASE),
    poster: pickBestTmdbImage(data?.posters, TMDB_POSTER_BASE),
    logo: pickBestTmdbLogo(data?.logos),
  };
  state.tmdbCache[job.key] = entry;
  saveTmdbCache();
  if (isTmdbActive()) applyTmdbToCards(job.franchiseId, entry);
}

function saveTmdbCache() {
  try {
    localStorage.setItem(TMDB_CACHE_STORAGE, JSON.stringify(state.tmdbCache));
  } catch {
    // Storage can be full or blocked; the cache still works in memory.
  }
}

function applyDialogPoster(franchiseId, url) {
  if (state.dialogId !== franchiseId || !url) return;
  const cover = $('dialog-cover');
  if (!cover) return;
  cover.classList.remove('missing');
  if (cover.getAttribute('src') !== url) cover.src = url;
  const f = state.byId.get(franchiseId);
  if (f) cover.alt = `${f.title} cover`;
}

function applyTmdbToCards(franchiseId, entry) {
  if (!isTmdbActive()) return;
  for (const card of document.querySelectorAll(`.card[data-id="${franchiseId}"]`)) {
    const img = card.querySelector('.card-cover');
    if (!img) continue;
    const url = state.layout === 'horizontal' ? entry?.backdrop : entry?.poster;
    if (!url) continue;
    img.classList.remove('missing');
    if (img.getAttribute('src') !== url) img.src = url;
  }
  applyDialogPoster(franchiseId, entry?.poster);
}

function updateTmdbIdleStatus() {
  if (!isTmdbActive() || state.tmdbAuthError) return;
  if (state.tmdbActive !== 0 || state.tmdbQueue.length > 0) return;
  const count = Object.values(state.tmdbCache).filter((v) => typeof v === 'string'
    || (v && typeof v === 'object' && (v.backdrop || v.poster || v.logo))).length;
  if (count > 0) {
    setTmdbStatus(`TMDB key active. Artwork cached for ${count} title${count === 1 ? '' : 's'} in this browser.`, 'ok');
  }
}

async function tvdbLogin(key, pin = '') {
  let res;
  try {
    res = await fetch(`${TVDB_API}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(pin ? { apikey: key, pin } : { apikey: key }),
    });
  } catch {
    const err = new Error('TVDB network error');
    err.network = true;
    throw err;
  }
  if (res.status === 401 || res.status === 403) {
    const err = new Error('TVDB authentication failed');
    err.auth = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`TVDB HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const body = await res.json().catch(() => null);
  const token = body?.data?.token;
  if (!token) {
    const err = new Error('TVDB login returned no token');
    err.auth = true;
    throw err;
  }
  return token;
}

async function tvdbRequest(path, key = state.tvdbKey, pin = state.tvdbPin) {
  const getToken = async () => {
    if (state.tvdbToken && state.tvdbTokenKey === key) return state.tvdbToken;
    const token = await tvdbLogin(key, pin);
    state.tvdbToken = token;
    state.tvdbTokenKey = key;
    return token;
  };
  const doFetch = async (token) => {
    try {
      return await fetch(`${TVDB_API}${path}`, {
        headers: { accept: 'application/json', Authorization: `Bearer ${token}` },
      });
    } catch {
      const err = new Error('TVDB network error');
      err.network = true;
      throw err;
    }
  };
  let token = await getToken();
  let res = await doFetch(token);
  if (res.status === 401) {
    state.tvdbToken = '';
    state.tvdbTokenKey = '';
    token = await getToken();
    res = await doFetch(token);
  }
  if (res.status === 401 || res.status === 403) {
    const err = new Error('TVDB authentication failed');
    err.auth = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`TVDB HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function validateAndSaveTvdbKey() {
  const keyInput = $('tvdb-key');
  const pinInput = $('tvdb-pin');
  const button = $('tvdb-save');
  const key = keyInput.value.trim();
  const pin = pinInput.value.trim();
  if (!key) {
    setTvdbStatus('Enter a TVDB API key, or use Forget to clear the saved one.', 'error');
    return;
  }
  const remember = $('tvdb-remember').checked;
  const previousLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Checking...';
  setTvdbStatus('Checking key with TVDB...');
  try {
    const token = await tvdbLogin(key, pin);
    state.tvdbToken = token;
    state.tvdbTokenKey = key;
  } catch (err) {
    button.disabled = false;
    button.textContent = previousLabel;
    if (err && err.auth) {
      setTvdbStatus('TVDB rejected that key (or it needs a PIN). Check it and try again.', 'error');
    } else if (err && err.network) {
      setTvdbStatus('Could not reach TVDB. Check your connection and try again.', 'error');
    } else {
      setTvdbStatus(`TVDB check failed (${err?.message || 'unknown error'}).`, 'error');
    }
    return;
  }
  button.disabled = false;
  button.textContent = previousLabel;
  state.tvdbSession += 1;
  state.tvdbQueue = [];
  state.tvdbPending.clear();
  state.tvdbAuthError = false;
  state.tvdbKey = key;
  state.tvdbPin = pin;
  try {
    if (remember) {
      localStorage.setItem(TVDB_KEY_STORAGE, key);
      if (pin) localStorage.setItem(TVDB_PIN_STORAGE, pin);
      else localStorage.removeItem(TVDB_PIN_STORAGE);
    } else {
      localStorage.removeItem(TVDB_KEY_STORAGE);
      localStorage.removeItem(TVDB_PIN_STORAGE);
    }
  } catch {
    // Private browsing or storage blocked; the key still works for this session.
  }
  state.artworkSource = 'tvdb';
  savePickerState();
  updateArtworkUi();
  renderList();
  setTvdbStatus(
    state.layout === 'horizontal'
      ? 'Key saved. Loading TVDB backgrounds as cards come into view.'
      : 'Key saved. Loading TVDB posters as cards come into view.',
    'ok'
  );
}

function forgetTvdbKey() {
  state.tvdbSession += 1;
  state.tvdbKey = '';
  state.tvdbPin = '';
  state.tvdbToken = '';
  state.tvdbTokenKey = '';
  state.tvdbCache = {};
  state.tvdbQueue = [];
  state.tvdbPending.clear();
  state.tvdbAuthError = false;
  $('tvdb-key').value = '';
  $('tvdb-pin').value = '';
  $('tvdb-remember').checked = false;
  try {
    localStorage.removeItem(TVDB_KEY_STORAGE);
    localStorage.removeItem(TVDB_PIN_STORAGE);
    localStorage.removeItem(TVDB_CACHE_STORAGE);
  } catch {
    // Ignore storage failures.
  }
  if (state.artworkSource === 'tvdb') state.artworkSource = 'anilist';
  savePickerState();
  updateArtworkUi();
  renderList();
  setTvdbStatus('TVDB key and artwork cache cleared from this browser.', 'ok');
}

function pickBestTvdbArtwork(list, typeId) {
  const items = (Array.isArray(list) ? list : []).filter((a) => a && Number(a.type) === typeId && typeof a.image === 'string' && a.image);
  if (items.length === 0) return null;
  const langScore = (a) => {
    const lang = String(a.language || '').toLowerCase();
    return lang === 'eng' ? 2 : (!lang || lang === 'null' ? 1 : 0);
  };
  items.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)
    || langScore(b) - langScore(a)
    || (Number(b.width) || 0) - (Number(a.width) || 0));
  const image = items[0].image;
  if (/^https?:\/\//i.test(image)) return image.replace(/^http:\/\//i, 'https://');
  return `https://artworks.thetvdb.com${image.startsWith('/') ? '' : '/'}${image}`;
}

function queueTvdbArtwork(f) {
  if (!isTvdbActive() || !f?.tvdb || state.tvdbAuthError) return;
  const key = String(f.tvdb);
  if (!needsTvdbFetch(f.tvdb) || state.tvdbPending.has(key)) return;
  state.tvdbPending.add(key);
  state.tvdbQueue.push({ key, franchiseId: f.id, session: state.tvdbSession });
  pumpTvdbQueue();
}

function pumpTvdbQueue() {
  while (state.tvdbActive < TVDB_MAX_CONCURRENCY && state.tvdbQueue.length > 0) {
    const job = state.tvdbQueue.shift();
    if (job.session !== state.tvdbSession) {
      state.tvdbPending.delete(job.key);
      continue;
    }
    state.tvdbActive += 1;
    fetchTvdbArtwork(job)
      .catch(() => {})
      .finally(() => {
        state.tvdbActive -= 1;
        state.tvdbPending.delete(job.key);
        pumpTvdbQueue();
        updateTvdbIdleStatus();
      });
  }
}

async function fetchTvdbArtwork(job) {
  let data;
  try {
    data = await tvdbRequest(`/series/${job.key}/artworks`);
  } catch (err) {
    if (job.session !== state.tvdbSession) return;
    if (err && err.auth) {
      state.tvdbAuthError = true;
      setTvdbStatus('TVDB rejected the saved key. Update it or click Forget.', 'error');
      return;
    }
    if (err && err.status === 404) {
      state.tvdbCache[job.key] = { backdrop: null, poster: null, logo: null };
      saveTvdbCache();
      return;
    }
    if (err && err.status === 429) {
      setTvdbStatus('TVDB rate limit reached. Try again in a moment.', 'error');
      return;
    }
    setTvdbStatus('Could not load artwork from TVDB. Check your connection.', 'error');
    return;
  }
  if (job.session !== state.tvdbSession) return;
  const list = data?.data?.artworks || data?.artworks || [];
  const entry = {
    backdrop: pickBestTvdbArtwork(list, TVDB_TYPE_BACKGROUND),
    poster: pickBestTvdbArtwork(list, TVDB_TYPE_POSTER),
    logo: pickBestTvdbArtwork(list, TVDB_TYPE_LOGO),
  };
  state.tvdbCache[job.key] = entry;
  saveTvdbCache();
  if (isTvdbActive()) applyTvdbToCards(job.franchiseId, entry);
}

function saveTvdbCache() {
  try {
    localStorage.setItem(TVDB_CACHE_STORAGE, JSON.stringify(state.tvdbCache));
  } catch {
    // Storage can be full or blocked; the cache still works in memory.
  }
}

function applyTvdbToCards(franchiseId, entry) {
  if (!isTvdbActive()) return;
  for (const card of document.querySelectorAll(`.card[data-id="${franchiseId}"]`)) {
    const img = card.querySelector('.card-cover');
    if (!img) continue;
    const url = state.layout === 'horizontal' ? entry?.backdrop : entry?.poster;
    if (!url) continue;
    img.classList.remove('missing');
    if (img.getAttribute('src') !== url) img.src = url;
  }
  applyDialogPoster(franchiseId, entry?.poster);
}

function updateTvdbIdleStatus() {
  if (!isTvdbActive() || state.tvdbAuthError) return;
  if (state.tvdbActive !== 0 || state.tvdbQueue.length > 0) return;
  const count = Object.values(state.tvdbCache).filter((v) => v && typeof v === 'object' && (v.backdrop || v.poster || v.logo)).length;
  if (count > 0) {
    setTvdbStatus(`TVDB key active. Artwork cached for ${count} title${count === 1 ? '' : 's'} in this browser.`, 'ok');
  }
}

function observeArtworkCards() {
  if (!('IntersectionObserver' in window)) return;
  if (!artworkObserver) {
    artworkObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const f = state.byId.get(Number(entry.target.dataset.id));
        if (!f) continue;
        if (entry.target.dataset.artFetch === 'tvdb') queueTvdbArtwork(f);
        else queueTmdbBackdrop(f);
      }
    }, { rootMargin: '400px 0px' });
  }
  artworkObserver.disconnect();
  if (!isTmdbActive() && !isTvdbActive()) return;
  for (const card of $('grid').querySelectorAll('.card[data-art-fetch]')) {
    artworkObserver.observe(card);
  }
}

function updateSummary() {
  const count = state.selected.size;
  $('selected-count').textContent = String(count);

  const download = $('download-btn');
  const copy = $('copy-btn');
  download.disabled = count === 0;
  copy.disabled = count === 0;

  const note = $('panel-note');
  if (count === 0) {
    note.textContent = 'Select at least one franchise.';
  } else if (count <= 100) {
    note.textContent = `${count} ${plural(count, 'folder', 'folders')}. The collection's All tab will be included.`;
  } else {
    note.textContent = `${count} folders. The All tab is omitted for large collections.`;
  }
}

function updateHash() {
  const ids = [...state.selected].sort((a, b) => a - b);
  const hash = `#ids=${ids.join(',')}`;
  try {
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
  } catch {
    // file:// or a restricted context; the picker still works without the URL update.
  }
}

function buildLayout() {
  if (!state.data || state.selected.size === 0) return null;

  const title = ($('collection-title').value || '').trim() || 'Anime Franchises';
  const chosen = state.franchises
    .filter((f) => state.selected.has(f.id))
    .sort((a, b) => a.rank - b.rank);

  const horizontal = state.layout === 'horizontal';
  const folders = chosen.map((f) => {
    const wideArt = getActiveHeroBackdrop(f) || '';
    return {
      id: `folder-${f.id}`,
      title: f.title,
      shape: horizontal ? 'LANDSCAPE' : 'POSTER',
      hideTitle: false,
      coverImageUrl: horizontal
        ? (wideArt || f.cover || '')
        : (getActivePoster(f) || f.cover || ''),
      coverEmoji: '',
      focusGifUrl: '',
      focusGifEnabled: true,
      heroBackdropUrl: wideArt,
      heroVideoUrl: '',
      titleLogoUrl: getActiveLogo(f) || '',
      sources: [
        {
          catalogId: f.catalogId,
          type: 'anime',
          name: f.title,
          genre: 'None',
          baseType: 'anime',
          aiometadata: { version: 1, catalog: f.blueprint },
        },
      ],
    };
  });

  return {
    exportType: 'aiometadataCollections',
    exportVersion: 1,
    entries: [
      {
        kind: 'collection',
        id: 'anime-franchises-custom',
        title,
        hideTitle: false,
        backdropImageUrl: '',
        pinToTop: true,
        focusGlowEnabled: true,
        viewMode: 'TABBED_GRID',
        showAllTab: chosen.length <= 100,
        folders,
      },
    ],
  };
}

function collectionJson() {
  const layout = buildLayout();
  return layout ? JSON.stringify(layout, null, 2) : null;
}

function downloadCollection() {
  const layout = buildLayout();
  if (!layout) return;
  const json = JSON.stringify(layout, null, 2);
  const title = layout.entries[0].title;
  const count = layout.entries[0].folders.length;
  const filename = `${slugify(title)}.aiometadata.json`;

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  setStatus(`Downloaded ${filename} with ${count} ${plural(count, 'franchise', 'franchises')}.`);
}

async function copyCollection() {
  const json = collectionJson();
  if (!json) return;
  const count = state.selected.size;
  const copied = await copyText(json);
  if (copied) {
    setStatus(`Copied JSON for ${count} ${plural(count, 'franchise', 'franchises')} to the clipboard.`);
  } else {
    setStatus('Clipboard copy was blocked. Use Download JSON instead.', true);
  }
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the textarea fallback.
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function setStatus(message, isError = false) {
  const status = $('status');
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function clearStatus() {
  setStatus('');
}

init();
