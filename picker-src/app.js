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
  dialogId: null,
};

const DEFAULT_TITLE = 'Anime Franchises';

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
  applyInitialSelection();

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

function applyInitialSelection() {
  const fromHash = selectionFromHash();
  if (fromHash) {
    state.selected = fromHash;
    return;
  }
  // No shared selection in the URL: start with the top 100 ticked.
  state.selected = defaultSelection();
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
  });
  $('genre').addEventListener('change', (event) => {
    state.genre = event.target.value;
    renderList();
  });
  $('titles-filter').addEventListener('change', (event) => {
    state.titlesFilter = event.target.value;
    renderList();
  });
  $('installments-filter').addEventListener('change', (event) => {
    state.installmentsFilter = event.target.value;
    renderList();
  });
  $('sort').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderList();
  });
  $('view').addEventListener('change', (event) => {
    state.view = event.target.value;
    renderList();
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

  $('download-btn').addEventListener('click', downloadCollection);
  $('copy-btn').addEventListener('click', copyCollection);

  $('collection-title').addEventListener('input', () => clearStatus());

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
  applyLayoutUi();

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
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function afterSelectionChange() {
  clearStatus();
  updateHash();
  renderList();
  updateSummary();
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

  const img = document.createElement('img');
  img.className = 'card-cover';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = '';
  const useBanner = state.layout === 'horizontal' && Boolean(f.banner);
  const imageSrc = useBanner ? f.banner : f.cover;
  if (imageSrc) img.src = imageSrc;
  else img.classList.add('missing');
  if (state.layout === 'horizontal' && !useBanner) img.classList.add('is-cover-fallback');
  let triedCoverFallback = false;
  img.addEventListener('error', () => {
    if (!triedCoverFallback && useBanner && f.cover && img.getAttribute('src') !== f.cover) {
      triedCoverFallback = true;
      img.classList.add('is-cover-fallback');
      img.src = f.cover;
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
  cover.classList.remove('missing');
  if (f.cover) {
    cover.src = f.cover;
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

  const folders = chosen.map((f) => ({
    id: `folder-${f.id}`,
    title: f.title,
    shape: 'POSTER',
    hideTitle: false,
    coverImageUrl: f.cover || '',
    coverEmoji: '',
    focusGifUrl: '',
    focusGifEnabled: true,
    heroBackdropUrl: '',
    heroVideoUrl: '',
    titleLogoUrl: '',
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
  }));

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
