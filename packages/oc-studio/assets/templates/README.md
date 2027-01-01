# Bundled starter templates

Adaptable starting points, never rigid formulas. Change the structure, drop what the piece does not
need, or start elsewhere when the brief calls for it. All content is placeholder copy.

| Starter | For |
| --- | --- |
| `typst/editorial-catalog.typ` | Multi-page A5/A4 catalog or brochure (`typst compile`) |
| `openpencil/editorial-carousel-blueprint.jsx` | Four-slide 4:5 carousel in OpenPencil Design JSX |
| `threejs/studio-stage-starter.html` | Optional 3D lookdev stage inside a HyperFrames composition |
| `hyperframes/editorial-reel-starter.html` | 9:16 kinetic-type reel composition |

## Use

1. Copy the starter into `projects/<slug>/sources/`; never edit the bundled original.
2. Take palette, type and tone from `brief.md` (Visual Direction / Style Lock) and replace the token
   values at the top of the file first.
3. Rework layout and rhythm around the real copy and imagery, then verify with the owning tool.

Grays and fonts are neutral placeholders, not a house style; install the chosen family locally before
export. Nothing here loads from the network.

## Precedence

The `[Studio templates]` context line lists what was discovered, with the real path of each location.
It is fixed for a session, so a newly added template appears in the next one.

1. Workspace or client `assets/templates/`
2. `sharedLibraryDir/templates/` (read-only)
3. These bundled starters

A file at the same relative path in an earlier location replaces the later one.
