# @kalfa/design

Our design tokens: the two built-in themes and one stylesheet of tokens, with Manti UI's tokens set
from them, the contrast checks on them, and the CSS rules the root's `stylelint.config.ts` runs. Manti belongs in
this package alone ([3431](../../.kalfa/decisions/3431-manti-lives-only-inside-kalfa-design.md)). What it holds comes from
the settled themes and color principles.

The [previous design package](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/fabrika-design)
moved here in [4126](https://github.com/kamp-us/tea-fabrika/issues/4126).

The turn's text is `--turn-text`; its fill is `--turn-fill` in CSS and `turn-fill` in the themes.

```ts
// the colors, for code that paints outside CSS, such as a terminal
import { fabrika, fabrikaLight } from "@kalfa/design";

fabrika.terminal.background; // "#111113", slate 1
```

```css
/* a window's stylesheet, in this order */
@import "@manti-ui/styles/index.css"; /* Manti's parts, in its own cascade layers */
@import "@kalfa/design/tokens.css"; /* our tokens, and Manti's set from them */
/* then the window's own rules, which name the tokens */
```

| File                                          | What it is                                                                                                                                                                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokens/color/<token>.toml`                   | One file per color token: its type, tier and owner, what it is for, both looks' Radix steps (or a bend with its reason), what it sits on and its contrast floor.                                                                                   |
| `tokens/manti.toml`, `tokens/parts.toml`      | Manti's `--manti-*` tokens, each set from one of ours; and each owner, with the stylesheets a part's tokens may appear in.                                                                                                                         |
| `src/build/tokens.ts`                         | The token build, `pnpm tokens`: reads and checks the TOML (`schema.ts`, `contrast.ts`), then writes the generated files below. `--check` fails on drift, and `tokens.test.ts` holds the same check. The one place that imports `@radix-ui/colors`. |
| `src/themes.ts`                               | `fabrika` and `fabrika-light`: Radix 3.0.0, slate and indigo, the sixteen colors (from `theme-colors.ts`, generated) and the terminal's. The four bends are listed in its header.                                                                  |
| `src/tokens.css`                              | The tokens: two generated regions, the colors and Manti's `--manti-*` tokens, and by hand the px type scale, spacing, radii, rows, motion and the keycap.                                                                                          |
| `src/theme-colors.ts`, `src/token-names.json` | Generated: the themes' colors, and every token name with its owner and every Radix step's name, for the CSS lint rules.                                                                                                                            |
| `src/index.ts`                                | The top level: the themes and nothing else. It imports nothing, so it loads in a browser tab, in Electron's main and in Node.                                                                                                                      |
| `src/stylelint/`                              | The six CSS rules, with a bad and a good fixture each. `rules.test.ts` runs them through the root config.                                                                                                                                          |
| `src/themes.test.ts`                          | The package's laws: every token has its written value, each color is a Radix step or a named bend, text reads 4.5:1 and lines 3:1 where they sit, the package stands alone.                                                                        |

## How to change a token

1. Edit its file in `tokens/color/`, or add one named for the token. `schema.ts` says every key.
2. From this folder, run `pnpm tokens`. It fails, naming the file and the field, on a bad key, an unknown step or a
   floor missed in either look: `turn-fg.toml: floor: dark on turn-fill-hover reads 4.28, under 4.5`, until its `except` names that ratio and its ticket.
   An `aim` missed is only printed.
3. Commit the TOML with what it wrote: `src/tokens.css`'s regions, `src/theme-colors.ts` and
   `src/token-names.json`. Never edit those by hand; `tokens.test.ts` (run by `pnpm test` here) fails when they differ.
4. Write the new value in `themes.test.ts`'s table by hand. It fails on any token that is changed, added or gone.

The token files are exam: the owner reads every change to one.
