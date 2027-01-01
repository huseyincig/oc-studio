---
name: oc-pixabay-stock
description: Use when sourcing stock photos, illustrations, vectors, or B-roll video through the oc-pixabay MCP server; includes readiness and API-key checks, token-lean search and free cached pagination/detail inspection, workspace download with attribution compliance, and downstream handoff to local image prep, GIMP, Inkscape, HyperFrames, and FFmpeg.
---

# Stock Asset Sourcing Method

Use this skill whenever you find, evaluate, or download stock imagery and B-roll through
`oc-pixabay`. It is role-agnostic: any agent sourcing licensed visual assets can follow it.
Tool names below are the bare MCP names; in a session they are prefixed with `oc-pixabay_`
(for example `oc-pixabay_pixabay_status`).

**Code Mode discovery:** under OpenCode V2 Code Mode (`execute`), discover tool schemas via
`search("oc-pixabay")` and call `tools.<ns>.<tool>(input)`; when Code Mode is disabled, call
`oc-pixabay_<tool>` directly.

**Language rule:** Skill instructions stay in English. Campaign notes follow the target language; search using the keywords/language most likely to find the actual subject, including synonyms or another language when useful. Never translate approved copy.

## The 8 tools at a glance

| Tool | Purpose |
| --- | --- |
| `pixabay_status` | Preflight: API-key mode (demo vs user key), data directory, cache and rate-limit state |
| `pixabay_search_images` | Token-lean slim image hits for photos, illustrations, and vectors |
| `pixabay_search_videos` | Token-lean slim B-roll video hits |
| `pixabay_paginate` | Return the next 12 hits free from the cached 50-hit window; fetch the next API page only when that window is exhausted |
| `pixabay_get_detail` | Expand one cached hit to full metadata before downloading |
| `pixabay_download_asset` | Download a chosen size into the workspace and record attribution |
| `pixabay_library_list` | List locally downloaded assets stored in the persistent library manifest |
| `pixabay_library_remove` | Remove a stored asset and its manifest record from the persistent local library (leaves 24h search cache and workspace copies untouched) |

## Stage 1 — Readiness and honest key handling

`oc-pixabay` works out of the box: it uses the user's key when configured, otherwise a built-in
demo key. A missing user key is never a reason to skip searching.

1. Call `pixabay_status` before any search. Read `using_demo_key` and the rate-limit snapshot.
2. **Demo key** (`using_demo_key: true`): search and download normally, but it is shared and tightly
   rate-limited, so keep queries few. Assets carry the same Pixabay terms (Stage 5).
3. **User key** (`PIXABAY_API_KEY` or `~/.config/opencode/oc-pixabay.json`) raises the limits. If
   limits bite on the demo key, tell the user they can write `{ "apiKey": "<their key>" }` to that
   file themselves; it is hot-reloaded without restart. Never ask for the key in chat or tool args,
   and never echo or log it.
4. A rejected key (HTTP error), an exhausted quota or no suitable hit: **say so plainly**, back off
   instead of hammering the endpoint, and continue down the acquisition order in
   `oc-art-direction-design` `references/real-visual-sourcing.md` (which also owns the
   no-silent-downgrade rule). Never fabricate stock assets or attribution records, and never present
   a placeholder or a file of unknown licence as a licensed asset.

## Stage 2 — Token-lean search discipline

Search by the actual editorial visual job (subject/action/place/model/count, framing, mood and authenticity) rather than generic category nouns. Inspect candidate content, not just tags; never present a generic location/product/person as the named real subject. If exact evidence unavailable, use a transparently illustrative alternative only within brief or surface the gap.

Start narrow, shortlist from slim hits, and spend detail calls only on candidates.

1. Pick the right endpoint: `pixabay_search_images` for stills, `pixabay_search_videos` for B-roll.
2. Pass only necessary constraints up front instead of over-filtering (keep `query` concise and
   <= 100 characters per the Pixabay API limit):

   | Parameter | Use it for |
   | --- | --- |
   | `orientation` | Images only (`pixabay_search_images`): `"vertical"` for 9:16 Reels/Stories; `"horizontal"` for 16:9 YouTube/banners. For videos, inspect returned `renditions` width/height instead. |
   | `image_type` / `video_type` | `"photo"`, `"illustration"`, or `"vector"` for stills; `"film"` or `"animation"` for videos |
   | `category` | Optional Pixabay category filter on both image and video search |
   | `colors` | Palette alignment with the campaign color system (images) |
   | `editors_choice` | Boolean: restrict to Editor's Choice images or videos |
   | `order` | `"popular"` or `"latest"` result ordering (both searches) |
   | `min_width`, `min_height` | Reject assets too small for their actual placed crop before downloading |
   | `safesearch` | Boolean: enable safe-search filtering (both searches) |
   | `lang` | `"de"`, `"tr"`, `"en"` (or the briefed target language) for keyword matching |
   | `full_tags` | Boolean: return all tags instead of the first 8 (searches and `pixabay_paginate`; defaults `false`) |

   ```text
   pixabay_search_images {
     query: "<subject and action>",
     image_type: "photo",
     safesearch: true
   }
   ```

3. Slim hits are designed for triage: triage by metadata and aspect. Hits are text/URLs, not visual inspection. Open the shortlisted preview or downloaded file with a model-visible image reader before selecting; do not expand every hit.
4. Need more options? Call `pixabay_paginate { result_id, full_tags? }` on the same cached search:
   it serves 12 hits at a time **free from the cached 50-hit window** and fetches the next API
   page **only when that window is exhausted**. If no suitable hit remains, make one materially changed query (synonym/language, relax optional filters or croppable dimensions) before using the sourcing fallback; do not repeat the cached query.
   - **Visual-term query reformulation + English fallback:** replace abstract marketing nouns
     (`"innovation"`, `"quality"`, `"success"`) with visible concrete subjects plus lighting and
     angle terms (for example, `"ceramic pour-over coffee morning window light overhead"`). When
     Turkish or German queries return sparse or generic hits, fall back to `lang: "en"` (never
     translate approved deliverable copy). Relax `colors` and `category` filters before moving to
     keyless Openverse or Wikimedia Commons.
5. Call `pixabay_get_detail` only for the shortlisted few. Confirm dimensions, license/attribution
   fields, and suitability before any download.

**Known hit ID:** to reuse a specific asset (for example from attribution notes or the user), call
`pixabay_get_detail { kind: "image" | "video", hit_id }` or
`pixabay_download_asset { kind, hit_id, ... }` directly, without a prior search or `result_id`. It looks
the ID up through the API, so it can still fail on rate limits or a removed asset; report that.

## Stage 3 — Workspace download (never hotlink)

1. Download with `pixabay_download_asset` and `save_to_workspace: true`. Without `workspace_path`,
   files land under `assets/stock/` with an `assets/stock/ATTRIBUTION.md` ledger. For a
   project-scoped download, pass `workspace_path` as the exact destination **file** path under
   `projects/YYYY-MM-DD-slug/assets/` (for example
   `projects/YYYY-MM-DD-slug/assets/stock/pixabay-image-<hit-id>-large.jpg`); the path must stay
   inside `assets/` or `projects/YYYY-MM-DD-slug/assets/` and must not target `ATTRIBUTION.md`
   directly. Attribution is then recorded in that assets root's `stock/ATTRIBUTION.md` — for
   example `projects/YYYY-MM-DD-slug/assets/stock/ATTRIBUTION.md`.
2. Choose the smallest size listed in the hit's `available_sizes` / `renditions` that meets the
   delivery canvas (`fullhd`, `original`, and `vector` require elevated Pixabay API access; standard
   keys expose `preview`, `web`, and `large`):

   | Asset | Valid sizes | When to choose |
   | --- | --- | --- |
   | Images | `preview`, `web`, `large`, `fullhd`, `original`, `vector` | `preview` for quick composition triage; `web` for small layouts; `large`/`fullhd` for social; `original` for retouch or print; `vector` for SVG artwork |
   | Videos | `large`, `medium`, `small`, `tiny` | `large` for 16:9 masters or 9:16 reframes; `medium`/`small` for overlays; `tiny` for rough previews |

3. **Never hotlink remote URLs** in layouts, SVG markup, HTML, video filters, or exports. Every
   asset used in a deliverable must be a local file under `assets/stock/` or
   `projects/YYYY-MM-DD-slug/assets/stock/`, so renders stay reproducible offline and license
   records stay attached to the actual bytes.
4. Verify the downloaded file exists, opens, and matches the shortlisted hit: dimensions,
   orientation, subject, and visual quality. Visually inspect before handing it downstream.

## Stage 4 — Downstream handoff

| Stock type | Handoff path |
| --- | --- |
| Photos needing upscaling or cutout | `oc-local-image-prep` (`realesrgan` -> `rembg`, output `projects/YYYY-MM-DD-slug/assets/clean/*.png`), then GIMP (`oc-gimp`) for retouching and compositing |
| Photos ready for layout | GIMP (`oc-gimp`) for masks, grading, and raster compositing; or direct placement in the target canvas |
| Vectors | Inkscape (`oc-inkscape`) for editable SVG masters, recoloring, typography, and PNG/PDF export |
| B-roll videos | MakeMyClip (`clip timeline`) first for multi-cut assembly, 9:16 reframe, and word captions; HyperFrames for motion scenes; FFmpeg via `oc-ffmpeg-production` for custom filters, audio mix, subtitles, and final encoding |

Keep the original downloaded stock file untouched (under `assets/stock/` or
`projects/YYYY-MM-DD-slug/assets/stock/`); work on copies in the same project's `assets/work/` or
`assets/clean/` so attribution always points back to the real downloaded source.

## Stage 5 — Terms, attribution, and housekeeping

- **24h cache:** respect the 24-hour disk cache; use `pixabay_paginate` and `pixabay_get_detail`
  instead of re-querying. Do not brute-force around rate limits or cache windows.
- **Terms & attribution:** preserve `attribution` and `attribution_notice` from `pixabay_get_detail`
  and download results in the target assets root's `stock/ATTRIBUTION.md` (for example
  `projects/YYYY-MM-DD-slug/assets/stock/ATTRIBUTION.md`), and show Pixabay attribution whenever
  results or assets are presented. Follow the Pixabay API terms
  (`https://pixabay.com/service/about/api/`): no permanent hotlinking, no mass harvesting/scraping,
  no redistribution as raw stock, and check identifiable people, logos, or trademarks before
  commercial use.
- **Housekeeping:** call `pixabay_library_list` to review locally stored assets before starting
  new sourcing; use `pixabay_library_remove` for rejected or unused downloads from the persistent
  library (24h search cache and workspace copies are managed separately). Never delete an entry
  still referenced by a deliverable.
- **Honesty:** if no licensed asset was downloaded, report that no stock asset is available rather
  than implying one was sourced.

## Non-negotiable rules

1. `pixabay_status` first; never fake assets when a search fails or is rate-limited.
2. Constrain searches (`orientation`, `image_type`, `category`, `colors`, `editors_choice`, `order`,
   `min_width`/`min_height`, `safesearch`, `lang`, `full_tags`); paginate and inspect details from
   cache before downloading.
3. Download with `save_to_workspace: true` (optionally `workspace_path` as a destination file path
   inside `projects/YYYY-MM-DD-slug/assets/`); never hotlink remote URLs.
4. Preserve attribution in the target `stock/ATTRIBUTION.md` (for example
   `projects/YYYY-MM-DD-slug/assets/stock/ATTRIBUTION.md`) and campaign notes.
5. Hand off by media type and verify every asset visually before delivery.
