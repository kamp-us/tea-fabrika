# @kalfa/config

## 0.2.2

### Patch Changes

- 9f11f59: A package starts again when a person's own file, or the project's, names a table that the package shares with another one and holds nothing of its own. Before, it refused with "there is no setting ..." if all of its settings belong to the other file.
- 7362cc9: The JSON Schema writer prints for a 100-column formatter, oxfmt's default, where it printed for 120: an array of plain values that fits in 100 columns stays on one line, and a longer one takes a line per item. Its width comment names where the repo's formatter settings live now, `@kalfa/quality`'s oxfmt settings.
- 22bb625: Comments and docs cite decisions by their new numbers: each decision is now named by the pull request that added it. No behavior changes.
- 5681e0e: The live client remembers GET answers that carry an ETag and sends the tag back as `If-None-Match`. When GitHub answers
  `304 Not Modified`, the call reads the remembered answer again, and its span says so. The new setting
  `github.remembered-answers` (500) bounds how many it keeps, and `Reply.remembered` marks such a reply. `@kalfa/config`'s
  how-to names the new setting.

  Under `Login.Injected`, a call that brings no token of its own is not remembered.

- Updated dependencies [7362cc9]
  - @kalfa/diagnostics@0.1.2

## 0.2.1

### Patch Changes

- 54be585: A setting written as `[[name]]` blocks now has the line of its first block in its origin and in a refusal's place, so `config list` and a refused joined list name the line, not line 0 or none. A record written only by deeper `[a.b]` headers now gets a line too, where `config list` printed line 0 before.

## 0.2.0

### Minor Changes

- 1e14792: `SettingGroup.layer` takes `here`, the folder the program ran in, and reads the repo configuration at the repo root and at each folder down to it. For each setting, the nearest file that holds it wins. The new `Setting.joined` makes a list setting take every file's list, the user configuration's first, then the root's, then each nearer file's. Every repo file is checked whole, nested files are named from the repo's folder, and a live setting follows every file.
- 92053d4: The new `Setting.relative(rebase)` makes a setting whose value, in a repo file, is written from that file's folder, so a package's own `.<app>/<app>.toml` can name a path next to it. The group calls `rebase(value, folder)` with each repo file's value and its folder (`fabrikalfa/app/`, or an empty text at the root) and uses the value it gives, counted from the repo's root. The result is checked against the setting's type again, a joined list is rebased file by file before it is put together and checked whole, and a flag, a variable and the user configuration set the value as written.

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/diagnostics@0.1.1

## 0.1.0

### Minor Changes

- 3e9c5ec: First release: declare an app's settings once with an Effect Schema, read them through one layer from flags, the
  environment and two TOML files, and mount the `config` command.

### Patch Changes

- 265af84: The root entry's doc comment counts the older modules right: thirteen, each with its own entry.
- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3084875]
- Updated dependencies [0a21a82]
  - @kalfa/diagnostics@0.1.0
