# Manti lives only inside @kalfa/design

Fabrika's apps import Manti UI directly today, and our own token system already sits between our names and Manti's
`--manti-*` tokens. We decided that Manti is isolated inside one kalfa package, `@kalfa/design`: it is the only code
that imports `@manti-ui/*`, and it speaks our design words (the chassis's parts, token, theme, contrast floor). Fabrika
and fabrikalfa import `@kalfa/design`, never Manti. We chose this because kalfa is the open layer the apps build on, so
one design vocabulary and one place to upgrade Manti belong there, the same way only `@kalfa/github` speaks GitHub's
words. The design talk is https://github.com/kamp-us/tea-fabrika/issues/3313.

## Considered Options

- Apps import Manti directly, as today: rejected, because each app then speaks Manti's words and an upgrade touches
  every app.
- A design system with no Manti under it: rejected, because Manti is a kampus library we own (0046).

## Consequences

- This narrows 0046's rejected "wrapper of our own over Manti". `@kalfa/design` isolates Manti and names its parts in
  our words; it never works around a gap. A gap still gets a `pnpm patch` and an upstream fix, as 0046 says.
- `@kalfa/design` also holds the token tooling, in Effect: one TOML file per token, the build that writes the
  `--manti-*` CSS and the themes' colors, the contrast and theme checks, and a `kalfa design` subcommand.
- Window and Keys stay headless, with no look and no Manti. An app with a design system of its own uses Window and
  Keys and skips `@kalfa/design`.
- A boundaries rule fails an `@manti-ui` import outside `@kalfa/design`.
- `frozen/packages/fabrika-design` belongs to today's frozen version (ADR-0119); `next/` keeps its own copy of it until it moves its imports to `@kalfa/design`.
