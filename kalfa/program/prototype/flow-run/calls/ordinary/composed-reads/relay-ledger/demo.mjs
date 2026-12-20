import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Effect } from "effect";
import { buildSchema, graphql, parse, validate } from "graphql";
import Relay from "relay-runtime";

import Land from "./src/__generated__/LandQuery.graphql.ts";
import Review from "./src/__generated__/Review_ticket.graphql.ts";
import { readTicket } from "./view.ts";

const sdl = readFileSync(new URL("./schema.graphql", import.meta.url), "utf8");
const schema = buildSchema(sdl);
const plan = parse(Land.params.text);
assert.deepEqual(validate(schema, plan), []);
const missing = buildSchema(sdl.replace(/decision:\s*String!/, ""));
const errors = validate(missing, plan);
assert.equal(errors.length, 1);
assert.match(errors[0].message, /Cannot query field "decision"/);
console.log("Without decision, the complete query fails validation before execution.");

const demo = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const reader = yield* RemoteLedger;
  const save = (id, type, body) =>
    ledger.append("demo/tickets/7", EntryId.make(id), { type, body });
  yield* save("file", "Filed", { title: "Fix the menu" });
  yield* save("push1", "HeadChanged", { head: "c5" });
  yield* save("review1", "ReviewSeen", { pullRequest: 41, head: "c5", decision: "APPROVED" });

  // Stand-in for an authorized read. The schema exposes no writes or arbitrary stream reads.
  let operations = 0;
  const network = Relay.Network.create(async (request, variables) => {
    operations++;
    const response = await graphql({
      schema,
      source: request.text,
      variableValues: variables,
      rootValue: {
        ticket: ({ number }) =>
          Effect.runPromise(readTicket(number).pipe(Effect.provideService(RemoteLedger, reader))),
      },
    });
    assert.equal(response.errors, undefined);
    return response;
  });
  const environment = new Relay.Environment({
    network,
    store: new Relay.Store(new Relay.RecordSource()),
  });
  const operation = Relay.createOperationDescriptor(Land, { number: 7 });
  const read = async () => {
    await new Promise((resolve, reject) =>
      environment.execute({ operation }).subscribe({ complete: resolve, error: reject }),
    );
    const parent = environment.lookup(operation.fragment);
    assert.equal(parent.isMissingData, false);
    const ticket = parent.data.ticket;
    assert.equal("review" in ticket, false);
    const selector = Relay.getSingularSelector(Review, ticket);
    assert.ok(selector);
    const child = environment.lookup(selector);
    assert.equal(child.isMissingData, false);
    const { title, revision } = ticket;
    const { review } = child.data;
    console.log(JSON.stringify({ land: { title, revision }, reviewer: { review } }));
    return { revision, review };
  };
  const before = yield* Effect.promise(read);
  assert.equal(operations, 1);
  assert.deepEqual(before, {
    revision: 3,
    review: { pullRequest: 41, head: "c5", decision: "APPROVED" },
  });
  yield* save("push2", "HeadChanged", { head: "c6" });
  yield* save("late", "ReviewSeen", { pullRequest: 41, head: "c5", decision: "APPROVED" });
  const after = yield* Effect.promise(read);
  assert.deepEqual(after, { revision: 5, review: null });
  assert.equal(operations, 2);
  console.log("Two explicit queries. A late review of c5 never approved c6.");
});
await Effect.runPromise(demo.pipe(Effect.provide(Memory.layer())));
