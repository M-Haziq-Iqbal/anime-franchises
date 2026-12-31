# Anime Franchises for AIOMetadata

An importable **AIOMetadata collection** plus a static Stremio-compatible catalog addon. Each franchise becomes a folder tile; opening a folder shows that franchise's installments, in release order, as normal IMDb-backed titles that AIOMetadata resolves to its configured metadata providers.

- **Collection files:** [`collections/`](collections/)
- **Franchise picker (GitHub Pages root):** https://m-haziq-iqbal.github.io/anime-franchises/ (`/picker/` redirects here and keeps any shared `#ids=…` selection)
- **Static addon (GitHub Pages):** `https://m-haziq-iqbal.github.io/anime-franchises/manifest.json`
- **Data source:** AniList's public relation graph (top 5,000 popular anime plus everything related to them), mapped to IMDb through [Fribb's anime-lists](https://github.com/Fribb/anime-lists).

## Why AniList instead of LiveChart?

LiveChart's franchise list is the closest match to this idea, but its pages are behind a Cloudflare rate limit: after roughly 30 franchise page fetches it started answering `429`, even from a real browser session. chiaki.site's Watch Order groups were the next candidate, but its Watch Order pages have a per-IP daily quota, which was reached during testing. AniList's public GraphQL API has a documented rate limit (30 requests/minute) and exposes anime-to-anime relations, so the franchise groups here are built from that relation graph instead. The result is the same browsing model: one folder per franchise, every installment inside.

## What is included

| File | What it is |
| --- | --- |
| `anime-franchises-top-100.aiometadata.json` | Collection `Anime Franchises` with the 100 most popular franchises (by summed AniList popularity). Best first import. |
| `anime-franchises-top-250.aiometadata.json` | Same, top 250. |
| `anime-franchises-a-z.aiometadata.json` | Nine smaller collections split by title (`A–C`, `D–F`, … `#`) covering every franchise. Best for a complete install without one huge folder list. |
| `anime-franchises-all.aiometadata.json` | One `Anime Franchises · Complete` collection containing every franchise. Large; slower in the builder and client. |
| `docs/` | The GitHub Pages site: the franchise picker is the main page (`index.html`, `app.js`, `style.css`), plus `manifest.json`, `catalog/anime/…`, and `picker-data.json`. |
| `docs/picker/index.html` | Old `/picker/` links redirect to the root while preserving `?…` and `#ids=…`. |
| `picker-src/` | Source files for the picker (`index.html`, `app.js`, `style.css`); `build.mjs` copies them to the `docs/` root. |
| `scripts/` | Reproducible data collection, build, validation, and local-server scripts. |

## Franchise picker

Open https://m-haziq-iqbal.github.io/anime-franchises/ to build a custom collection without editing files:

1. The page starts with the top 100 franchises ticked. Search, filter by genre, **catalog entries** (`1 only`, `2+`, `3+`, `5+`, `10+`), or **installments** (`3+`, `5+`, `10+`, `20+`, `50+`), sort by popularity, title, **most entries**, most installments, or newest, or use the presets (**Top 100**, **Top 250**, **Select shown**, **Clear all**).
2. Toggle individual franchises with the checkbox on each card, or click a card to open its **installments dialog** and see every AniList installment (title, year, format, IMDb/AniList link). The dialog also has an Add/Remove button. Installments that share an IMDb series with another entry or have no IMDb mapping are shown for reference, clearly labelled as not separate catalog cards.
3. Optionally change the collection title.
4. Click **Download collection JSON** (or **Copy JSON**).
5. Import the downloaded `*.aiometadata.json` file into AIOMetadata the same way as the files in `collections/`.

Use the **Poster / Horizontal** switch in the list bar to change the card shape: **Poster** shows vertical cover art, while **Horizontal** uses wide AniList banner art cropped to 16:9 (falling back to the cover when no banner exists). The same layout choice is exported to the collection: **Poster** creates folder tile shape `POSTER` with the portrait poster as `coverImageUrl`; **Horizontal** creates `LANDSCAPE` (Wide) folders using the active provider's 16:9 backdrop/background (or the AniList banner as fallback) as `coverImageUrl`. For alternative artwork, open the **Artwork (BYOK optional)** panel in the sidebar and pick exactly one source:

- **AniList** (default, no key): portrait covers and wide banners (banners are cropped to 16:9 in Horizontal mode)
- **TMDB** (BYOK): TMDB v3 key or v4 read token → portrait posters, 16:9 backdrops, and title logos
- **TVDB** (BYOK): TVDB v4 API key (plus optional subscriber PIN) → posters, backgrounds, and clear logos

Only one source is active at a time. Switching between TMDB and TVDB keeps both remembered keys but uses only the selected provider; selecting AniList turns provider artwork off without deleting keys. Keys are kept in browser memory, or `localStorage` when **Remember on this device** is checked for that provider, are sent only to that provider's API, and are never written into the downloaded collection JSON. Artwork (posters for Poster mode and the franchise dialog cover, backdrops/backgrounds for Horizontal mode, and logos for each folder's `titleLogoUrl`) loads lazily for visible cards, caches in `localStorage`, and falls back to AniList when missing. In Poster mode folder covers use the active provider's poster; in Horizontal mode they use its backdrop/background (TMDB upgraded to `w1280`). `titleLogoUrl` uses the provider's logo, and `heroBackdropUrl` uses the wide backdrop/background with the AniList banner as fallback. Only public image URLs are included. **Forget** clears that provider's key, cache, and artwork. TVDB IDs come from Fribb for 1,259 of 1,285 franchises; TMDB refs cover 1,283. Everything runs in the browser — there is no backend. Your current picks, search text, genre/count filters, sort, view, layout, and collection title are saved automatically in `localStorage` and restored when you come back; a URL with `#ids=…` overrides the saved selection so shared links still open what they promise. The selected franchise IDs are also kept in the URL hash, so you can bookmark or share a selection. Clicking the **Anime Franchises** heading resets the picker to its initial state and overwrites the locally saved state with those defaults (top 100 selected, default filters, title, and sort). The picker writes the same built-in `aiometadataCollections` layout format, including each chosen folder's embedded catalog blueprint. Collections with more than 100 folders omit the All tab to keep them light.

The current build contains **1,285 franchises**, **2,239 IMDb-mapped catalog entries**, and **5,102 AniList installments** (generated 2026-12-30). 931 franchises have a single catalog entry because their seasons share one IMDb series or only one installment maps to IMDb.

A franchise needs at least two AniList installments and at least one IMDb-mapped title. Catalog cards stay IMDb-based for reliable playback, so seasons sharing one IMDb series collapse into one card. Entries with no IMDb mapping in Fribb's list (some OVAs, specials, music videos) are skipped from the catalog but still listed in the picker's installments dialog. AniList relations of type `CHARACTER`, `OTHER` and `ADAPTATION`/`SOURCE` are ignored. `PARENT`, `SIDE_STORY` and `SPIN_OFF` links are only followed for leaf groups that hang off a single franchise core, so crossover titles such as *Lupin vs. Detective Conan* or *Nisekoimonogatari* do not merge unrelated franchises.

## Import into AIOMetadata

> Hosting note: AIOMetadata fetches each catalog from the `sourceUrl` embedded in the collection file. The published files point at `https://m-haziq-iqbal.github.io/anime-franchises/`. If you move the addon to another host, rebuild with that URL first: `node scripts/build.mjs --base-url https://your.host/path`.

1. Open your AIOMetadata configuration in a browser and log in to your saved setup.
2. Go to **Catalogs → Collections** (Collections & Widgets), choose **Build**, and click **Import JSON**.
3. Paste or upload one of the `collections/*.aiometadata.json` files. Start with `anime-franchises-top-100.aiometadata.json`.
4. Review the import summary. The file carries catalog definitions for every folder, so the builder should offer to add the needed catalogs as rebuildable/missing catalogs. Apply the import (add the collection and catalogs).
5. Click **Save** to store the configuration on your AIOMetadata server.
6. Use **Export & share** to download the layout for **Nuvio** or **Fusion**, then import that exported file in the app.

Each folder's catalog has a fixed public URL, so saving the AIOMetadata configuration is enough; there is no separate addon to install. The addon's `manifest.json` can also be added through **Custom Manifest Integration** if you only want a few individual franchise catalogs.

### Local use instead of GitHub Pages

If you run AIOMetadata yourself on the same machine, you can serve the addon locally:

```powershell
node scripts/build.mjs --base-url http://127.0.0.1:8787
node scripts/serve.mjs 8787
```

AIOMetadata's outbound guard blocks private/loopback addresses by default. Add `127.0.0.1` to the `OUTBOUND_ALLOWED_PRIVATE_HOSTS` setting/environment variable for that AIOMetadata instance, then import the rebuilt collection file.

## Rebuilding and refreshing

```powershell
# Fetch/refresh AniList pages (cached in data/anilist-pages, resumes where it left off)
node scripts/scrape-anilist.mjs

# Fetch AniList banner images for the picker's horizontal poster layout
node scripts/fetch-banners.mjs

# Build catalog JSON and collection files for a host
node scripts/build.mjs --base-url https://m-haziq-iqbal.github.io/anime-franchises

# Validate the generated files
node scripts/validate.mjs
```

The AniList scrape only needs plain Node.js (v18+ for built-in `fetch`). It writes `data/franchises.json`; `fetch-banners.mjs` caches `data/banners.json`; `build.mjs` turns them into the static addon, picker data, and AIOMetadata layout files.

## Publishing (GitHub Pages)

The repository is set up to publish the contents of `docs/` from the `main` branch. After a rebuild, commit the updated `docs/` and `collections/` folders and push; GitHub Pages serves them at `https://m-haziq-iqbal.github.io/anime-franchises/`.

## Notes and limitations

- Folder covers use AniList cover art; item cards are resolved by AIOMetadata from their IMDb IDs, so your selected metadata/artwork providers still apply.
- Catalog pagination is static: the first page is `catalog/anime/franchise-<id>.json`, and further pages are `catalog/anime/franchise-<id>/skip=20.json`, `skip=40.json`, and so on.
- "Top" ordering is popularity-based and is not a quality ranking. Use the A–Z files if you want every generated franchise.
- AniList relation data changes over time; rerun the scrape and build to refresh.
