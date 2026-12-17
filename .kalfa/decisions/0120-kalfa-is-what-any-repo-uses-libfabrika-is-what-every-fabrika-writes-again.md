# kalfa is what any repo can use alone, and libfabrika is what every Fabrika would write again

On 2026-11-17 libfabrika was to join kalfa's contracts: the ledger on Durable Objects, the journal on the ledger, the
supervisor with records. Since then kalfa has shipped those itself (`@kalfa/program`'s `JournalLedger`,
`SupervisorLedger` and Cloudflare runner, 0110), and fabrikalfa must run its pack before Fabrika can load one (0118).
We decided one test for every file, taken in order:

1. **kalfa**, if a repo with no packs and no Fabrika could use it alone (0047): the six core pieces (0116), the
   contracts, and each contract's backends for each platform (memory, ledger, Cloudflare, Node.js). Each node kind's
   runner is here, so the hands node's Node.js runner joins the Cloudflare one in `@kalfa/program`.
2. **libfabrika**, if every Fabrika client would write it again (0045) and it needs packs or Fabrika's own words:
   the workspace. This line also gave it loading packs (the list, the lock, the cache, trust, a pack's setting group,
   0114) and rooms. Since 0162 packs are found and loaded by `@kalfa/os`, and rooms are the kernel's.
3. **The app**, for its own choices: which packs, which settings, its window.

We chose this because it joins two tests we already trust, and the code already follows it. libfabrika shrinks to what
only Fabrika needs, and its copies of kalfa's subjects (ledger, transport, codehost and the rest) become kalfa imports;
that is the aim, not a cost.

## Consequences

- **fabrikalfa's service runs its pack with no loading code.** To the service the pack is one root program: its
  Worker binds kalfa's Cloudflare runner to it and hands in Layers (the GitHub backends, secrets, the pack's settings).
  When Fabrika loads packs, only that entry is replaced.
- **The pack is its own package,** `fabrikalfa/fabrika-pack/` (`@fabrikalfa/fabrika-pack`, private until Fabrika loads
  remote packs). Its pack name is `fabrikalfa`, so its programs are `fabrikalfa/<program>`. It imports kalfa only,
  never the service or libfabrika; the service depends on it, never the reverse. The folder name says which host
  loads it.
- **`pack.toml` is Fabrika's, and the `kalfa` field in `package.json` is kalfa's.** A pack names its programs in
  `pack.toml` (0114). The `kalfa` field holds only what kalfa's host reads.
- **Records is a kalfa package, not a core piece.** It moves back to `kalfa/records/` and keeps `@kalfa/records`; any
  repo can use it, since its kinds come from that repo's configuration. This amends 0119's line that records is a
  fabrikalfa package, and `fabrikalfa/` holds only the service and the pack.

## Considered Options

- libfabrika as the joining layer, holding the ledger, journal and supervisor backends (2026-11-17): dropped, because
  kalfa's first outside user needs those without Fabrika (0110), and kalfa already ships them.
- A loader in fabrikalfa's service that reads `pack.toml` until Fabrika can: rejected, because loading packs is
  libfabrika's, so it would be written twice.
- The pack's programs listed in the `kalfa` field of `package.json`: rejected, because packs are Fabrika's (0114) and
  kalfa's host never reads them.
