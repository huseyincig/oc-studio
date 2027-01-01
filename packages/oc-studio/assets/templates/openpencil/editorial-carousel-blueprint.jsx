// Editorial carousel blueprint: an adaptable starting point, not a formula.
// Four 1080x1350 slides with deliberately different rhythms. Replace tokens and copy from brief.md,
// add or cut slides, and swap the tonal placeholders for real photography.
// Pass this file's contents to the OpenPencil `render` tool; see the `open-pencil` skill
// (references/design-authoring.md) for the installed version.

// Neutral wireframe values, not a style. Fonts are the renderer default: replace from brief.md.
const theme = defineVars('Theme', {
  Surface: '#ffffff',
  Ink: '#111111',
  Accent: '#666666',
  Muted: '#666666',
  Shade: '#666666'
}, { mode: 'Light' })
const dark = defineMode(theme, 'Dark', { Surface: '#111111', Ink: '#ffffff', Muted: '#e5e5e5' })

// Gradient stops are literal colors: keep them in step with the Ink token.
const scrim = linearGradient([['#11111100', 0], ['#111111e6', 1]], { transform: [[0, 1, 0], [-1, 0, 1]] })

return (
  <Frame name="carousel" flex="row" gap={80}>
    {/* 01: full-bleed image with a soft gradient; type sits in the picture, not in a box */}
    <Frame name="01-cover" w={1080} h={1350} bg={theme.Shade} overflow="hidden">
      <Rectangle name="photo-placeholder" x={0} y={0} w={1080} h={1350} bg={theme.Shade} />
      <Rectangle name="soft-gradient" x={0} y={560} w={1080} h={790} fills={[scrim]} />
      <Text name="kicker" x={88} y={920} size={26} weight="bold" letterSpacing={5} color={theme.Surface}>
        SERIES / ISSUE
      </Text>
      <Text name="headline" x={88} y={972} w={840} size={104} lineHeight="104%" color={theme.Surface}>
        A headline worth the swipe
      </Text>
    </Frame>

    {/* 02: asymmetric type spread with generous negative space */}
    <Frame name="02-idea" w={1080} h={1350} bg={theme.Surface}>
      <Text name="numeral" x={72} y={40} size={420} color={theme.Accent}>2</Text>
      <Text name="headline" x={88} y={600} w={760} size={80} lineHeight="110%" color={theme.Ink}>
        One idea, said plainly
      </Text>
      <Text name="body" x={400} y={900} w={592} size={34} lineHeight="148%" color={theme.Muted}>
        Two or three short lines that give the reason to believe. Use verified facts only.
      </Text>
    </Frame>

    {/* 03: framed proof or quote with an inset image */}
    <Frame name="03-proof" w={1080} h={1350} bg={theme.Surface}>
      <Rectangle name="frame" x={48} y={48} w={984} h={1254} bg={theme.Surface} stroke={theme.Ink} strokeWidth={2} />
      <Rectangle name="photo-placeholder" x={268} y={128} w={544} h={544} bg={theme.Shade} rounded={272} />
      <Text name="quote" x={128} y={780} w={824} size={60} lineHeight="126%" textAlign="center" color={theme.Ink}>
        “A real, approved customer or maker quote.”
      </Text>
      <Text name="source" x={128} y={1150} w={824} size={26} textAlign="center" color={theme.Muted}>
        Name, role
      </Text>
    </Frame>

    {/* 04: quiet CTA close, shown in the Dark mode of the same tokens */}
    <Frame name="04-cta" mode={dark} w={1080} h={1350} bg={theme.Surface}>
      <Text name="headline" x={88} y={430} w={880} size={96} lineHeight="108%" color={theme.Ink}>
        The one thing to do next
      </Text>
      <Rectangle name="rule" x={88} y={760} w={160} h={6} bg={theme.Accent} />
      <Text name="action" x={88} y={820} w={880} size={36} color={theme.Ink}>Approved link or place</Text>
      <Text name="brand" x={88} y={1200} size={28} letterSpacing={4} color={theme.Muted}>BRAND NAME</Text>
    </Frame>
  </Frame>
)
