# fabrikalfa is where Fabrika's first run happens

Fabrika's first run (one real ticket taken to a merged pull request on kalfa's six core pieces, decision 0116) happens
in fabrikalfa, rebuilt on programs, not in `next/`. Where 0116 says Fabrika's built-in programs fill the contracts
(Code hosting, CI, Agents and the rest), those programs go in the fabrikalfa pack: some of kalfa's request-and-response
packages are rethought as programs there, such as a long-running codehost process, CI's verdict as a task and the
agent's writing as a task. Fabrika stays out of that layer: it runs processes and loads packs, and a project that wants
agent pipelines lists the fabrikalfa pack (0114). We chose this because fabrikalfa is small, already deployed and
already acts on GitHub, so it is the place to try the six pieces for real, while Fabrika is still large; and because
today fabrikalfa never uses `@kalfa/program`, a shape we do not want to keep.

## Considered Options

- Freeze fabrikalfa as it runs today and build the run beside it, on programs (decision 0117): dropped the day it
  merged. It left the bot, its access grants and its records out of the run, and kept a fabrikalfa we did not want.
- Finish fabrikalfa's job 1 in today's shape first (the bot pushes a commit): rejected. It adds work to a shape we mean
  to replace; the push comes back as a program step instead.
- Build the run in `next/`: rejected for now. Fabrika is still large, and the run should show the shape before `next/`
  takes it.

## Consequences

- fabrikalfa is the brand. It has a GitHub bot (`fabrikalfa[bot]`), a service (the deployed Worker) and a pack (its
  programs). Until Fabrika can load packs (0114), the service runs the pack's programs through `@kalfa/program`'s
  Cloudflare runner.
- fabrikalfa's app layer is rebuilt as programs; what works today keeps running until its program takes over.
- 0101's aim and 0102's order of fabrikalfa's remaining jobs (watch main, freeze, carry messages, keep settings, take
  chat asks, land) hold; those jobs come after the first run and are built as programs in the pack.
- `next/` keeps its own copies (runner, ledger, tasks, code host) until the run proves the shape; `next/` learns from it
  later.
