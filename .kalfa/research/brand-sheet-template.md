---
summary: What Vercel (Geist), IBM (Design Language and Plex), HashiCorp (Helios and brand page) and Linear put on the pages that show their marks, type, palette and voice, and how each ties several products into one family. Ends with an eight-section template for one brand sheet of kalfa, fabrikalfa and Fabrika, built so two or three directions compare side by side. Primary sources only; every gap is marked.
---

# What goes on a brand sheet for a family of developer tools?

Question ([issue 3486](https://github.com/kamp-us/tea-fabrika/issues/3486), on the map
[issue 3484](https://github.com/kamp-us/tea-fabrika/issues/3484)): what goes on one brand sheet for kalfa, fabrikalfa
and Fabrika, and how do makers present several tools as one family?

Read on 2026-12-06. Primary sources only: each maker's own brand page, design system docs or source repo. A line
marked "my reading" is mine, not a source's claim. "Not verified" says what I tried and could not read. Some pages were
read through a fetch tool that summarizes the page, so those quotes are as the tool returned them; where I could
read the raw page or the maker's repo, the source says so.

This file does not repeat what the repo settles. The
[family design language research](./fabrika-family-design-language.md) says why a family is rules, not a logo. The
guidelines on [color](../guidelines/foundations/color.md), [typography](../guidelines/foundations/typography.md) and
[themes and design language](../guidelines/foundations/themes-and-design-language.md) already fix steps, six text
styles, the contrast floors and the sans and mono roles. The sheet shows those rules at work; it does not reopen them.

## The short answer

1. **Every maker splits the page by asset, not by direction.** Marks, type, color and voice each get their own page or
   block. Nobody shows rival directions together. So the side-by-side sheet is ours to design (my reading).
2. **Marks come in a few named forms, each with a "use this when".** Linear: logomark for tight layouts, wordmark
   when space allows, icon for chips. Vercel: logo or logotype "when space allows", black on light, white on dark.
3. **A family of products shares one scale and gives each product one hue.** HashiCorp's Helios gives each product a
   brand color, a foreground, a surface and a border. IBM gives 10 color families of 10 swatches each.
4. **Type is shown by role, then by sample.** Geist: sans for interfaces and body, mono for code and tables. Plex has
   a type tester and says mono is for code snippets. Only Plex and Geist show real specimens; both use pangram-like
   text, not product text.
5. **Voice is the thinnest part everywhere.** HashiCorp is the one maker here with a published voice, as a short
   do and don't list. The rest have none I could read.
6. **Contrast is stated as a rule, rarely as a number per swatch.** Geist gives step jobs, no ratios. Helios states
   WCAG 2.2 AA and gives ratios for some pairs. A sheet with a ratio printed next to every pair beats all of them.

## What each maker shows

### Vercel and Geist

Two places: the [brand page](https://vercel.com/brand) and the Geist docs ([introduction](https://vercel.com/geist/introduction),
[colors](https://vercel.com/geist/colors), [typography](https://vercel.com/geist/typography),
[font](https://vercel.com/font)).

- **Marks, many products on one page.** The brand page holds "Official logos and symbols for Vercel, Next.js, Turbo,
  Turborepo, Turbopack, v0, eve, and AI SDK", each in black, white or color, each with an SVG and a PNG and the PNG
  size. It says "Use the full logo or logotype when space allows" and "Preserve the artwork, proportions, and colors."
  Clear space: "The safety area surrounding the Vercel primary logo is defined by the height of the Vercel symbol."
  Misuse is a listed section. The page has no palette.
- **Palette, as jobs.** Ten scales of ten steps, `100` to `1000`; the scales are "backgrounds, gray, gray-alpha, blue,
  red, amber, green, teal, purple, pink." Each step has a job: 100 default background, 400 default border, 900
  secondary text, 1000 primary text. Steps 900 and 1000 are "designed for accessible text and icons". **No numeric
  ratios on the page.**
- **Type, as roles.** "Geist Sans is designed for interfaces and body copy." "Geist Mono prioritizes readability in
  code and tabular content." Both have 9 weights. The typography page lists styles (Headings, Buttons, Label, Copy)
  as Tailwind classes and names no font itself; its one sample is `Copy 16 with Strong`.
- **Voice.** None found.
- **For agents.** The docs say any page can be read as Markdown: "Append `.md` to any docs URL or send an
  `Accept: text/markdown` header."

What it teaches: a family of marks is one page of equal tiles with one rule set. What does not carry over: it shows
no pairing sample for sans and mono together.

### IBM: Design Language and Plex

The [IBM Design Language](https://www.ibm.com/design/language/) site (read as raw page text) has these sections, in its
own order: Design Philosophy (point of view, principles, gallery), Typography (typeface, type basics, type scale),
Color, 2x Grid, IBM logos (8-Bar, Rebus), Iconography, Illustration, Photography, Data visualization, Layout,
Animation. Plex has its own site ([ibm.com/plex](https://www.ibm.com/plex/)) and
[repo](https://github.com/IBM/plex).

- **Marks.** Two logos, each with its own page ([8-Bar](https://www.ibm.com/design/language/ibm-logos/8-bar)). The
  8-Bar page has sections "The 8-bar, Legal requirements, Color, Usage, Lineage, Third-party logo usage". Lineage is
  a section: "the basic design of the IBM logo has remained unchanged since 1972."
- **Type.** The [typeface page](https://www.ibm.com/design/language/typography/typeface): "With four subfamilies,
  eight weights and two styles (roman and italic)", a **type tester** ("The typeface really comes to life once it's set
  in words or paragraphs") and a "Mono versus sans" block: mono "should also be used to demonstrate code snippets in
  our communications and specifications." The Plex site shows a font selector, a weight selector and a sample
  paragraph.
- **Palette.** [Color](https://www.ibm.com/design/language/color/): "Each of the 10-color families have been divided
  into 10 swatches ranging from light to dark. RGB and HEX values are provided for digital applications along with
  Pantone and CMYK values for print." Sections: Blue at the core, Specifications, Color families, Gradients, Color in
  UI, Accessibility, Color in action. It links a contrast checker. It also says "Each experience should be dominated
  by the grays and the core colors of black, white, and the blue family", a rule on how much color a page may use.
- **Voice.** The design language has no voice page I could read. Carbon's content page says its guidance "is based on
  IBM's standards for language, tone, and writing conventions" and points to the IBM Design Language for principles
  ([Carbon](https://carbondesignsystem.com/guidelines/content/overview/)).
- **Family idea.** One typeface for the whole company, "just as important as our name or our logo", and one palette
  that "portrays a singular IBM". The family is one root, not one hue per product.

What it teaches: a lineage line and a "Color in action" gallery show a system in use, not only as swatches. What does
not carry over: IBM's pages are a manual for thousands of teams; ours is a choice among directions.

### HashiCorp: Helios and the brand page

The [brand page](https://www.hashicorp.com/brand) lists four sections: Brand Logos, Product logos, Color, Typography.
It says the guidelines "serve as the source of truth for driving consistent brand assets." The text of the Color and
Typography sections did not come through, so those are **not verified**. The design system
[Helios](https://helios.hashicorp.design/) has six top-level sections: About, Foundations, Content, Components,
Patterns, Tooling.

- **Palette, one hue per product.** [Colors](https://helios.hashicorp.design/foundations/colors) lists "Brand colors",
  one token group per product (Terraform, Vault, Consul, Boundary, HCP). Each group has a brand color, a foreground, a
  surface and a border, and some have gradient stops and dark-mode values. Terraform: brand `#7b42bc`, foreground
  `#773cb4`, surface `#f4ecff`, brand in dark `#a067da`. The page states "HDS colors are conformant with WCAG 2.2
  Level AA requirements" with 4.5:1 for normal text and 3:1 for large, gives ratios for semantic pairs ("4.86:1"),
  and says other pairs "require manual validation." **The product colors have no ratios listed.**
- **Type.** [Typography](https://helios.hashicorp.design/foundations/typography): system fonts in code, three
  helpers (`sans-display`, `sans-text`, `mono-code`), display styles Display 100 to 500, each shown with "The quick
  brown fox jumps over the lazy dog" and a table of style and weight pairings.
- **Voice, as a short list.** The Helios source
  ([voice and tone](https://github.com/hashicorp/design-system/blob/main/website/docs/content/voice-tone/index.md),
  read from the repo) splits two things: "The HashiCorp voice reflects our personality and is what we say to our
  users. Our voice stays consistent across all of our content." "Our tone is how we speak and say things... can change
  depending on the type of content." Do: "Be clear, concise, and uncomplicated", "Build trust", "Tell the truth".
  Don't: "Fluffy, jargon-heavy, salesy, corporate", "Know-it-all, arrogant", "Vague". It has **no sample lines**.

What it teaches: one voice, tone that moves with the content; and a family can give each product its own hue inside
one token shape. What does not carry over: no example copy, so a reader cannot test the voice.

### Linear

The [brand page](https://linear.app/brand) covers logo, wordmark, icon and usage rules. It has no colors, fonts or
voice.

- **Marks, three forms with a when.** "For tight layouts or logo-only grids, the Linear logomark is a concise way to
  refer to Linear." "The Linear wordmark should be used in all references to Linear as space allows." The icon is for
  "social media, or where a chip design is required", "with an appropriate corner radius."
- **Rules.** "Provide plenty of space around Linear assets." "Do not alter these files in any way." **Name rule:**
  "'Linear' is a single word, always spelled with a capital 'L'." A one-line case rule on the brand page.
- **Direction, as principles.** The [design refresh post](https://linear.app/now/behind-the-latest-design-refresh)
  gives two principles, "Don't compete for attention you haven't earned" and "Structure should be felt not seen", and
  the aim of a "warmer gray that still feels crisp, but less saturated", with a warning that too warm looks "muddy".
  The post names no fonts and no color model.
- **Single product.** Linear shows no family.

What it teaches: the name's case rule belongs on the brand page, and the direction is told in one idea plus one
tuning note. What does not carry over: a single product.

## What a sheet for us needs that none of them show

- **Several directions on equal terms.** No maker shows two directions. To compare, every sheet must use the same
  samples, sizes and order, so only the direction differs (my reading).
- **Contrast printed next to every pair.** Geist gives none, Helios gives some, IBM links a checker. Ours prints the
  ratio on the swatch. The floors are already set: 4.5:1 text and 3:1 for a needed state, in both looks, and
  the nudge's APCA numbers, all on [themes](../guidelines/foundations/themes-and-design-language.md).
- **Real words, not a pangram.** Plex, Geist and Helios set type in "quick brown fox" style text. A direction's
  feel shows in real lines from its own tool.
- **Voice with sample lines.** HashiCorp states a voice with no samples; the rest state none. A voice that cannot be
  heard in a line cannot be compared.
- **A text twin.** Geist serves every docs page as Markdown. Half our readers are agents, so each sheet needs the
  same facts as a table an agent can read (my reading, from the family language research).

## The sheet template

One sheet is one page for one direction. Two or three sheets open side by side, so all sheets use the same sections,
the same order and the same sample content. Sections in order:

1. **Header strip.** The direction's name, its idea in one sentence, and "what is different from the other sheets" in
   one line. Must show: nothing else yet. A reader who stops here knows what is being chosen.
2. **Marks.** One row per tool: kalfa, fabrikalfa, Fabrika. Must show, for each: the mark alone, the wordmark, and
   the pair together; on the dark and the light look; large, and at 16 px and 32 px; one color only. One line each says
   when to use the mark and when to use the wordmark (Linear's rule shape). A final row sets all three side by side
   to show the shared root, or its absence. The sheet answers the map's open question on one mark or three, by
   showing it.
3. **Names.** How each name is written in running text and in a title bar: case, weight, whether the root shows. Must
   show: each name in a sentence and in a pane title, and a one-line rule in the form of Linear's ("'Linear' is a
   single word, always spelled with a capital 'L'"). Show a wrong spelling beside it.
4. **Type.** Must show: the pair's two names and the job of each, as Geist states them (sans for views and body, mono
   for chrome and typed text, as the guidelines already say); then the six text styles (`title`, `heading`, `strong`,
   `body`, `quiet`, `meta`) set in real text from each tool's own screen, at the real size (13 base), in both looks;
   tabular digits in a column of numbers; one `meta` line squeezed to the row width. No pangram. It also names the
   licence and a fallback stack (Plex's repo states OFL; Helios uses system fonts).
5. **Palette.** Must show, in this order: the neutral ramp with each step's job (Geist's table shape); the accent
   ("your turn"); the state colors; the six pipe colors; the agent swatch. Every text or edge pair that matters has
   its **measured ratio printed on it**, in both looks, with pass or under in words, not by color alone. A swatch
   under its bar says so out loud. Then a small "color in action" block, one title bar per tool, to show the palette
   in use (IBM's idea), and a count of how much color there is: "gray first" as IBM says. If the direction gives each
   tool its own hue (Helios's shape), show brand, foreground, surface and border for each tool; if not, say "one hue
   for all".
6. **Voice.** Must show: the family voice in three or four words, with a "not this" list (HashiCorp's shape), then,
   for each tool, the same four lines in that tool's own words from its glossary: a status line, an error, an empty
   state and a question waiting on you. Same four situations on every sheet, so voices compare line by line. Show
   where a tool's words differ on purpose.
7. **The family together.** Must show: the three marks, three title bars and one shared strip of type and color, on
   one band no taller than the mark rows. It is not a screen grid; full layouts wait for the end, as the map says.
   It answers one question: do these three look like one family at a glance?
8. **What this sheet cannot tell us.** Must show: what was judged by eye on one screen, what has no real device
   check, no color blindness simulation and no screen reader, and any ratio under its bar. Plus the **text twin**:
   a table of every token, font and string on the sheet, so an agent reads the same sheet.

The template has eight blocks: seven for the design and the last for honesty, kept as its own block so it is never
cut. Order matters. Marks and names come first because they are the cheapest to compare and the likeliest to rule a
direction out. Voice comes after palette because it is the part a direction can change most without redrawing.

## What this cannot tell us

- **IBM's logo rules and design principles.** The 8-Bar page was read only to its section list and intro. The
  Philosophy pages were not read. IBM's logo clear space, misuse and the Rebus mark are **not verified**.
- **HashiCorp's own brand page color and type sections, and its product logo page,** did not load. The product logo
  rules are **not verified**. The Helios voice page was read from the source repo, not the rendered site.
- **Vercel and Linear voice.** No voice page found for either, so "none found" is not proof there is none.
- **Linear's type and color on the brand page.** Not published there; the design refresh post names none.
- **Vercel's Geist typography page** names no font, so which font its styles use is not from the page.
- **Whether side-by-side sheets help an owner choose.** No maker shows it. The template is my reading from their
  parts, untested until the first two sheets are drawn.
- **Bytes.** Pages were read by a summarizing fetch tool or as stripped page text on 2026-12-06; a quote there may
  differ from a later page.
