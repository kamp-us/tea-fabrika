---
summary: A small Node package trial of public pack names, private helpers, caller bindings and a helper rename between versions.
---

# Pack names and private helpers in Node

Input to [3793](https://github.com/kamp-us/tea-fabrika/issues/3793). Run on Node 26.13.0, 2026-12-20.
This is a trial of an existing module system, with mock ticket facts and a mock read check.

## What happened

- The caller imports `tracker/read_ticket`. Tracker's reader imports its own `#ticket_brief`. The caller's
  binding called `#ticket_brief` resolves to a different helper. Renaming the caller's read binding has no
  effect on Tracker.
- A folder with no export list still makes its helper importable by package name. With the export list,
  Node rejects a package-name import of the unexported helper. A direct import of the local file by absolute
  path is still possible. The export list describes the supported package interface.
- A second version moves the helper to `make_brief.mjs` and changes Tracker's private mapping. Both public calls
  keep their result. The original file path is gone.
- Imports evaluate the modules. In this trial loading them performs no ticket reads and starts no actor.
  Calling the reader performs the explicit check and only then increments the read count. The check is mock
  code written for the trial. Neither import supplies the read grant.

[Node's entry point documentation](https://nodejs.org/download/release/v26.13.0/docs/api/packages.html#package-entry-points)
and [private imports](https://nodejs.org/download/release/v26.13.0/docs/api/packages.html#subpath-imports)
explain the two fields. The [main entry point](https://nodejs.org/download/release/v26.13.0/docs/api/packages.html#main-entry-point-export)
also documents the limit on hiding files.

## Rerun

Run this in its own shell with Node 26.13.0 on PATH. It makes a temporary folder and needs no install or network.

```sh
set -eu
node --version
trial=$(mktemp -d)
cd "$trial"
mkdir -p node_modules/tracker
cat > node_modules/tracker/package.json <<'JSON'
{
  "name": "tracker",
  "type": "module",
  "exports": { "./read_ticket": "./read_ticket.mjs" },
  "imports": { "#ticket_brief": "./ticket_brief.mjs" }
}
JSON
cat > node_modules/tracker/ticket_brief.mjs <<'JS'
export const brief = (ticket) => "tracker:" + ticket.revision;
JS
cat > node_modules/tracker/read_ticket.mjs <<'JS'
import { brief } from "#ticket_brief";
export let reads = 0;
export function read_ticket(canRead) {
  if (!canRead) throw Error("access refused");
  reads += 1;
  return brief({ revision: 2 });
}
JS
cat > package.json <<'JSON'
{
  "type": "module",
  "imports": { "#ticket_brief": "./other_brief.mjs" }
}
JSON
cat > other_brief.mjs <<'JS'
export const brief = () => "caller:alternative";
JS
cat > check.mjs <<'JS'
import assert from "node:assert/strict";
import { read_ticket, reads } from "tracker/read_ticket";
import { read_ticket as renamed } from "tracker/read_ticket";
import { brief as ticket_brief } from "#ticket_brief";
assert.equal(ticket_brief(), "caller:alternative");
assert.equal(reads, 0);
assert.throws(() => read_ticket(false), /access refused/);
assert.equal(reads, 0);
assert.equal(read_ticket(true), "tracker:2");
assert.equal(renamed(true), "tracker:2");
assert.equal(reads, 2);
await assert.rejects(import("tracker/ticket_brief.mjs"), {
  code: "ERR_PACKAGE_PATH_NOT_EXPORTED"
});
const localHelper = new URL(process.argv[2], import.meta.url);
const { brief } = await import(localHelper);
assert.equal(brief({ revision: 2 }), "tracker:2");
console.log("passed", process.argv[2]);
JS
node check.mjs ./node_modules/tracker/ticket_brief.mjs

mkdir -p node_modules/folder_only
cp node_modules/tracker/ticket_brief.mjs node_modules/folder_only/
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { brief } from "folder_only/ticket_brief.mjs";
assert.equal(brief({ revision: 2 }), "tracker:2");
console.log("folder-only helper reachable");
JS

mv node_modules/tracker/ticket_brief.mjs node_modules/tracker/make_brief.mjs
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const path = "node_modules/tracker/package.json";
const pack = JSON.parse(readFileSync(path, "utf8"));
pack.imports["#ticket_brief"] = "./make_brief.mjs";
writeFileSync(path, JSON.stringify(pack));
JS
node check.mjs ./node_modules/tracker/make_brief.mjs
test ! -f node_modules/tracker/ticket_brief.mjs
```

## What this tells us about fabsh

The [language's rules](../guidelines/programs/fabsh.md#bringing-names-in) already distinguish bringing program
names into a prompt or script, declaring a shared project process such as `use @tracker`, and starting a step.
An imported pack name alone gives no permission. The public name and the private implementation name could have
different lookup rules as they do in Node. A caller binding is local to the caller, and need never alter an
imported program's implementation. In Node an imported JavaScript module can run arbitrary initialization code,
so the absence of work at load time in this trial follows from the code, not from its export map.

This trial implements no fabsh loader, actor, real Ledger or authorization check. It cannot establish the spelling
for a private fabsh name, how a pack is installed or upgraded, whether a private helper should itself be a program
or a library function, or what help and deps will show. Those remain design questions.
