import assert from "node:assert/strict";
import test from "node:test";

import { inspect } from "./inspect.mjs";

const native = (parts = {}) => ({
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  roles: {},
  powers: [],
  settings: {},
  ...parts,
});
const settings = native({ settings: { reviewMaxAge: "duration" } });
const changes = native({ inputs: { watch: { commit: "commit" } } });
const sources = {
  "/p/land": `from . use config, build
use @config
args --age build.age = @config.reviewMaxAge
config as secondary
build --age $age with { config: @secondary } as trial
build --age $age as normal
`,
  "/p/build": `from . use push
use @config
args --age push.age = @config.reviewMaxAge
push --age $age as worker
`,
  "/p/other": `from /other use push
args --age push.age = 5min
push --age $age as worker
`,
};
const declarations = {
  "@config": settings,
  "/p/config": settings,
  "/p/push": native({ args: { age: "duration" }, roles: { changes }, powers: ["write branch"] }),
  "/other/push": native({ args: { age: "duration" }, powers: ["check commit"] }),
};

test("help reflects arguments/defaults and inherited roles; deps retains each qualified call and explicit binding", () => {
  const result = inspect("/p/land", sources, declarations);
  assert.deepEqual(result.help.arguments, [
    { name: "age", type: "duration", optional: true, default: "@config.reviewMaxAge" },
  ]);
  assert.deepEqual(result.help.roles, ["config", "changes"]);
  assert.deepEqual(
    result.deps.requirements.map(({ path, role, selected }) => ({ path, role, selected })),
    [
      { path: ["/p/land"], role: "config", selected: { kind: "project", role: "config" } },
      {
        path: ["/p/land", "trial"],
        role: "config",
        selected: { kind: "step", path: ["/p/land", "secondary"], program: "/p/config" },
      },
      {
        path: ["/p/land", "trial", "worker"],
        role: "changes",
        selected: { kind: "project", role: "changes" },
      },
      {
        path: ["/p/land", "normal"],
        role: "config",
        selected: { kind: "project", role: "config" },
      },
      {
        path: ["/p/land", "normal", "worker"],
        role: "changes",
        selected: { kind: "project", role: "changes" },
      },
    ],
  );
  assert.equal(
    result.deps.steps.find((step) => step.path.join("/") === "/p/land/trial/worker").program,
    "/p/push",
  );
  assert.deepEqual(result.deps.requirements.at(-1).operations.inputs.watch, { commit: "commit" });
  result.deps.requirements.at(-1).operations.inputs.watch.commit = "number";
  assert.deepEqual(changes.inputs.watch, { commit: "commit" });
});

test("reinspection fails when a role or its supplied schema goes missing", () => {
  inspect("/p/land", sources, declarations);
  const missing = { ...declarations };
  delete missing["@config"];
  assert.throws(() => inspect("/p/land", sources, missing), /Unknown actor contract @config/);
  assert.throws(
    () =>
      inspect("/p/land", sources, {
        ...declarations,
        "/p/config": native({ settings: { reviewMaxAge: "text" } }),
      }),
    /missing setting reviewMaxAge of type duration/,
  );
  assert.throws(
    () =>
      inspect("/p/land", sources, {
        ...declarations,
        "/p/push": native({ args: { age: "number" }, roles: { changes } }),
      }),
    /Setting @config.reviewMaxAge does not supply number/,
  );
});

test("the same local alias can mean another program and power; inspecting captures only declared metadata", () => {
  const other = inspect("/p/other", sources, declarations);
  const worker = other.deps.steps[1];
  assert.deepEqual(worker.path, ["/p/other", "worker"]);
  assert.equal(worker.program, "/other/push");
  assert.deepEqual(worker.requiredPowers, ["check commit"]);
  assert.deepEqual(other.help.requiredPowers, ["check commit"]);
  assert.deepEqual(other.help.arguments, [
    { name: "age", type: "duration", optional: true, default: "5min" },
  ]);
  const metadata = { ...declarations["/other/push"], grants: ["write branch"] };
  Object.defineProperty(metadata, "handler", {
    get: () => assert.fail("Inspection read a handler"),
  });
  const inspected = inspect("/p/other", sources, { ...declarations, "/other/push": metadata });
  assert.deepEqual(inspected, other);
  assert.doesNotMatch(JSON.stringify(inspected), /grants|write branch/);
  assert.deepEqual(metadata.grants, ["write branch"]);
});
