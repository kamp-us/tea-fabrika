# fabrikalfa is this repo's running copy of kalfa, and the factory's programs are the Fabrika pack's

The first run (one real ticket taken to a merged pull request) was to happen in fabrikalfa, with the factory's programs
in a fabrikalfa pack, because Fabrika was then the app and stayed out of that layer. Since 3688 the system installs as
`@kalfa/os` and Fabrika is itself the factory pack, so one pack had two names. We decided that there is one factory
pack, `@kalfa/fabrika`, and that fabrikalfa is this repo's team computer: our running copy of `@kalfa/os` on
Cloudflare, with our settings, our people, our history and its GitHub bot. The first run happens there. We chose this
because the run then tests the product itself, and because fabrikalfa already has the bot, its access grants and its
records working.

## Considered Options

- The factory's programs in a fabrikalfa pack, run by fabrikalfa's service beside the product (the decision this
  replaces, from pull request 3480): dropped. A second project that wanted the factory would list a pack named after
  this repo, and a permission line would read `program:fabrikalfa/merger`. None of the pack's code existed yet, so the
  name could still change with no move of saved data.
- A fresh deployment for the first run, apart from fabrikalfa: not taken. The bot, its grants and its records would be
  set up a second time.
- Freeze fabrikalfa as it runs and build the run beside it, or build the run in `fabrika/` (then `next/`): both were
  already rejected in the decision this replaces, and nothing since changes that.

## Consequences

- **The test for a file in `fabrikalfa/`:** if another team would have to write the same code to get a team computer
  of their own, it belongs in kalfa or the Fabrika pack. fabrikalfa keeps its settings and one start file. What
  `fabrikalfa/app` holds of that kind today (the grant route, the bot's comments, commits and change requests) moves
  out piece by piece, and what works today keeps running until its program takes over.
- **A factory program is named `fabrika/<program>`.** A permission line reads `program:fabrika/merger` (3618), and the
  pack's room in the tree is `/packs/fabrika`.
- **For the first run fabrikalfa hands kalfa a list of one pack, by import.** No code finds or loads a pack yet
  (3549). The loader later makes that same list.
- 2626's aim and 2638's order of fabrikalfa's remaining jobs hold. Those jobs come after the first run and are built
  as programs. Which pack holds them is not decided.
- **One shared deployment, for a while.** The bot's jobs of today and the new system run in one Worker, so a bad
  deploy can break both.
- **Not built.** No package is named `@kalfa/os`, `@kalfa/kernel` or `@kalfa/fabrika` (3688), and `fabrikalfa/` holds
  only `app/`.
- What happens to `fabrika/` is open in [What happens to libfabrika and the rest of fabrika/, now that Fabrika is a
  pack?](https://github.com/kamp-us/tea-fabrika/issues/3686).

The full answer is in [Where does the first run happen, now that the system is one install and Fabrika is a
pack?](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958)
