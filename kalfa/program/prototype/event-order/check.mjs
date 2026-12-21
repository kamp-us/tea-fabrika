import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Extract just the dependency-free sources of the two previous experiments.
const compilerRev = "8bfa1ebdbe4eafd083eee6eddac0ac28f5358941";
const readerRev = "4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac";
const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "race.fab"), "utf8");
const replace = (text, before, after) => {
  assert.ok(text.includes(before), before);
  return text.replace(before, after);
};

export async function checked(report = () => {}) {
  const scratch = mkdtempSync(join(tmpdir(), "fab-event-order-check-"));
  try {
    function extract(rev, base, file) {
      const destination = join(scratch, file);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(
        destination,
        execFileSync("git", ["show", `${rev}:${base}/${file}`], { cwd: here }),
      );
    }
    for (const file of [
      "compile.ts",
      "parse.ts",
      "data.ts",
      "declare.ts",
      "calls/endings/compile.ts",
    ])
      extract(compilerRev, "kalfa/program/prototype/flow-run", file);
    extract(readerRev, "kalfa/fabsh/prototype/parser", "reader.mjs");
    const { compileEndings } = await import(
      pathToFileURL(join(scratch, "calls/endings/compile.ts"))
    );
    const { readFab } = await import(pathToFileURL(join(scratch, "reader.mjs")));
    const head = { head: { kind: "commit" } };
    const text = { kind: "text" };
    const why = { why: text };
    const account = { account: text };
    const notes = { ...head, notes: text };
    const declaration = (name, inputs, events) => ({
      name,
      folder: "/packs/example",
      args: {},
      inputs,
      events,
    });
    const registry = {
      change: declaration("change", {}, { ready: head }),
      check_commit: declaration(
        "check_commit",
        { check: head },
        { passed: head, failed: why, canceled: account },
      ),
      paid_review: declaration(
        "paid_review",
        { check: head },
        { approved: head, changes: notes, stuck: why },
      ),
    };

    function compile(text) {
      const read = readFab(text, "script");
      assert.deepEqual(read.errors, []);
      return { result: compileEndings("race", text, registry, {}, {}), read };
    }

    function routes({ result, read }) {
      const lines = read.nodes.filter((node) => node.kind === "edge");
      assert.equal(result.data.edges.length, lines.length);
      const groups = new Map();
      const locate = (offset) => read.tree.source.slice(0, offset).split("\n").length;
      const target = (value, line) => {
        if (value._tag === "send")
          return { kind: "send", step: value.to, input: value.input, fields: value.take, line };
        if (value._tag === "emit")
          return {
            kind: value.final ? "end" : "emit",
            name: value.event,
            fields: value.take,
            line,
          };
        assert.equal(value._tag, "hole");
        return { kind: "question", step: value.to, input: value.input, fields: {}, line };
      };
      for (const [index, edge] of result.data.edges.entries()) {
        const original = lines[index];
        assert.equal(original.actor.value, `@${edge.from}`);
        assert.equal(original.event.value, edge.event);
        const key = `${edge.from}:${edge.event}`;
        const group = groups.get(key) ?? { from: edge.from, event: edge.event, targets: [] };
        const next = target(edge.target, locate(original.start));
        if (edge.cap) {
          const fallback = original.cap.otherwise;
          const token = fallback.question || fallback.event || fallback.input;
          next.cap = {
            max: edge.cap.max,
            per: edge.cap.per,
            exhausted: target(edge.cap.exhausted, locate(token.start)),
          };
        }
        group.targets.push(next);
        groups.set(key, group);
      }
      return [...groups.values()];
    }

    // Proposed rule: final routes from different edges may not overlap, nor
    // may a question and final route. A cap counts occurrences of its source
    // event since the common start or refill. Compare intervals for caps
    // with the same refill source, including two caps with no refill.
    // Different refill sources may have different counts. Conservatively
    // report a possible collision rather than trying to prove reachability.
    function collisions(groups) {
      const refillKey = (per) => (per ? `${per.step}:${per.event}` : null);
      const overlap = (a, b) =>
        a.refill !== b.refill || Math.max(a.min, b.min) <= Math.min(a.max, b.max);
      return groups.flatMap((group) => {
        const choices = group.targets.flatMap((target, edge) => {
          if (!target.cap) return [{ target, edge, min: 1, max: Infinity, refill: null }];
          const { max, per, exhausted } = target.cap;
          const refill = refillKey(per);
          return [
            { target, edge, min: 1, max, refill },
            { target: exhausted, edge, min: max + 1, max: Infinity, refill },
          ];
        });
        const diagnostics = [];
        for (const [index, a] of choices.entries()) {
          for (const b of choices.slice(index + 1)) {
            if (a.edge === b.edge || !overlap(a, b)) continue;
            const kinds = [a.target.kind, b.target.kind].sort().join("+");
            const reason =
              kinds === "end+end"
                ? "more than one ending"
                : kinds === "end+question"
                  ? "question and ending"
                  : null;
            if (reason)
              diagnostics.push(
                `${group.from}:${group.event}: ${reason} (lines ${a.target.line} and ${b.target.line})`,
              );
          }
        }
        return diagnostics;
      });
    }

    const check = (text) => {
      const compiled = compile(text);
      assert.deepEqual(compiled.result.diagnostics, []);
      return routes(compiled);
    };
    const race = check(source);
    const sameText = replace(
      source,
      "@ci: passed -> @reviewer.check",
      "@ci: passed -> @reviewer.check\n@ci: passed -> done!",
    );
    const same = check(sameText);
    const advisory = check(
      replace(source, "@docs: canceled -> stopped!", "@docs: canceled -> skipped"),
    );
    assert.deepEqual(collisions(race), []);
    assert.deepEqual(collisions(same), []);
    assert.deepEqual(collisions(advisory), []);
    const ciPassed = "@ci: passed -> done!";
    const competing = "@ci: passed -> stopped!";
    const both = check(replace(sameText, ciPassed, `${ciPassed}\n${competing}`));
    const reverse = check(replace(sameText, ciPassed, `${competing}\n${ciPassed}`));
    const identical = check(replace(sameText, ciPassed, `${ciPassed}\n${ciPassed}`));
    const capped = check(replace(sameText, ciPassed, `${competing} max 1 then -> done!`));
    const capCollision = check(
      replace(
        sameText,
        ciPassed,
        `${ciPassed}\n@ci: passed -> @reviewer.check max 1\n  then -> stopped!`,
      ),
    );
    const question = check(
      replace(
        replace(sameText, "outputs done", "inputs check reviewer.check\noutputs done"),
        ciPassed,
        `${ciPassed}\n@ci: passed -> ? -> @reviewer.check`,
      ),
    );
    const doubleCap = check(
      replace(
        sameText,
        ciPassed,
        `${ciPassed} max 1 then -> checked_ci { head: head }\n@ci: passed -> @reviewer.check max 2 then -> stopped!`,
      ),
    );
    const capQuestion = check(
      replace(
        replace(sameText, "outputs done", "inputs check reviewer.check\noutputs done"),
        ciPassed,
        `${ciPassed}\n@ci: passed -> @reviewer.check max 1 then -> ? -> @reviewer.check`,
      ),
    );
    const oneCap = check(
      replace(
        replace(sameText, "outputs done", "inputs check reviewer.check\noutputs done"),
        ciPassed,
        `${ciPassed} max 1 then -> ? -> @reviewer.check`,
      ),
    );
    const bothExhausted = check(
      replace(
        sameText,
        ciPassed,
        "@ci: passed -> @reviewer.check max 1 then -> done!\n@ci: passed -> @reviewer.check max 2\n  then -> stopped!",
      ),
    );
    const bothRefilled = check(
      replace(
        sameText,
        ciPassed,
        "@ci: passed -> done! max 1 per @docs: passed then -> checked_ci { head: head }\n@ci: passed -> @reviewer.check max 2 per @docs: passed then -> stopped!",
      ),
    );
    const differentRefill = check(
      replace(
        sameText,
        ciPassed,
        "@ci: passed -> done! max 1 per @docs: passed then -> checked_ci { head: head }\n@ci: passed -> @reviewer.check max 2 then -> stopped!",
      ),
    );
    const exhaustedQuestion = check(
      replace(
        replace(sameText, "outputs done", "inputs check reviewer.check\noutputs done"),
        ciPassed,
        "@ci: passed -> @reviewer.check max 1 then -> done!\n@ci: passed -> @reviewer.check max 2\n  then -> ? -> @reviewer.check",
      ),
    );
    const endingsAt = (a, b) => [`ci:passed: more than one ending (lines ${a} and ${b})`];
    const questionAt = (a, b) => [`ci:passed: question and ending (lines ${a} and ${b})`];
    assert.deepEqual(collisions(both), endingsAt(15, 16));
    assert.deepEqual(collisions(reverse), endingsAt(15, 16));
    assert.deepEqual(collisions(identical), endingsAt(15, 16));
    assert.deepEqual(collisions(doubleCap), []);
    assert.deepEqual(collisions(bothRefilled), []);
    assert.deepEqual(collisions(differentRefill), endingsAt(15, 16));
    assert.deepEqual(collisions(bothExhausted), endingsAt(15, 17));
    assert.deepEqual(collisions(capQuestion), questionAt(16, 17));
    assert.deepEqual(collisions(exhaustedQuestion), questionAt(16, 18));
    assert.deepEqual(collisions(oneCap), []);
    assert.deepEqual(collisions(capped), []);
    assert.deepEqual(collisions(capCollision), endingsAt(15, 17));
    assert.deepEqual(collisions(question), questionAt(16, 17));
    report(
      `Disjoint cap intervals accepted. Overlapping fallbacks: ${collisions(bothExhausted).join(", ")}; ${collisions(exhaustedQuestion).join(", ")}.`,
    );
    const missingRoute = compile(replace(source, "@docs: canceled -> stopped!", "")).result
      .diagnostics;
    assert.ok(
      missingRoute.some(
        (diagnostic) =>
          diagnostic.code === "event-without-line" && diagnostic.message.includes("docs: canceled"),
      ),
    );
    const missingHead = compile(
      replace(source, "@docs: failed -> stopped!", "@docs: failed -> done!"),
    ).result.diagnostics;
    assert.ok(
      missingHead.some(
        (diagnostic) => diagnostic.code === "unknown-field" && diagnostic.message.includes("head"),
      ),
    );
    return { race, same, advisory };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const policies = await checked(console.log);
  console.log(
    "Both pinned readers/checkers accepted race, same, advisory, both conflicting ending orders, duplicate ending, cap alternatives/collisions and question+ending.",
  );
  console.log(
    "Missing route and missing head rejected by existing compiler; proposed rule rejects potentially simultaneous final routes and question+ending (including cap fallbacks), but permits alternatives of one edge. Shared refill histories compare occurrence intervals. Different refill sources are treated conservatively.",
  );
  console.log(
    Object.entries(policies)
      .map(
        ([name, groups]) =>
          `${name}: ${groups.reduce((count, group) => count + group.targets.length, 0)} checked edges`,
      )
      .join(", "),
  );
}
