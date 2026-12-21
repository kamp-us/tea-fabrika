import assert from "node:assert/strict";
import test from "node:test";

import { declarations } from "./catalog.mjs";
import { compile } from "./compile.mjs";
import { run } from "./flow.mjs";
import { sources } from "./sources.mjs";

const syncPath = "/packs/fabrika/sync_tickets";
const providerRoom = "/packs/fabrika/tickets/providers";
const updates = [
  { id: "u1", ticket: 7 },
  { id: "u2", ticket: 8 },
  { id: "u3", ticket: 9 },
];
const receipt = { update: "u1", revision: 3 };
const answer = { question: "q3", choice: "approve" };

function host(providerReceipt = receipt) {
  const calls = [];
  const confirmed = [];
  const rejected = [];
  const pending = new Set(updates.map((update) => update.id));
  function invoke(call) {
    calls.push(call);
    if (call.name === "/packs/fabrika/tickets/pending_updates" && call.input === "start") {
      return updates.map((update) => ({ event: "pending", data: { update } }));
    }
    if (call.name.startsWith(providerRoom + "/") && call.input === "apply") {
      const update = call.data.update;
      switch (update.id) {
        case "u1":
          return { event: "synced", data: { update, receipt: providerReceipt } };
        case "u2":
          return { event: "failed", data: { update, why: "provider unavailable" } };
        case "u3":
          return { event: "answer", data: { answer } };
        default:
          throw new Error("Unexpected update");
      }
    }
    // This fixture stands for the sync log's check against the saved obligation.
    if (call.path === "tracker/log" && call.input === "confirm") {
      const { update, receipt: evidence } = call.data;
      if (pending.has(update.id) && evidence.update === update.id) {
        pending.delete(update.id);
        confirmed.push(update.id);
      } else {
        rejected.push(update.id);
      }
    }
  }
  return { calls, invoke, confirmed, rejected, pending };
}

test("the source's sync script requires a provider and routes every declared response", () => {
  const script = compile(syncPath, sources, declarations);
  assert.equal(script.name, syncPath);
  assert.deepEqual(Object.keys(script.roles), ["provider"]);
  assert.equal(script.edges["updates.pending"].to.name, "provider.apply");
  assert.equal(script.edges["provider.synced"].to.name, "log.confirm");
  assert.equal(script.edges["provider.failed"].to.name, "log.record_failure");
  assert.equal(script.edges["provider.answer"].to.name, "answers.check");
});

for (const provider of ["local", "github"]) {
  test("the project starts and binds exactly the " + provider + " provider", () => {
    const start =
      provider === "local"
        ? sources["/etc/start"]
        : sources["/etc/start"]
            .replace("providers use local", "providers use github")
            .replace("summon local as board", "summon github --repo kamp-us/tea-fabrika as board");
    const checked = compile("/etc/start", { ...sources, "/etc/start": start }, declarations);
    assert.equal(checked.steps.board.name, providerRoom + "/" + provider);
    assert.equal(checked.steps.tracker.name, syncPath);
    assert.equal(checked.steps.tracker.bindings.provider, "board");
    assert.equal(checked.steps.board.summon, true);
    assert.equal(checked.steps.tracker.summon, true);

    const { calls, invoke, confirmed, rejected } = host();
    const result = run(checked, {}, invoke, { declarations });
    assert.equal(result.ending, null);
    const starts = calls.filter(
      (call) => call.input === "start" && call.name.startsWith(providerRoom + "/"),
    );
    assert.equal(starts.length, 1);
    assert.equal(starts[0].path, "board");
    assert.equal(starts[0].name, providerRoom + "/" + provider);
    assert.deepEqual(starts[0].args, provider === "local" ? {} : { repo: "kamp-us/tea-fabrika" });

    const messages = calls
      .filter((call) => call.input !== "start")
      .map((call) => [call.path, call.input, call.data]);
    assert.deepEqual(messages, [
      ...updates.map((update) => ["board", "apply", { update }]),
      ["tracker/log", "confirm", { update: updates[0], receipt }],
      ["tracker/log", "record_failure", { update: updates[1], why: "provider unavailable" }],
      ["tracker/answers", "check", { answer }],
    ]);
    assert.deepEqual(confirmed, ["u1"]);
    assert.deepEqual(rejected, []);
  });
}

test("an unbound or incompatible provider does not silently select the board", () => {
  const missing = sources["/etc/start"].replace(" with { provider: @board }", "");
  const checked = compile("/etc/start", { ...sources, "/etc/start": missing }, declarations);
  const { calls, invoke } = host();
  assert.throws(() => run(checked, {}, invoke, { declarations }), /unknown actor provider/);
  assert.equal(
    calls.some((call) => call.input === "apply"),
    false,
  );

  const localPath = providerRoom + "/local";
  const local = declarations[localPath];
  const incompatible = { ...declarations, [localPath]: { ...local, inputs: {} } };
  assert.throws(
    () => compile("/etc/start", sources, incompatible),
    /Role provider is missing inputs.apply/,
  );
});

test("a receipt for another pending job cannot confirm the selected update", () => {
  const checked = compile("/etc/start", sources, declarations);
  const otherReceipt = { ...receipt, update: updates[1].id };
  const { calls, invoke, confirmed, rejected, pending } = host(otherReceipt);
  run(checked, {}, invoke, { declarations });
  const confirmation = calls.find(
    (call) => call.path === "tracker/log" && call.input === "confirm",
  );
  assert.deepEqual(confirmation.data, { update: updates[0], receipt: otherReceipt });
  assert.deepEqual(confirmed, []);
  assert.deepEqual(rejected, ["u1"]);
  assert.deepEqual([...pending], ["u1", "u2", "u3"]);
});
