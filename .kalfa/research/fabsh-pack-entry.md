---
summary: A pack main file as the only public list, used for static composition, inspection and version-pinned recovery.
---

# One pack entry without pack.toml

Input to [3793](https://github.com/kamp-us/tea-fabrika/issues/3793). Ran December 20, 2026, with Node 26.13.0
and a temporary change to the [archived reader](https://github.com/kamp-us/tea-fabrika/blob/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser/reader.mjs).

[Erlang](https://www.erlang.org/doc/system/modules.html) lists public functions in the source.
[Its compiled module](https://www.erlang.org/doc/apps/stdlib/beam_lib.html) carries the export table for tools
to inspect. [Mix](https://mix.hexdocs.pm/Mix.Tasks.Compile.App.html) generates a separate
application file for the Erlang runtime. Both keep one author declaration. The question for Kalfa is whether any tool needs a separate file in a particular format.

- The example `main.fab` says `pack read_ticket, tracker as fabrika`. One checked definition combines those
  names with their local program declarations. The build writes a static module containing those checked names and contracts. A host imports one pack, as in
  [3685](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958). An inspection command in
  a fresh Node process returns identical data. After building, both still work with the source folders moved away. Neither evaluates the handlers, which would throw if loaded. The private helper is absent from the checked public list.
- A second manifest that lists only the reader fails a comparison with the checked list. When the list comes from one definition, the inspection and composition data still need to agree. Missing declarations, wrong declaration names, wrong handler paths and
  missing handlers all fail before composition.
- A second version changes the handler code while keeping both public names. The previously accepted job
  still identifies version A and recovers A in a fresh process. Removing A’s handler or its whole package stops recovery even
  though inspection of B still works. Restoring the missing handler allows recovery with A. The experiment assumes B is available for new work. It does not choose
  when B may become active. [The deployment decision](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556) governs deployment,
  and the [3777 version rule](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521)
  governs recovery.

## Rerun

From the repo root with the pinned commit and Node 26.13.0. This leaves its files in a temporary folder.

```sh
set -eu
trial=$(mktemp -d)
git show 4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac:kalfa/fabsh/prototype/parser/reader.mjs > "$trial/archive.mjs"
cd "$trial"
cat > patch.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
let text = readFileSync("archive.mjs", "utf8");
function patch(before, after) {
  assert.equal(text.split(before).length, 2);
  text = text.replace(before, after);
}
patch('    const first = peek();\n    if (first.kind === "post")', `    const first = peek();
    if (entry === "pack-main") {
      want("pack");
      const names = list(() => name());
      want("as");
      return { kind: "pack", names, pack: name() };
    }
    if (first.kind === "post")`);
patch('if (entry !== "script")\n        errors.push',
  'if (entry !== "script" && entry !== "pack-main")\n        errors.push');
writeFileSync("reader.mjs", text);
JS
node patch.mjs
cat > fixtures.mjs <<'JS'
import { mkdirSync, writeFileSync } from "node:fs";
for (const version of ["A", "B"]) {
  mkdirSync(version);
  writeFileSync(version + "/main.fab", "pack read_ticket, tracker as fabrika\n");
  for (const name of ["read_ticket", "tracker", "ticket_brief"]) {
    writeFileSync(version + "/" + name + ".json", JSON.stringify({
      name, version, handler: name + ".mjs",
      args: name === "tracker" ? ["provider"] : ["ticket"],
      outputs: name === "tracker" ? ["ready"] : ["found", "missing"],
      needs: [],
    }));
    writeFileSync(version + "/" + name + ".mjs",
      'throw Error("Evaluated ' + name + ' ' + version + '");\n');
  }
}
JS
node fixtures.mjs
cat > definition.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { readFab } from "./reader.mjs";
const metadata = path => JSON.parse(readFileSync(path, "utf8"));
export function checked(version) {
  const { nodes, errors } = readFab(readFileSync(version + "/main.fab", "utf8"), "pack-main");
  assert.deepEqual(errors, []);
  assert.equal(nodes.length, 1);
  const declaration = nodes[0];
  assert.equal(declaration.kind, "pack");
  assert.equal(declaration.pack.value, "fabrika");
  const names = declaration.names.map(n => n.value);
  assert.equal(new Set(names).size, names.length);
  const programs = names.map(name => {
    const program = metadata(version + "/" + name + ".json");
    assert.equal(program.name, name, "Wrong declaration");
    assert.equal(program.version, version);
    assert.equal(program.handler, name + ".mjs", "Wrong implementation");
    assert.ok(existsSync(version + "/" + program.handler), "Implementation missing");
    return program;
  });
  return { name: declaration.pack.value, version, programs };
}
JS
cat > build.mjs <<'JS'
import { checked } from "./definition.mjs";
import { mkdirSync, copyFileSync, writeFileSync } from "node:fs";
for (const version of ["A", "B"]) {
  const pack = checked(version);
  const output = "./built/" + version + "/";
  mkdirSync(output, { recursive: true });
  writeFileSync(output + "pack.mjs", "export const pack = " + JSON.stringify(pack) + ";\n");
  for (const {handler} of pack.programs) copyFileSync(version + "/" + handler, output + handler);
  for (const client of ["reader.mjs", "host.mjs", "inspect.mjs"])
    copyFileSync(client, output + client);
}
JS
cat > host.mjs <<'JS'
import assert from "node:assert/strict";
import { pack } from "./pack.mjs";
import { readFab } from "./reader.mjs";
import { writeFileSync } from "node:fs";
const packs = [pack];
const { nodes, errors } = readFab("from /packs/fabrika use read_ticket");
assert.deepEqual(errors, []);
const [name] = nodes;
assert.equal(name.room, "/packs/" + packs[0].name);
const program = packs[0].programs.find(p => p.name === name.name.value);
assert.ok(program);
assert.equal(pack.programs.some(p => p.name === "ticket_brief"), false);
if (process.argv[2] === "accept") {
  writeFileSync("accepted.json", JSON.stringify({
    pack: pack.name, version: pack.version, program: program.name,
  }));
}
console.log(JSON.stringify(pack));
JS
cat > inspect.mjs <<'JS'
import { pack } from "./pack.mjs";
console.log(JSON.stringify(pack));
JS
node build.mjs
node built/A/host.mjs accept > first.json
node built/A/inspect.mjs > inspected.json
cmp first.json inspected.json

cat > check.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { checked } from "./definition.mjs";
const pack = checked("A");
const names = pack.programs.map(p => p.name);
assert.deepEqual(names, ["read_ticket", "tracker"]);
// Mock a second, stale TOML list. If kept, it requires its own equality check.
writeFileSync("A/pack.toml", 'programs = ["read_ticket.mjs"]\n');
const second = JSON.parse(readFileSync("A/pack.toml", "utf8").split("=")[1]);
assert.throws(() => assert.deepEqual(second, pack.programs.map(p => p.handler)));
assert.deepEqual(checked("A"), pack);
renameSync("A/pack.toml", "stale.toml");

const path = "A/read_ticket.json";
const original = readFileSync(path, "utf8");
for (const change of [{ name: "tracker" }, { handler: "tracker.mjs" }]) {
  writeFileSync(path, JSON.stringify({ ...JSON.parse(original), ...change }));
  assert.throws(() => checked("A"), /Wrong declaration|Wrong implementation/);
}
writeFileSync(path, original);
renameSync(path, "saved.json");
assert.throws(() => checked("A"), /ENOENT/);
renameSync("saved.json", path);
renameSync("A/read_ticket.mjs", "saved.mjs");
assert.throws(() => checked("A"), /Implementation missing/);
renameSync("saved.mjs", "A/read_ticket.mjs");

const next = checked("B");
assert.deepEqual(next.programs.map(p => p.name), names);
assert.notEqual(next.version, pack.version);
assert.notEqual(readFileSync("A/read_ticket.mjs", "utf8"), readFileSync("B/read_ticket.mjs", "utf8"));
console.log("Checked manifest drift, missing and wrong code, unchanged public names");
JS
node check.mjs
mv A source-A
mv B source-B
node built/A/host.mjs > after-move.json
cmp first.json after-move.json
node built/A/inspect.mjs > inspected.json
cmp first.json inspected.json
node built/B/host.mjs > next.json
node built/B/inspect.mjs > inspected.json
cmp next.json inspected.json

cat > resume.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const job = JSON.parse(readFileSync("accepted.json", "utf8"));
const root = "./built/" + job.version + "/";
const { pack } = await import(root + "pack.mjs");
assert.equal(pack.name, job.pack);
const program = pack.programs.find(p => p.name === job.program);
assert.equal(program.version, job.version);
assert.ok(existsSync(root + program.handler), "Missing accepted handler");
console.log(pack.version);
JS
test "$(node resume.mjs)" = A
mv built/A/read_ticket.mjs removed.mjs
if node resume.mjs > missing.txt 2>&1; then
  echo "Unexpected recovery with absent handler"
  exit 1
fi
grep -q 'Missing accepted handler' missing.txt
mv removed.mjs built/A/read_ticket.mjs
test "$(node resume.mjs)" = A
mv built/A unavailable-A
if node resume.mjs > blocked.txt 2>&1; then
  echo "Unexpected recovery with missing accepted version"
  exit 1
fi
grep -q 'ERR_MODULE_NOT_FOUND' blocked.txt
test "$(node built/B/inspect.mjs)" = "$(cat next.json)"
echo "Pinned recovery passed, missing A blocked while B is available"
```

## Limits

This checks a proposed single public list, with toy declaration data and paths. The JSON files stand in for the results of checking each program. Authors would not maintain those files by hand. The second manifest check only
reads its one sample TOML value. The version labels stand for saved immutable code versions, including nested
dependencies. A real implementation must establish those identities, validate code against its declarations
and apply the existing deployment and recovery checks. The trial cannot verify code identity from the file contents. It starts no fabsh process, evaluates no handler and reads no settings. The [settings test](./fabsh-pack-settings.md) covers the optional group separately.
