import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { compile } from "../compile.ts";
import { programs, landArgs } from "./programs.ts";

const prefix =
  "from . use land\nland --ticket 7 --builder @forge --reviewer @scout as left\nland --ticket 8 --builder @forge --reviewer @scout as right\n@left: done -> done!\n@left: stopped -> stopped!\n@right: done -> done!\n@right: stopped -> stopped!\n";
const choices = ["", "left.fix", "left.memo", "right.fix", "right.memo"];
function checkInstances(sourceName, questionIds) {
  const source = readFileSync(new URL(sourceName + ".fab", import.meta.url), "utf8");
  const land = compile(
    "land",
    source +
      "\nfrom /packs/desk use journal\ninputs memo log.write\njournal --ticket $ticket as log\n@log: failed -> stopped!\n",
    programs,
    landArgs,
  );
  assert.deepEqual(land.diagnostics, []);
  const declarations = { ...programs, land: land.visible };
  let accepted = 0;
  let refused = 0;
  let logged = false;
  for (let i = 0; i < 5 ** 5; i++) {
    const inputs = Array.from({ length: 5 }, (_, j) => choices[Math.floor(i / 5 ** j) % 5]);
    const text =
      prefix +
      inputs
        .map((destination, j) =>
          destination ? "inputs reply" + j + " " + destination + " { notes: text" + j + " }" : "",
        )
        .join("\n");
    const result = JSON.parse(JSON.stringify(compile("both", text, declarations)));
    assert.equal(result.questions.length, 2 * questionIds.length);
    let missing = false;
    for (const instance of ["left", "right"]) {
      const questions = result.questions.filter((one) => one.id.startsWith(instance + "/"));
      assert.deepEqual(
        questions.map((q) => q.id),
        questionIds.map((id) => instance + "/" + id),
      );
      const routes = inputs.flatMap((destination, j) =>
        destination === instance + ".fix"
          ? [{ name: "reply" + j, field: "text" + j, hops: [instance + ".fix", "builder.fix"] }]
          : [],
      );
      for (const question of questions) {
        assert.deepEqual(
          question.routes.map((one) => ({
            name: one.name,
            field: Object.keys(one.fields)[0],
            hops: one.hops.map((hop) => hop.to + "." + hop.input),
          })),
          routes,
        );
        for (const route of question.routes) {
          const field = Object.keys(route.fields)[0];
          assert.deepEqual(route.fields[field], { kind: "text" });
          assert.deepEqual(route.hops[0].take, { notes: field });
          assert.deepEqual(route.hops[1].take, { notes: "notes" });
        }
      }
      if (!routes.length) missing = true;
    }
    assert.equal(result.visible.invalid, missing);
    assert.equal(result.diagnostics.length > 0, missing);
    if (missing) refused++;
    else {
      accepted++;
      if (!logged && inputs.includes("left.memo") && inputs.includes("right.memo")) {
        logged = true;
        console.log(
          "EXAMPLE",
          sourceName,
          JSON.stringify(inputs),
          JSON.stringify(
            result.questions.map((question) => ({
              id: question.id,
              routes: question.routes.map((route) => route.name),
            })),
          ),
        );
      }
    }
  }
  assert.equal(accepted, 1320);
  assert.equal(refused, 1805);
  console.log("TOTAL", sourceName, accepted, "accepted,", refused, "refused, 0 unexpected");
}

checkInstances("ask_first", ["e6"]);
checkInstances("explicit_after", ["e6:then"]);
checkInstances("ask_twice", ["e6", "e6:then"]);
checkInstances("ask_stop", ["e6"]);
