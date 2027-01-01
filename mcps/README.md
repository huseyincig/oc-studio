# Modular MCPs and Skills

`mcps/` holds optional, independent integrations for local creative tools. The four MCP servers
below are **bundled inside the single `oc-studio` npm package** — they are not published as
separate npm packages (there is no standalone npx install for any of them). OC-Studio does not bundle or
install the external applications themselves; each module connects to a tool that is already
present on the user's machine. For npm users the primary setup needs no `opencode.json` entries at
all: all four servers and all 30 bundled skills (14 agency + 16 MCP) are registered in memory from
the loaded package via `ctx.mcp.transform` + `ctx.skill.transform`, resolving
`node_modules/oc-studio/mcps/oc-<name>/dist/index.js` at runtime (Node.js `>=20` on `PATH` is the
runtime prerequisite — the servers are invoked via `node`). Zero static npm-cache paths are written
to `opencode.jsonc`, so `opencode plugin update` is completely upgrade-proof. User `opencode.json`
MCP entries still win automatically (for example `disabled: true` or a custom `PIXABAY_API_KEY`),
`/oc-doctor` safely removes stale `0.1.0` static cache entries while preserving custom user
keys/env/overrides, and the checkout paths in this guide (`mcps/oc-<name>/dist/index.js`) remain the
contributor/development manual option.

This design keeps the core agency role prompts and methodology skills portable across studios with
different toolchains. Inkscape, GIMP 3, Krita 5, and Pixabay stock sourcing use modular
`mcps/oc-*` servers here. HyperFrames and FFmpeg are deliberately **not** forked into `mcps/`:
HyperFrames runs directly via its CLI and skills (refresh with `npx hyperframes skills update`),
and FFmpeg/ffprobe run directly as system CLIs guided by the bundled
`packages/oc-studio/skills/oc-ffmpeg-production/SKILL.md`.

### Which tool for which job

| Need | Tool / integration |
| --- | --- |
| Vector graphics, logos, print, PDF | Inkscape 1.4.x/1.5+ via `oc-inkscape` |
| Photo retouching, compositing, masks | GIMP 3.x via `oc-gimp` |
| Digital painting, illustration, concept art, 2D frame animation | Krita 5+ via `oc-krita` (`major >= 5`; 6+ for live-verified native-stroke experiments) |
| Stock photos, illustrations, vectors, B-roll video | Pixabay via `oc-pixabay` (24h cache, workspace download, attribution) |
| Programmatic motion graphics, kinetic typography, Reels scenes | HyperFrames CLI + skills |
| Cuts, 9:16 reframe, audio mix, subtitles, encoding, `ffprobe` QA | System FFmpeg/ffprobe + `oc-ffmpeg-production` |

HyperFrames exports frame-accurate HTML/CSS/GSAP motion scenes; FFmpeg handles final assembly,
-14 LUFS audio, UTF-8 subtitle burn-in, platform re-encoding, and `ffprobe` QA when a
platform-ready video is required.

### Missing tools: `/oc-doctor`, `oc_doctor`, `oc_doctor_apply`

For environment setup, missing local applications or MCPs, and updates, `/oc-doctor` checks the
environment and applies all pending environment tool installs/updates directly via
`oc_doctor_apply` (`confirm: true`, covering all 36 environment tools, including `gmic`, `typst`, `openpencil-skills`, and `zxing`, under `targets: ["all"]`), then automatically re-verifies; the only interactive prompt
is when `oc-studio-models` differs from or lacks the recommended role preset (keeping current
models or dismissing the prompt still applies all pending tool installs/updates). Direct
`oc_doctor` checks are read-only on their own and follow the report's directive (apply directly
when the user asked to set up/fix/update, report only on read-only inquiries or internal
re-checks). `oc_doctor_apply` is available in primary sessions (including `build` and
`creative-director`) and blocked only for delegated non-director studio subagents.

Windows caveats: installers may trigger a UAC elevation prompt, a newly installed CLI may need a
PATH refresh or new session, and Krita's PyKrita bridge auto-launches Krita silently in the
background once installed and enabled (restart Krita only if it was already open during bridge
install/update; `OC_KRITA_AUTO_LAUNCH=0` disables auto-launch). Follow any notice from the doctor
and re-run the check before tool-dependent work.

## Module contract

Each directory under `mcps/` (except `_template`) is one self-contained module:

```text
mcps/<module>/
|-- package.json          # workspace package metadata and optional scripts
|-- README.md             # what the module provides and how to configure it
|-- src/                  # MCP server implementation, when the tool needs a server
`-- skills/               # optional tool-specific SKILL.md files
```

Rules for every module:

- Own its dependencies and configuration; do not modify `packages/oc-studio` to add a tool.
- Expose tool capabilities through MCP so roles can discover them at session time.
- Keep any tool-specific `SKILL.md` scoped to that tool; the bundled `packages/oc-studio/skills/`
  stay role-agnostic and tool-independent.
- Document prerequisites, permissions, and supported operations in the module README.
- Size source files by cohesion, not a hard line cap (`<=300` lines ideal, `301-500` watch,
  `501-1000` split candidate if responsibilities diverge, `1001+` priority split; never split a
  cohesive module mechanically). Skills follow Agent Skills Progressive Disclosure. Keep all
  documentation in English.

The root `package.json` includes `mcps/*` in `workspaces` and excludes `mcps/_template`.

## Available modules

| Module | What it provides |
| --- | --- |
| [`oc-inkscape/`](./oc-inkscape/README.md) | Zero-dependency Inkscape 1.4.x/1.5+ MCP server (17 tools) plus 5 role-agnostic vector design skills: core loop, social/ad formats, logo and brand marks, multilingual typography, and visual polish. `trace_bitmap` uses Inkscape 1.4 `object-trace`; `doc_trace_silhouette` adds a non-exported silhouette guide, and SVG exports write SHA-256 audit receipts that `oc_qa_check` reads. |
| [`oc-gimp/`](./oc-gimp/README.md) | Zero-dependency GIMP 3.x headless Python-Fu MCP server (14 tools) plus 5 role-agnostic raster/photo skills: core loop, masks & compositing, color grading & retouch, typography & social, and export critique. `doc_filter_ops.filter` publishes the exact 26-filter `enum` (verified against Python `_FILTER_ALLOWLIST` in `mcps/oc-gimp/src/tools-edit.ts`) for Code Mode schema discovery via `search("oc-gimp")`. `curves` points are normalized to `[0, 1]` for GIMP 3 `curves_spline`. |
| [`oc-krita/`](./oc-krita/README.md) | Zero-dependency Krita 5+ hybrid MCP server (14 tools) + authenticated loopback PyKrita bridge plugin + offline `.kra` inspector plus 5 role-agnostic illustration/animation skills: core loop, illustration & painting, concept art, vector text, and 2D animation & color management. After `doc_history` `undo`/`restore`, `reload_document` syncs the live document. |
| [`oc-pixabay/`](./oc-pixabay/README.md) | 8-tool stock sourcing MCP server (photos, illustrations, vectors, B-roll video) + role-agnostic `oc-pixabay-stock` skill: token-lean slim hits, 24h disk cache, free cached pagination/detail, direct asset lookup by `hit_id` + `kind` (no `result_id` needed), and `workspace_path` downloads into `assets/stock/` or `projects/YYYY-MM-DD-slug/assets/stock/` with project-scoped `ATTRIBUTION.md` compliance. |

See each module's README for its in-memory registration, the contributor/development manual
`mcp.servers` + `skills` override option, multilingual font verification, and Windows 11 notes.

## Creating a new module from `_template`

1. Copy `mcps/_template/` to `mcps/<module-name>/` (lowercase letters, digits, and hyphens).
2. Update `package.json` (`name`, `description`, scripts) and `README.md` for the target tool.
3. Implement the MCP server under `src/` or adapt the example server listed by `opencode.json`.
4. Replace or extend `skills/example-tool/SKILL.md` with guidance that matches the real tool API.
5. Register the module in Windows `opencode.json`, reload OpenCode Desktop, and verify the tools
   appear in a session.
6. Add tests or a smoke check demonstrating the module's tool list and error handling.

See `mcps/_template/README.md` for the template's checklist.

## `opencode.json` registration examples

**Primary setup (npm users):** install the single `oc-studio` package (`opencode plugin add
oc-studio` or `"oc-studio"` / `"oc-studio@0.2.10"` in `plugins`) and run `/oc-doctor`. No
`opencode.json` wiring is needed or written: the bundled servers (from
`node_modules/oc-studio/mcps/oc-<name>/dist/index.js`) and their `skills/` directories register in
memory via `ctx.mcp.transform` + `ctx.skill.transform`, so `opencode plugin update` is
upgrade-proof. `/oc-doctor` only detects and safely removes stale `0.1.0` static cache entries,
preserving custom user keys/env/overrides (for example `disabled: true` or a custom
`PIXABAY_API_KEY`); user `.opencode/skills/*` skills shadow bundled ones. **Contributor/development
manual option:** the checkout snippets below point at `mcps/oc-<name>/dist/index.js` inside a git
clone. Node.js `>=20` on `PATH` runs all four servers in both cases. The same doctor also writes the
upstream `makemyclip-editor` entry under `mcp.servers` with the OpenCode V2 `environment` key
(not legacy `env`), creating `mcp.servers` when absent.

On Windows (OpenCode V2), user configuration lives at `~/.config/opencode/opencode.json` (or
`opencode.jsonc`, honoring `XDG_CONFIG_HOME` when set), with project-level overrides in
`.opencode/opencode.json` inside the workspace. Register MCP servers under `mcp.servers` (OpenCode
V2 does not place server names directly under `mcp`, and servers are enabled by default unless
`"disabled": true` is set); OpenCode prefixes tool names with `<server>_<tool>`.

The snippets below are illustrative contributor/development templates (they also show the shape a
user override entry takes). Replace each command, script path, and argument with
the actual installed executable or package for your machine, and confirm the exact MCP server
package name from its documentation before use. For npm installs the bundled entrypoints the plugin
resolves in memory are
`node_modules/oc-studio/mcps/oc-inkscape/dist/index.js`, `node_modules/oc-studio/mcps/oc-gimp/dist/index.js`,
`node_modules/oc-studio/mcps/oc-krita/dist/index.js`, and `node_modules/oc-studio/mcps/oc-pixabay/dist/index.js`
(with matching `.../skills` directories).

```json
{
  "mcp": {
    "servers": {
      "oc-inkscape": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-inkscape/dist/index.js"]
      },
      "oc-gimp": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-gimp/dist/index.js"]
      },
      "oc-krita": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-krita/dist/index.js"]
      },
      "oc-pixabay": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-pixabay/dist/index.js"],
        "protocol": "legacy"
      }
    }
  },
  "skills": [
    "C:/path/to/oc-studio/mcps/oc-inkscape/skills",
    "C:/path/to/oc-studio/mcps/oc-gimp/skills",
    "C:/path/to/oc-studio/mcps/oc-krita/skills",
    "C:/path/to/oc-studio/mcps/oc-pixabay/skills"
  ]
}
```

Register only the `oc-*` modules you actually use. `oc-pixabay` takes its key from
`PIXABAY_API_KEY` or `~/.config/opencode/oc-pixabay.json` (see its README). HyperFrames and FFmpeg
are invoked as CLIs rather than as forked MCP servers in this repository.

OpenCode V2 defaults `"protocol"` to `"auto"` (probes `2026-07-28` and falls back to standard MCP
`initialize`). You can optionally add `"protocol": "legacy"` for classic MCP servers to skip the
initial discovery probe, or register servers with `opencode mcp add --global <name> -- <command...>`.

OpenCode V2 Code Mode may expose MCP tools through the `execute` tool with discovery via
`search()` instead of listing every `<server>_<tool>` as a direct tool. Set `"codemode": false` on a
server entry when you want its tools available directly, or call them from Code Mode with
`execute`/`search()`.

If a module ships its own prebuilt local server in `mcps/<module>/dist/`, point that module's
command at its entry instead of `src/index.ts`.

### Permissions and safe operation

- Grant tool permissions explicitly in `opencode.json` or via session prompts; do not disable
  approvals globally for tools that write files or launch external applications.
- Local MCP servers inherit the user's desktop privileges, so only register modules from sources
  you trust and pin versions where possible.
- If a module is absent or fails to start, the core agency workflow still works: roles fall back to
  producing briefs, copy, direction, and previews without that tool.
- Use the built-in side Browser (`tools.browser.*`), `open_file`, `Session media`, and
  `oc_studio_preview` for review regardless of which local tools are registered.

## Related documentation

- [Repository overview](../README.md)
- [Core plugin guide](../packages/oc-studio/README.md)
- [Template module](./_template/README.md)
- [CHANGELOG](../CHANGELOG.md)
