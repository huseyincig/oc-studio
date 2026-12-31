# Charts, Formulas and Diagrams

Offline numerical charts, science notation and automatic graph layout. Use the `echarts`, `katex` and
`viz` paths reported by `oc_doctor`; versions are pinned in `upstream-manifest.json`. Load libraries,
styles and fonts from those local paths (copy what a composition needs into the project), never from
a CDN.

| Need | Use |
| --- | --- |
| Narrative data, process or comparison infographic | AntV `oc_infographic` ([infographic guide](infographic-design-guide.md)) |
| Quantitative chart with axes, scales and series | Apache ECharts |
| Math, physics or chemistry formula | KaTeX |
| Network topology, system architecture, dependency graph | Viz.js |

## Apache ECharts

For time series, bar, line, scatter, candlestick, radar and heatmap charts.

- Static SVG with Node server-side rendering:
  `echarts.init(null, null, { renderer: "svg", ssr: true, width, height })`, then `setOption(...)`,
  `renderToSVGString()` and `dispose()`. SSR requires an explicit `width` and `height`.
- In a composition, load the local `dist/echarts.min.js` or `dist/echarts.esm.min.mjs`.
- Set `animation: false` for rendered frames; drive any motion from the HyperFrames timeline.
- Use real data only. Label units and the source, start bar axes at zero and state any truncated or
  dual axis.
- Choose encodings for the question: aligned bars for magnitude, lines for ordered time, scatter
  for a relationship, or a distribution plot where the individual spread matters. Do not replace
  data with decorative pictograms or invent intermediate observations. Use distinct categorical
  colors for groups; ordered lightness for magnitude; a diverging scale only around a meaningful
  center. Label or distinguish series by more than color when needed. Match units, denominator
  and axis scale in comparisons; mark unavailable values rather than plotting them as zero.

## KaTeX

- Pre-render with `katex.renderToString(source, { displayMode: true, throwOnError: true })`.
- Copy `dist/katex.min.css` together with `dist/fonts/`, keeping their relative paths.
- Chemistry `\ce{...}` needs the local mhchem extension under `dist/contrib/`.
- In HyperFrames, render synchronously (or ahead of time into the HTML) before the first captured
  frame, and check the glyphs in a snapshot.
- Verify every symbol, subscript and unit against the source.

## Viz.js

Graphviz compiled to WebAssembly (`@viz-js/viz`); no system Graphviz install is needed.

- Load `dist/viz.js` (ES module) or `dist/viz.cjs` (CommonJS).
- `instance()` resolves to a renderer; export with
  `viz.renderString(dot, { format: "svg", engine: "dot" })`. Pick the engine that fits the topology.
- Nodes and edges must reflect real relationships. Restyle colors and type to the visual system and
  check label legibility at delivery size.

## Tool health and export ownership

- Never run a tool `oc_doctor` reports as `missing`, `error` or `unsupported`, or whose detail says
  it is unmanaged; report it instead. A managed `outdated` copy is usable only if healthy and
  compatible, else update it via `/oc-doctor`.
- One export owner per asset: generate the SVG or markup here, then let a single tool produce the
  final file. ECharts and Viz.js SVG may go to HyperFrames, Inkscape or the layout owner. KaTeX
  output is HTML/MathML, not SVG: render it in HTML, HyperFrames or a browser, and give a non-HTML
  layout owner a raster export at final size, never raw HTML to Inkscape. Check that the owner
  renders the result faithfully before delivery.

For a multi-series quantitative chart or mathematically typeset formula, evaluate the installed
ECharts/KaTeX route before writing custom geometry or superscripts. Custom layout is valid only
when it preserves precise values, axes, units, notation and readability with a concrete reason.
For motion, map each factual/value proof to its caption/narration time and show the matching
curve, label or formula at that beat. Small, presentation-oriented diagrams may use deliberate
vector placement; dense graph or auto-layout constraints favor Viz.js without a node-count rule.
