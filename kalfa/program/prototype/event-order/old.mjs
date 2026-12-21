// Replay the earlier flow trial's pure parser, checker and reducer, without its runner.
// The three cases reproduce B1, B3 and F3 of the pinned outside review (19d96b68).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const revision = "36f6ef706e22f01e2b6cbede19a982ff1419d917";
const base = "kalfa/program/prototype/flow-run";
const here = dirname(fileURLToPath(import.meta.url));
const source = (file) =>
  execFileSync("git", ["show", `${revision}:${base}/${file}`], { cwd: here, encoding: "utf8" });
const load = (file) =>
  import(
    `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source(file))).toString("base64")}`
  );
const { parse, resolve } = await load("parse.ts");
const { first, check, handle } = await load("data.ts");

// As in the original review, extract literal field declarations, without running handlers or loading Effect.
const declarations = Object.fromEntries(
  [...source("fakes.ts").matchAll(/^export const \w+ = declare\("(\w+)", (\{[^]*?^\})\);/gm)].map(
    ([, name, fields]) => [
      name,
      {
        name,
        ...JSON.parse(
          fields
            .replace(/\/\/.*$/gm, "")
            .replace(/(\w+):/g, '"$1":')
            .replace(/F\.(\w+)/g, '{"kind":"$1"}')
            .replace(/,(\s*})/g, "$1"),
        ),
      },
    ],
  ),
);
assert.deepEqual(Object.keys(declarations), ["build", "ci", "review", "merge"]);

function compile(text) {
  const data = resolve(parse(text), { ticket: "7" }, declarations);
  assert.deepEqual(
    check(data, declarations, { file: true }).filter((item) => item.level === "error"),
    [],
  );
  return data;
}
const land = compile(source("land.fab"));
const occurrence = (from, seq, event, fields) => ({ from, seq, event, fields });
const pushed = (seq, head = `a${seq}`) => occurrence("builder", seq, "pushed", { head });
const red = (seq) => occurrence("ci", seq, "red", { failed: 2, log: `failed at a${seq}` });
const changes = occurrence("reviewer", 1, "changes", { head: "a3", notes: "try again" });

function replay(data, events, state = first) {
  return events.map((event) => {
    const result = handle(data, state, event);
    state = result.state;
    return result;
  });
}
const sends = (results) =>
  results.map(({ actions }) =>
    actions.filter((action) => action._tag === "send").map((action) => action.fields.head),
  );
const actions = (results) =>
  results.map((result) =>
    result.actions
      .filter((action) => action._tag !== "note")
      .map((action) =>
        action._tag === "send" ? `${action.to}.${action.input}` : (action.ending ?? action._tag),
      ),
  );

// B1: a repeated occurrence is ignored, an equal new occurrence fires, but reversal loses a real occurrence.
const inOrder = sends(replay(land, [pushed(1), pushed(1), pushed(2, "a1")]));
const reversed = sends(replay(land, [pushed(2), pushed(1)]));
assert.deepEqual(
  [inOrder, reversed],
  [
    [["a1"], [], ["a1"]],
    [["a2"], []],
  ],
);
console.log("Previously: ordered, duplicate, equal new occurrence ->", JSON.stringify(inOrder));
console.log(
  "Previously: reversed occurrence 2 then 1 ->",
  JSON.stringify(reversed),
  "(occurrence 1 lost)",
);

// B3: the original checker accepted both orders of two incompatible endings on one event.
const endings = ["done", "stopped"].map((ending) => {
  const other = ending === "done" ? "stopped" : "done";
  const both = compile(
    source("both.fab").replace(
      /^@ci: green\s+-> done!$/m,
      `@ci: green -> ${ending}!\n@ci: green -> ${other}!`,
    ),
  );
  return actions(replay(both, [pushed(1), occurrence("ci", 1, "green", { sha: "a1" })]))[1];
});
assert.deepEqual(endings, [
  ["reviewer.check", "done"],
  ["reviewer.check", "stopped"],
]);
console.log("Previously: both endings, done first / stopped first ->", JSON.stringify(endings));

// F3: the CI red cap is exhausted, and the next red and a review change both wait.
const exhausted = replay(land, [red(1), red(2), red(3)]).at(-1).state;
const redFirst = actions(replay(land, [red(4), changes], exhausted));
const changesFirst = actions(replay(land, [changes, red(4)], exhausted));
assert.deepEqual(
  [redFirst, changesFirst],
  [
    [["stopped"], []],
    [["builder.fix"], ["builder.fix"]],
  ],
);
console.log(
  "Previously: exhausted red cap, red first / changes first ->",
  JSON.stringify([redFirst, changesFirst]),
);
console.log(
  "These are actual old reducer results with injected orders, not live runner or paid-work tests.",
);
