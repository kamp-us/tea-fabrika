# fabrika/

The new version of fabrika. libfabrika came before kalfa's glossaries and today imports only `@kalfa/config`
(and `@kalfa/quality` in tests), so its words often differ from kalfa's. The [build order](../.kalfa/research/fabrika-family-direction.md) is kalfa's
[small libraries](../.kalfa/decisions/1712-kalfa-is-small-libraries-usable-alone.md) first, then fabrikalfa on them,
then `fabrika/` taking what it needs.
The [root map](../AGENTS.md) holds for all of it; this page adds the rules that hold only here. It is
the lab until a person opens it for real work, so it may be rough. "No rough first versions" in the
root map applies from then on.

`@kampus/fabrika` (`fabrika/apps/fabrika`) is the app and `@kampus/libfabrika`
(`fabrika/packages/libfabrika`) is the library. Anyone can take libfabrika alone and build a client
that works exactly like fabrika; fabrika is one libfabrika client. So for any file in
`fabrika/apps/fabrika`, ask: would a from-scratch client have to write it again? If yes, it belongs in
libfabrika.

## Rethink, do not port

- Follow the decisions, not today's code. Read today's code and its tests to
  learn which jobs exist and what was learned, then rethink. Never import it and never copy it
  across, except `@kampus/fabrika-design`, whose copy `fabrika/packages/fabrika-design` stays until `@kalfa/design`
  replaces it. The pull request that switches a job to `fabrika/` deletes the old part in `frozen/`
  ([3519](../.kalfa/decisions/3519-one-top-folder-per-domain-frozen-in-its-own-workspace-kalfa-a-thin-host.md)).
- The shell is `fabsh`. `tsh` stays in today's version.
- Hands, a window and an agent dial the brain, and `client` means any of them at the door.
- In the planner step here, the lead's check of a plan's open questions becomes code.

## What lint holds

`pnpm lint` runs oxlint's recommended rules ([`.oxlintrc.json`](../.oxlintrc.json)) over `fabrika/**`,
as over the rest of the repo. A package with a `.tsx` view adds the React Compiler rules in its own
`.oxlintrc.json` (`@kalfa/quality/oxlint/react`); the build fails on the same findings. Two rules of `pnpm lint:layers` do not say the fix. A module imports only from lower layers: it prints `[upward]`, and the fix is in
.
A part imports only the parts its row in `layer-rules.json` lists, and every library and tuval file
has a row (a row's `imports`, and `roots`).

## What lint does not hold yet

- **Use the platform through Alchemy, never directly,** in the cloud and on the laptop alike
  ([0018](../.kalfa/decisions/0018-cloudflare-only-through-alchemy.md)).
- **A resource is acquired in a scope,** never with `try/finally` or an `afterEach`.
- **A service file holds only its contract**.
- **An object class stays thin.** It holds what the platform gives it and a one-line handoff. The
  logic is plain code that also runs on Node in tests.
- **A folder of libfabrika is a module, and its rank is a layer**.
- **Test files keep the layers too,** with no exemption.
- **A window reads state through tea's own React hook,** `useRuntime`, and state lives in a tea
  machine, never `useState`.
- **Every state machine is explicit**.
- **Every state machine is a tea machine**.
- **Before writing `@demlik/tea` code, read `node_modules/@demlik/tea/AGENTS.md`.** Its table maps
  a job to the tea piece that already does it, such as a late answer, a job that may arrive twice,
  or an append-only log.
- **A tagged value is matched, never compared by hand,** in an `update` handler too
  ([the pattern](../.kalfa/patterns/effect-tagged-value-is-matched.md)).

## Words

- Kalfa has six core pieces (program, process, message, ledger, identity, task), and everything else is built
  from them ([3460](../.kalfa/decisions/3460-kalfa-has-six-core-pieces.md)). Read it before you add a new piece.
- A word means one thing. "Run" means an agent
  run only; one start of a program is a process, and a restart is the same process with a new pid
  (decision 3195). Where a `fabrika/` folder shares a kalfa context's subject, it speaks that kalfa glossary. A place,
  a path, a ref, a state, a reason or a total gets its own word (`place`, `path`, `ref`, `state`,
  `reason`, `total`). `rg` the word under `fabrika/` before you use it.
- An entry's two clocks are `arrivedAt`, the referee's, and `sentAt`, the writer's own. A ledger
  entry keeps `sentAt` from day one, but leases and limits use only `arrivedAt`.
- `kind` on ledger entries is `_tag` here too. Today's code keeps `kind` and `why`
  until that code goes.
