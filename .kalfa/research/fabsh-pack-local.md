---
summary: Resolve each name in a pack declaration from exactly one sibling source file and compare an explicit manifest path list.
---

# Resolve public names beside the main file

Input to the open question in [3793](https://github.com/kamp-us/tea-fabrika/issues/3793). The names and rules
below are a proposed lookup experiment. The first-run public inventory remains open.

```text
pack read_ticket, file_ticket, tracker as fabrika
```

For each public name, try the two matching files beside the main file. Pick the only match. A chosen
TypeScript program must declare the expected name. The check does not search subfolders, other packs or
the caller's imports. This extends the [pack statement trial](./fabsh-pack-statement.md) with file lookup.

[Elm](https://guide.elm-lang.org/webapps/modules) connects a module name to a file.
[Rust](https://doc.rust-lang.org/error_codes/E0761.html) refuses two possible sources of a module.
Those are precedents for two separate choices in this experiment.

The older [schedules fixture](../../fabrika/apps/fabrika/fixtures/packs/schedules/pack.toml) lists a source
in `programs = ["beat.ts"]`. The second option here uses a manual list of files like that one.
The held [package setup](https://github.com/kamp-us/tea-fabrika/issues/3551) asks for a check that the
manifest's programs and the package's public programs agree. The [first run](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958)
supplies the pack by import. A build could produce the program list for both the manifest and that import.
The [pack settings rule](../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md)
still requires an explicit path to the optional settings module.

## Rerun

From the repo root with dependencies installed and Node 26.13.0 on PATH. This uses files in a temporary
folder, the existing TOML parser and a copy of the archived reader source. The TypeScript declaration
is a deliberately small stand-in for metadata. Nothing imports or evaluates the program source files.

```sh
set -eu
node --version
repo=$(pwd)
trial=$(mktemp -d)
mkdir -p "$trial/pack/test" "$trial/other" "$trial/node_modules"
ln -s "$repo/node_modules/smol-toml" "$trial/node_modules/smol-toml"
cp fabrika/apps/fabrika/fixtures/packs/schedules/pack.toml "$trial/schedules.toml"
git show 4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac:kalfa/fabsh/prototype/parser/reader.mjs > "$trial/original.mjs"
git show c010947b034f817e513d03c63c55c94dc6bab7a3:kalfa/program/prototype/flow-run/calls/ordinary/read_ticket.fab > "$trial/pack/read_ticket.fab"
cat > "$trial/pack/main.fab" <<'FAB'
pack read_ticket, file_ticket, tracker as fabrika
FAB
cat > "$trial/pack/pack.toml" <<'TOML'
name = "fabrika"
programs = ["read_ticket.fab", "file_ticket.ts", "tracker.fab"]
TOML
printf 'export const name = "file_ticket";\n' > "$trial/pack/file_ticket.ts"
printf '// tracker example\n' > "$trial/pack/tracker.fab"
printf 'export const name = "ticket_brief";\n' > "$trial/pack/ticket_brief.ts"
printf '// another pack\n' > "$trial/other/read_ticket.fab"
cat > "$trial/check.mjs" <<'JS'
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { parse, stringify } from "smol-toml";

// Reuse the archived name and list readers on a single pack statement.
const original = readFileSync("./original.mjs", "utf8");
const marker = "function line(inStep = false) {";
assert.equal(original.split(marker).length, 2);
writeFileSync("./reader.mjs", original.replace(marker, marker + `
    if (entry === "pack-main") {
      want("pack");
      const names = list(() => name());
      want("as");
      return { kind: "pack", names, pack: name() };
    }`));
const {readFab} = await import("./reader.mjs");
const main = "./pack/main.fab";
const folder = dirname(main);
const statement = readFab(readFileSync(main, "utf8").trimEnd(), "pack-main");
assert.deepEqual(statement.errors, []);
assert.equal(statement.nodes.length, 1);
const [declaration] = statement.nodes;
const names = declaration.names.map(t => t.value);
assert.equal(new Set(names).size, names.length);
assert.equal(declaration.pack.value, "fabrika");
const manual = parse(readFileSync(join(folder, "pack.toml"), "utf8")).programs;
assert.deepEqual(parse(readFileSync("./schedules.toml", "utf8")).programs, ["beat.ts"]);

const isFile = path => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

function checkSource(file, name) {
  assert.ok(isFile(file), "missing source");
  if (extname(file) === ".ts") {
    const declaration = readFileSync(file, "utf8").match(/export const name = "([^"]+)";/);
    assert.equal(declaration?.[1], name, "identity mismatch");
  }
  return basename(file);
}

function generated() {
  const files = new Set(readdirSync(folder, {withFileTypes:true})
    .filter(f => f.isFile() && f.name !== basename(main)).map(f => f.name));
  return names.map(name => {
    const found = [name + ".fab", name + ".ts"].filter(file => files.has(file));
    if (!found.length) throw Error("No local definition of " + name);
    if (found.length > 1) throw Error("Two definitions of " + name + ": " + found.join(", "));
    return checkSource(join(folder, found[0]), name);
  });
}

function buildList(settings) {
  const info = {name:declaration.pack.value, programs:generated()};
  if (settings !== undefined) info.settings = settings;
  return parse(stringify(info));
}

function manualPaths(paths = manual) {
  return paths.map(file => checkSource(join(folder, file), basename(file, extname(file))));
}

assert.deepEqual(generated(), manualPaths());
assert.deepEqual(buildList().programs, manual);
assert.equal(buildList().settings, undefined);
assert.equal(buildList("./options.ts").settings, "./options.ts");
assert.ok(!generated().includes("ticket_brief.ts"));
const caller = new Map([["read_ticket", "./other/read_ticket.fab"]]);
assert.equal(caller.get("read_ticket"), "./other/read_ticket.fab");
assert.equal(generated()[0], "read_ticket.fab");

writeFileSync("./pack/test/read_ticket.ts", 'export const name = "read_ticket";');
assert.deepEqual(generated(), manualPaths());

writeFileSync("./pack/read_ticket.ts", 'export const name = "read_ticket";');
assert.throws(generated, {message:"Two definitions of read_ticket: read_ticket.fab, read_ticket.ts"});
assert.deepEqual(manualPaths(), manual);

writeFileSync("./pack/file_ticket.ts", 'export const name = "another_program";');
assert.throws(manualPaths, /identity mismatch/);
renameSync("./pack/read_ticket.ts", "./duplicate.ts");
assert.throws(generated, /identity mismatch/);
writeFileSync("./pack/file_ticket.ts", 'export const name = "file_ticket";');

renameSync("./pack/read_ticket.fab", "./pack/read_ticket.ts");
writeFileSync("./pack/read_ticket.ts", 'export const name = "read_ticket";');
assert.deepEqual(generated(), ["read_ticket.ts", "file_ticket.ts", "tracker.fab"]);
assert.equal(buildList().programs[0], "read_ticket.ts");
assert.throws(manualPaths, /missing source/);
assert.deepEqual(manualPaths(["read_ticket.ts", ...manual.slice(1)]), generated());

renameSync("./pack/read_ticket.ts", "./removed.ts");
assert.throws(generated, /No local definition of read_ticket/);
assert.ok(existsSync(caller.get("read_ticket")));
assert.throws(() => manualPaths(["read_ticket.ts", ...manual.slice(1)]), /missing source/);
console.log("local lookup, exact paths, identity and replacement checks passed");
JS
cd "$trial"
node check.mjs
```

## Results

Node 26.13.0 passed all checks. Both lists initially match. A nested test double has no effect. A second
sibling of the same name makes generated lookup ambiguous and refuses the pack. An exact filename list
still selects the named file. A chosen TypeScript source with a mismatched mock declaration fails either
way. Replacing the reader's `.fab` with a same-named `.ts` keeps generated lookup working, and requires
updating a manual path list. When neither sibling exists, generated lookup refuses even though a nested
test file and the caller's same-named file still exist. Neither list includes the private helper.

The example writes and reads the selected list as TOML in memory. It leaves out settings unless explicitly
supplied. A separate check still has to compare the built exports to the manifest.

The trial assumes a main file and ordinary files beside it. The name `main.fab` is an example. It does
not build a package, verify a settings module, check real TypeScript declarations or prove two
implementations have the same behavior. It resolves no private imports and grants no access.
