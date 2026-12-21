import assert from "node:assert/strict";
import test from "node:test";

import { compile } from "./compile.mjs";

function native(parts = {}) {
  return {
    args: {},
    inputs: {},
    events: {},
    outputs: {},
    roles: {},
    powers: [],
    settings: {},
    ...parts,
  };
}

const producer = native({
  args: { item: "number" },
  events: { sent: { value: "text" }, retry: { notes: "text" } },
});
const consumer = native({
  inputs: { take: { value: "text" }, fix: { notes: "text" } },
  outputs: { completed: { value: "text" } },
});
const declarations = {
  "/p/producer": producer,
  "/p/consumer": consumer,
  "@config": native({ settings: { item: "number" } }),
};
const inner = `from . use producer, consumer
use @config
args --item producer.item = @config.item
inputs fix sink.fix
outputs done { value }
        stopped {}
producer --item $item as source
consumer as sink
@source: sent -> @sink.take
@source: retry -> @sink.fix max 2 per @source: sent
                   then -> ? -> @sink.fix
@sink: completed -> done!
`;
// Keep endings complete without adding a route that could end a pending question.
const main = inner.replace("        stopped {}\n", "");

test("compile relative imports, default references, forwarding and multiline caps", () => {
  const checked = compile("/p/main", { "/p/main": main }, declarations);
  assert.equal(checked.args.item, "number");
  assert.equal(checked.defaults.item, "@config.item");
  assert.equal(checked.forwards.fix, "sink.fix");
  assert.equal(checked.steps.source.name, "/p/producer");
  assert.equal(checked.outputs.done.value, "text");
  assert.deepEqual(checked.edges["source.retry"].cap, {
    count: 2,
    refill: "source.sent",
    otherwise: { kind: "question", name: "sink.fix", map: null },
  });
});

test("the fallback checks input fields and reports its file and source line", () => {
  const bad = main.replace("then -> ? -> @sink.fix", "then -> @sink.take { value: absent }");
  assert.throws(
    () => compile("/p/main", { "/p/main": bad }, declarations),
    /\/p\/main:10: Unknown source field absent/,
  );
});

test("no partial script on drift, undeclared endings, or missing event coverage", () => {
  const sources = { "/p/main": main };
  assert.throws(
    () =>
      compile("/p/main", sources, {
        ...declarations,
        "/p/consumer": native({
          ...consumer,
          inputs: { ...consumer.inputs, take: { value: "number" } },
        }),
      }),
    /needs number, got text/,
  );
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": main.replace("done!", "missing!"),
        },
        declarations,
      ),
    /Undeclared ending missing/,
  );
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": main.replace("@source: sent -> @sink.take\n", ""),
        },
        declarations,
      ),
    /Unhandled event @source: sent/,
  );
});

test("called scripts must preserve the public question path", () => {
  const caller = `from . use main
inputs answer child.fix
outputs done { value }
main as child
@child: done -> done!
`;
  const sources = { "/p/main": main, "/p/caller": caller };
  assert.equal(compile("/p/caller", sources, declarations).forwards.answer, "child.fix");
  assert.throws(
    () =>
      compile(
        "/p/caller",
        {
          ...sources,
          "/p/caller": caller.replace("inputs answer child.fix\n", ""),
        },
        declarations,
      ),
    /No public input answers @child.fix/,
  );
});

test("a caller can bind a compatible role but an incompatible explicit choice fails", () => {
  const role = native({ inputs: { apply: { value: "text" } } });
  const sources = {
    "/p/sync": `from . use producer
use @provider
producer --item 7 as updates
@updates: sent -> @provider.apply
@updates: retry -> notice
`,
    "/p/start": `from . use sync, board
summon board as local
summon sync with { provider: @local } as tracker
@tracker: notice -> notice
`,
  };
  const contracts = { ...declarations, "@provider": role, "/p/board": role };
  assert.equal(compile("/p/start", sources, contracts).steps.tracker.bindings.provider, "local");
  assert.throws(
    () =>
      compile("/p/start", sources, {
        ...contracts,
        "/p/board": native({ inputs: { apply: { value: "number" } } }),
      }),
    /requires text/,
  );
});

test("malformed literal arguments, duplicate import and undeclared setting fail", () => {
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": main.replace("producer --item $item", "producer --item nope"),
        },
        declarations,
      ),
    /Expected number, got nope/,
  );
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": main.replace("use @config", "from . use producer\nuse @config"),
        },
        declarations,
      ),
    /Already declared producer/,
  );
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": main.replace("use @config\n", ""),
        },
        declarations,
      ),
    /Declare use @config/,
  );
});

test("a cap cannot refill itself through an automatic pair", () => {
  const declarations = {
    "/p/worker": native({ inputs: { run: {} }, events: { finished: {} } }),
  };
  const body = `from . use worker
outputs done {}
worker as a
worker as b
@a: finished -> @b.run max 1 per @b: finished then -> done!
@b: finished -> @a.run
`;
  assert.throws(
    () => compile("/p/main", { "/p/main": body }, declarations),
    /Cap can refill its own automatic loop/,
  );
  const checked = compile(
    "/p/main",
    {
      "/p/main": body.replace(" per @b: finished", ""),
    },
    declarations,
  );
  assert.equal(checked.edges["a.finished"].cap.refill, null);
});

test("every mounted script checks, and nested callers inherit native requirements", async () => {
  const { declarations } = await import("./catalog.mjs");
  const { sources } = await import("./sources.mjs");
  for (const name of Object.keys(sources))
    assert.equal(compile(name, sources, declarations).name, name);
  const caller = compile("/etc/try_once", sources, declarations);
  assert.deepEqual(Object.keys(caller.roles).sort(), ["changes", "config"]);
  assert.equal(caller.steps.builder.child.roles.changes.inputs.watch.maxAge, "duration");
  assert.equal(caller.steps.builder.child.defaults.reviewMaxAge, "@config.reviewMaxAge");
});

test("landing refuses drift in the native CI contract and fallback field mapping", async () => {
  const { declarations } = await import("./catalog.mjs");
  const { sources } = await import("./sources.mjs");
  const land = "/packs/fabrika/land";
  const ci = "/packs/fabrika/ci";
  const changed = {
    ...declarations,
    [ci]: {
      ...declarations[ci],
      events: { ...declarations[ci].events, passed: { commit: "ticket" } },
    },
  };
  assert.throws(
    () => compile(land, sources, changed),
    /reviewer.check.commit needs commit, got ticket/,
  );
  assert.throws(
    () =>
      compile(
        land,
        {
          ...sources,
          [land]: sources[land].replace(
            "then -> ? -> @builder.fix",
            "then -> @builder.fix { notes: missing }",
          ),
        },
        declarations,
      ),
    /Unknown source field missing/,
  );
  assert.throws(
    () =>
      compile(
        land,
        {
          ...sources,
          [land]: sources[land].replace("max 1 then -> stopped!", "max 1"),
        },
        declarations,
      ),
    /Expected then/,
  );
  const finish = "/packs/fabrika/work/finish_change";
  assert.throws(
    () =>
      compile(
        land,
        {
          ...sources,
          [finish]: sources[finish].replace(
            /@ci: unchecked\s+-> @ci\.check max 1 per @merger: replaced\s+then -> stopped!/,
            "@ci: unchecked -> @ci.check",
          ),
        },
        declarations,
      ),
    /Uncapped automatic loop/,
  );
});

test("project startup cannot silently replace the selected provider with a listener", async () => {
  const { declarations } = await import("./catalog.mjs");
  const { sources } = await import("./sources.mjs");
  const startup = "/etc/start";
  const checked = compile(startup, sources, declarations);
  assert.equal(checked.steps.tracker.bindings.provider, "board");
  assert.throws(
    () =>
      compile(
        startup,
        {
          ...sources,
          [startup]: sources[startup].replace("provider: @board", "provider: @changes"),
        },
        declarations,
      ),
    /Role provider is missing inputs.apply/,
  );
});

test("the shared builder cannot route an unchecked worktree straight to publication", async () => {
  const { declarations } = await import("./catalog.mjs");
  const { sources } = await import("./sources.mjs");
  const builder = "/packs/fabrika/work/build_change";
  const bypass = sources[builder].replace(
    "@verifier.check",
    "@publisher.submit { checked: worktree }",
  );
  assert.throws(
    () => compile("/packs/fabrika/land", { ...sources, [builder]: bypass }, declarations),
    /needs verified worktree, got worktree/,
  );
  const final = sources[builder].replace("-> pushed", "-> pushed!");
  assert.throws(
    () => compile("/etc/try_once", { ...sources, [builder]: final }, declarations),
    /Undeclared ending pushed/,
  );
});

test("a separate bounded event cannot keep replenishing a capped retry", () => {
  const declarations = {
    "/p/builder": native({ inputs: { fix: {} }, events: { pushed: {} } }),
    "/p/checker": native({
      inputs: { check: {} },
      events: { failed: {}, changes: {}, passed: {} },
    }),
  };
  const body = `from . use builder, checker
inputs fix builder.fix
outputs done {}
        stopped {}
builder as builder
checker as checks
@builder: pushed -> @checks.check
@checks: failed -> @builder.fix max 3 per @checks: changes then -> stopped!
@checks: changes -> @builder.fix max 2 then -> ? -> @builder.fix
@checks: passed -> done!
`;
  const checked = compile("/p/main", { "/p/main": body }, declarations);
  assert.equal(checked.edges["checks.failed"].cap.refill, "checks.changes");
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": body.replace(
            "max 2 then -> ? -> @builder.fix",
            "max 2 per @checks: failed then -> ? -> @builder.fix",
          ),
        },
        declarations,
      ),
    /Cap can refill its own automatic loop/,
  );
  assert.throws(
    () =>
      compile(
        "/p/main",
        {
          "/p/main": body.replace("per @checks: changes", "per @checks: failed"),
        },
        declarations,
      ),
    /Cap can refill its own automatic loop/,
  );
});

test("co-emitted ordinary refill events cannot hide an endless retry", () => {
  const declarations = {
    "/p/builder": native({ inputs: { fix: {} }, events: { pushed: {} } }),
    "/p/checker": native({ inputs: { check: {} }, events: { failed: {}, changed: {} } }),
  };
  const body = `from . use builder, checker
outputs stopped {}
builder as builder
checker as checks
@builder: pushed -> @checks.check
@checks: failed -> @builder.fix max 1 per @checks: changed then -> stopped!
@checks: changed -> changed
`;
  assert.throws(
    () => compile("/p/main", { "/p/main": body }, declarations),
    /Cap can refill its own automatic loop/,
  );
});

test("combined routing across a shared process requires its own cycle proof", () => {
  const provider = native({ inputs: { apply: {} }, events: { synced: {} } });
  const declarations = {
    "@provider": provider,
    "/p/provider": provider,
    "/p/worker": native({ inputs: { run: {} }, events: { pending: {} } }),
  };
  const sources = {
    "/p/child": `from . use worker
use @provider
inputs run worker.run
worker as worker
@worker: pending -> @provider.apply
@provider: synced -> synced
`,
    "/p/main": `from . use provider, child
provider as board
child with { provider: @board } as child
@board: synced -> @child.run
@child: synced -> synced
`,
  };
  assert.throws(
    () => compile("/p/main", sources, declarations),
    /Shared automatic routing through @board needs a combined process check/,
  );
});

test("startup cannot hide a disconnected fix from either builder caller", async () => {
  const { declarations } = await import("./catalog.mjs");
  const { sources } = await import("./sources.mjs");
  const { checkBuilders, possible } = await import("./routes.mjs");
  const worker = "/packs/fabrika/work/build_change";
  const builder = compile("/packs/fabrika/build", sources, declarations);
  const route = possible(builder, "fix", declarations);
  assert.deepEqual(route.events, ["pushed", "stuck"]);
  assert.deepEqual(
    route.unverified,
    ["edit", "push", "verify"].map((name) => "/packs/fabrika/work/" + name),
  );
  for (const reportsFailure of [true, false]) {
    const withRecorder = {
      ...declarations,
      "/packs/fabrika/work/record": native({
        inputs: { note: { notes: "text" } },
        events: reportsFailure ? { failed: { why: "text" } } : {},
      }),
    };
    const broken =
      sources[worker]
        .replace("use edit,", "use record, edit,")
        .replace("fix editor.fix", "fix recorder.note")
        .replace("verify as verifier", "verify as verifier\nrecord as recorder") +
      (reportsFailure ? "@recorder: failed -> stuck\n" : "");
    for (const name of ["/packs/fabrika/land", "/etc/try_once"]) {
      const checked = compile(name, { ...sources, [worker]: broken }, withRecorder);
      assert.throws(() => checkBuilders(checked, withRecorder), /no route from fix/);
      checkBuilders(compile(name, sources, declarations), declarations);
    }
  }
});

test("a script and a TypeScript entry cannot silently share a name in the same room", async () => {
  const { declarations } = await import("./catalog.mjs");
  const { sources } = await import("./sources.mjs");
  assert.throws(
    () => compile("/packs/fabrika/land", { ...sources, "/packs/fabrika/ci": "" }, declarations),
    /Multiple program entries/,
  );
});
