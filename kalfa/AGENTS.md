# kalfa/

Small Effect libraries, one domain each, each usable alone in any repo ([1712](../.kalfa/decisions/1712-kalfa-is-small-libraries-usable-alone.md)).
The [root map](../AGENTS.md) holds here too. This page adds guidelines for imports between kalfa
packages. They are guidelines, not laws: no check enforces them, and a reviewer may accept a break
with a reason.

**Kalfa has six core pieces** (program, process, message, ledger, identity, task), and everything else is built
from them ([3460](../.kalfa/decisions/3460-kalfa-has-six-core-pieces.md)). Read it before you add a new piece or
a new context.

- **Depend on a protocol, not a Layer.** A kalfa package imports another's service tags and types,
  never its Layers.
- **Join Layers at the top.** The `kalfa` command and hosts such as `fabrikalfa/app` provide the Layers. A package that
  builds another's Layer inside itself hides the choice from them.
- **An adapter is an entry point of the package whose interface it implements,** named for what it
  adapts to, such as `@kalfa/ledger/cloudflare` ([1715](../.kalfa/decisions/1715-each-adapter-is-an-entry-point.md)).
- **No import cycles.** If two packages need each other, the shared part is a third package. Packages import each other in one
  ranked order: the ledger sits below Program, and Markdown sits below Records, which reads and writes its records' frontmatter
  through it ([1914](../.kalfa/decisions/1914-a-record-is-data-on-top-and-free-text-below.md)).
  The Ledger (`@kalfa/ledger`) imports Diagnostics for `Hidden.Cause` and no other kalfa package, so it ranks just above Diagnostics.
  Diagnostics ranks below Configuration, which imports it ([1906](../.kalfa/decisions/1906-diagnostics-is-its-own-package-below-configuration.md)), and Configuration ranks below CLI. Secrets (`@kalfa/secrets`) ranks just above
  Configuration and imports Configuration and Diagnostics. Source control (`@kalfa/git`) imports no kalfa
  package and ranks lowest; CI, Code hosting, Delivery and Reconciliation rank above it. Code hosting (`@kalfa/codehost`)
  imports Source control, Configuration and Diagnostics (for `Hidden.Cause`) and ranks above all three. Its `/github` entry point imports GitHub and ranks above it; the core
  does not. CI (`@kalfa/ci`) imports Source control, Configuration and the Ledger, and Containers in its `/local` entry point alone, and ranks above them. Its `/github` entry point imports GitHub and ranks above it; the core does not. GitHub (`@kalfa/github`) ranks above Secrets
  and Configuration and below Code hosting, CI, Conversation and Identity, which reach GitHub through it
  ([1746](../.kalfa/decisions/1746-a-vendor-client-is-its-own-package.md)).
  Transport (`@kalfa/transport`) imports Diagnostics for `Hidden.Cause`, and Configuration in its `/Settings` entry point alone, so it ranks above Configuration;
  its core and `/cloudflare` import no kalfa package but Diagnostics.
  Permissions (`@kalfa/permissions`) imports the Ledger's error classes and nothing else of it ([0091](../.kalfa/decisions/0091-permissions-and-identity-cores-may-import-the-ledgers-error-classes.md)), so it ranks above the Ledger;
  its `/memory` entry point imports no kalfa package.
  Containers (`@kalfa/container`) imports no kalfa package and ranks lowest, beside Source control. Agents and CI each
  translate its words in an entry point of their own.
  Program (`@kalfa/program`) imports no kalfa package in this slice and ranks lowest, beside Source control.
  Design (`@kalfa/design`) imports no other kalfa package.
  Identity (`@kalfa/identity`) imports the Ledger's error classes and nothing else of it ([0091](../.kalfa/decisions/0091-permissions-and-identity-cores-may-import-the-ledgers-error-classes.md)), so it ranks above the Ledger, beside Permissions;
  its `/memory` and `/test` entry points import no kalfa package directly, though `/test` reaches the Ledger's error classes through the core,
  and its `/ledger` entry point imports the Ledger's root by name, which ranks it above the Ledger too.
- **Keep the import graph small.** Each new edge needs a reason. Fewer edges keep each package
  usable alone.
