// Editorial catalog starter: an adaptable starting point, not a formula.
// Take colors, fonts and page size from brief.md, then recompose around the real content.
// Offline only: no package imports. Compile with `typst compile editorial-catalog.typ`.

// Neutral wireframe values, not a style.
#let ink = rgb("#111111")
#let paper-tone = rgb("#ffffff")
#let accent = rgb("#666666")
#let muted = rgb("#666666")
#let rule-tone = rgb("#e5e5e5")

// Placeholder fonts: replace from brief.md. DejaVu Sans Mono is embedded in the Typst CLI.
#let display-font = ("DejaVu Sans Mono",)
#let text-font = ("DejaVu Sans Mono",)
#let paper-size = "a5" // or "a4"
#let brand = "Brand name"
#let issue = "Series / Issue"

#set document(title: brand + " — " + issue)
#set text(font: text-font, size: 9.5pt, fill: ink, lang: "en")
#set par(leading: 0.68em, spacing: 1.1em, justify: false)
#set page(
  paper: paper-size,
  fill: paper-tone,
  margin: (top: 18mm, bottom: 18mm, inside: 18mm, outside: 13mm),
  header: context if counter(page).get().first() > 1 {
    set text(size: 7.5pt, fill: muted, tracking: 0.12em)
    upper(brand)
    h(1fr)
    upper(issue)
  },
  footer: context if counter(page).get().first() > 1 {
    set text(size: 7.5pt, fill: muted)
    line(length: 100%, stroke: 0.4pt + rule-tone)
    v(-2mm)
    h(1fr)
    counter(page).display()
  },
)

#show heading.where(level: 1): it => block(below: 7mm, text(font: display-font, size: 25pt, weight: "regular", it.body))
#show heading.where(level: 2): it => block(above: 7mm, below: 3mm, text(size: 11pt, weight: "bold", it.body))

#let kicker(body) = block(below: 3mm, text(size: 7.5pt, fill: accent, weight: "bold", tracking: 0.18em, upper(body)))

#let pullquote(body, source: none) = block(inset: (left: 5mm, y: 2mm), stroke: (left: 1.2pt + accent), {
  text(font: display-font, size: 15pt, style: "italic", body)
  if source != none {
    v(1mm)
    text(size: 7.5pt, fill: muted, source)
  }
})

#let spec_table(..rows) = table(
  columns: (1fr, 2fr),
  inset: (x: 0mm, y: 2.2mm),
  stroke: (_, y) => (bottom: 0.4pt + rule-tone, top: if y == 0 { 0.8pt + ink }),
  ..rows.pos().map(((label, value)) => (text(fill: muted, label), value)).flatten(),
)

// Replace with a real photo: image("../assets/hero.jpg", width: 100%, height: 100%, fit: "cover")
#let picture(height, label) = block(width: 100%, height: height, fill: rule-tone, inset: 4mm,
  align(bottom + left, text(size: 7.5pt, fill: muted, label)))

// --- Cover ---
// The picture takes whatever height the type leaves: only grid tracks share the remaining space here.
#grid(
  columns: 100%,
  rows: (auto, auto, 1fr, auto),
  row-gutter: 5mm,
  kicker(issue),
  text(font: display-font, size: 40pt)[A headline that earns the page turn],
  picture(100%, "Cover photograph"),
  text(fill: muted, brand),
)
#pagebreak()

// --- Opening spread: narrow note column beside a wide reading column ---
#grid(
  columns: (1fr, 2.3fr),
  column-gutter: 7mm,
  {
    v(14mm)
    text(size: 8pt, fill: muted)[A short margin note: provenance, season or the one fact worth keeping.]
  },
  {
    kicker[The idea]
    heading(level: 1)[Why this collection exists]
    lorem(75)
    v(3mm)
    pullquote(source: "Name, role — replace with a real, approved quote")[One sentence that carries the point of view.]
    v(3mm)
    lorem(45)
  },
)
#pagebreak()

// --- Product page ---
#picture(82mm, "Product in context")
#v(6mm)
#grid(
  columns: (1.6fr, 1fr),
  column-gutter: 7mm,
  {
    kicker[Featured]
    heading(level: 1)[Product name]
    lorem(40)
  },
  {
    v(8mm)
    text(size: 8pt, fill: muted, lorem(22))
  },
)
#spec_table(
  ("Material", "Verified client data"),
  ("Dimensions", "Verified client data"),
  ("Care", "Verified client data"),
)
#pagebreak()

// --- Closing ---
#v(1fr)
#kicker[Next step]
#heading(level: 1)[One clear action]
#block(width: 75%)[Where to order or visit. Use only approved contact details and claims.]
#v(2fr)
