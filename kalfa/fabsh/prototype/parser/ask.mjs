// A local program can answer a single JSON request. Without --stdin, run the walkthrough.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";

import { applyChoice, complete } from "./complete.mjs";
import { ask } from "./local.mjs";
import { readFab } from "./reader.mjs";
import { sample } from "./views.mjs";

if (process.argv[2] === "--stdin") {
  const data = await text(process.stdin);
  let draft;
  try {
    draft = JSON.parse(data);
  } catch {
    draft = null;
  }
  const answer = await ask(draft, sample());
  console.log(JSON.stringify(answer));
  if (answer._tag === "invalid") process.exitCode = 1;
} else {
  await walkthrough();
}

async function walkthrough() {
  const shared = sample();
  const own = sample({ alternate: true });
  const fewer = sample({ limited: true });
  const stale = sample({ offline: true });
  let calls = 0;
  async function show(line, view = shared, cursor = line.length) {
    const draft = { line, cursor };
    const answer = await ask(draft, view);
    assert.deepEqual(answer, complete(draft, view));
    calls++;
    const words = answer.choices?.map((c) => c.name);
    console.log(JSON.stringify(line), "→", words?.join("  ") ?? answer.hint ?? answer._tag);
    return answer;
  }

  const example = readFileSync(new URL("flows/suggest.fab", import.meta.url), "utf8");
  const script = readFab(example, "script");
  assert.deepEqual(script.errors, []);
  assert.deepEqual(
    script.nodes.map((n) => n.kind),
    ["import", "args", "outputs", "start", "edge"],
  );
  const first = await show("@t7 ");
  assert.equal(first.kind, "input");
  const events = await show("@t7:");
  assert.equal(events.kind, "event");
  const head = applyChoice("@t7:", events, events.choices[0]);
  assert.equal(head, "@t7: done");
  const arrow = head + " -> @";
  const ends = await show(arrow);
  assert.deepEqual(
    ends.choices.map((c) => c.name),
    ["@after.check", "@reviewer.check"],
  );
  for (const choice of ends.choices) {
    const line = applyChoice(arrow, ends, choice);
    const read = readFab(line, "prompt");
    assert.deepEqual(read.errors, []);
    assert.equal(read.nodes[0].to.input.value, choice.name);
  }
  assert.equal((await show("@t7: stopped -> @"))._tag, "no-match");
  assert.equal((await show(arrow, fewer))._tag, "no-match");
  assert.equal((await show(arrow, stale))._tag, "unavailable");
  assert.deepEqual(await show(arrow), ends);

  const flag = "land --ticket 7 --b";
  assert.deepEqual(await show("@t7 ", own), first);
  assert.deepEqual(await show("@t7:", own), events);
  const requests = await Promise.all([shared, own, shared].map((view) => show(flag, view)));
  assert.deepEqual(
    requests.map((r) => r.choices[0].name),
    ["--builder", "--branch", "--builder"],
  );
  assert.equal((await show("land --ticket 7 --t"))._tag, "no-match");
  const nested = "schedule --step (land --ticket 7 --b) as nightly";
  const name = await show(nested, shared, nested.indexOf(")"));
  assert.equal(name.choices[0].name, "--builder");
  assert.equal(applyChoice(nested, name, name.choices[0]), nested.replace("--b)", "--builder)"));
  const by = "land --ticket 7 --builder @";
  assert.equal((await show(by)).choices.length, 2);
  assert.deepEqual(
    (await show(by, fewer)).choices.map((c) => c.name),
    ["@forge"],
  );
  assert.equal((await show("land --ticket 7 as")).hint, "a new name");
  const gap = "from . use";
  const next = await show(gap);
  assert.equal(gap + next.choices[0].name, "from . useland");
  assert.equal(applyChoice(gap, next, next.choices[0]), "from . use land");
  const two = "from . use land, try_once";
  const edit = await show(two, shared, 13);
  assert.deepEqual([edit.start, edit.end], [11, 15]);
  assert.equal(applyChoice(two, edit, edit.choices[1]), "from . use landing_notes, try_once");
  for (const line of [
    "# @t7:",
    "  // @t7:",
    'write --notes "@t7:"',
    "use land",
    "use @github",
    "@t7 fix --answer ",
  ])
    assert.equal((await show(line))._tag, "none");
  assert.equal((await show(""))._tag, "empty");
  assert.equal((await show("🌿", shared, 1))._tag, "invalid");
  assert.deepEqual(await ask({ line: "@t7:", as: "someone-else" }, shared), { _tag: "invalid" });
  const lines = [
    "@t7: done -> @after.check",
    "land --ticket 7 --builder @forge --reviewer @scout as t7",
    "from . use land, try_once",
    "schedule --step (land --ticket 7 --builder @forge) as nightly",
    "stop @t7",
    "from /bin use land",
    "# @t7: done -> @after.check",
    'write --notes "land --ticket 7"',
  ];
  let edits = 0;
  for (const line of lines) {
    for (let cursor = 0; cursor <= line.length; cursor++) {
      const result = complete({ line, cursor }, shared);
      assert.deepEqual(await ask({ line, cursor }, shared), result);
      calls++;
      for (const choice of result.choices ?? []) {
        const changed = applyChoice(line, result, choice);
        assert.deepEqual(readFab(changed, "prompt").errors, [], changed);
        edits++;
      }
    }
  }
  console.log(
    edits,
    "candidate edits read back at every cursor position in",
    lines.length,
    "lines.",
  );
  console.log(
    calls,
    "local program replies matched the key handler's query. No room runner was attached.",
  );
}
