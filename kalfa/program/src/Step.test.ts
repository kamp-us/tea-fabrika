// D1 to D8: a step's delivery id and metadata, as each step reads them with `Program.Step`, from plain values and from deliveries. They run in memory
// on every pull request: the only journal is memory, and no law starts anything real. Every drawn run applies every class the plan names (see
// `Step.test-support.ts`), so no run can pass on less.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Schema } from "effect";

import { Program } from "./index.ts";
import { tracing } from "./laws/support.test-support.ts";
import {
  badDelivery,
  badIds,
  badMetadataDelivery,
  badMetadatas,
  byteDraws,
  defectMessage,
  deliveredDraws,
  deliveredFeeds,
  died,
  type Fed,
  type Feed,
  feed,
  feedLabelled,
  feedTwo,
  folded,
  goodIds,
  knownCrypto,
  mixedDraws,
  mixedFeeds,
  plainDraws,
  plainFeeds,
  ran,
  type Read,
  SEED,
  shared,
  Tap,
  Torn,
  uuidFrom,
  valueOf,
} from "./Step.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const isId = Schema.is(Program.DeliveryId);

/** Whether every id in the list differs from every other. */
const distinct = (ids: ReadonlyArray<string>): boolean => new Set(ids).size === ids.length;

/**
 * What each step read, checked against what was fed: a delivery's own id, `===`, and its own metadata object, every slot kept, `__proto__` among them as
 * an own key; for a plain value or a delivery with no id, a new id of the right shape, which no other step of the run read.
 */
const readsMatch = (feeds: ReadonlyArray<Feed>, reads: ReadonlyArray<Read>, label: string) => {
  const running = ran(feeds);

  expect(
    reads.map((read) => read.n),
    `${label}: each step that ran read Program.Step once, in order`,
  ).toEqual(running.map((one) => one.tap.n));

  const given = new Set(running.flatMap((one) => (one.kind === "delivered" ? [one.id] : [])));
  const made: Array<string> = [];

  for (const [index, one] of running.entries()) {
    const read = reads[index];

    expect(read, `${label}: step ${index} read Program.Step`).toBeDefined();

    if (read === undefined) {
      continue;
    }

    expect(isId(read.id), `${label}: step ${index}'s id is a delivery id`).toBe(true);

    if (one.kind === "delivered") {
      expect(read.id, `${label}: step ${index} reads the id handed in`).toBe(one.id);
    } else {
      made.push(read.id);
      expect(given.has(read.id), `${label}: step ${index}'s new id is no id handed in`).toBe(false);
    }

    if (one.kind === "plain") {
      expect(
        Reflect.ownKeys(read.metadata),
        `${label}: step ${index}'s metadata has no slot`,
      ).toEqual([]);
    } else {
      expect(read.metadata, `${label}: step ${index} reads the metadata object handed in`).toBe(
        one.metadata,
      );
      expect(
        Reflect.ownKeys(read.metadata),
        `${label}: step ${index}'s metadata keeps every slot`,
      ).toEqual(Reflect.ownKeys(one.metadata));
    }
  }

  expect(distinct(made), `${label}: every new id differs from every other`).toBe(true);
};

// D1. Plant: mint a fixed id, and (a) is red; mint a counter per process (`"1"`, `"2"`), and (b) is red; mint `String(Date.now())`, and (a) is red within
// one run; give a plain value `metadata: undefined`, and the no-slot line is red; mint from one counter for the whole module, and (h) is red; mint with
// the global crypto and not the `WebCrypto` reference, and (h) is red.
it.effect.prop(
  "D1 property: a plain message gets a new id and no metadata: each step reads Program.Step once, its id is a delivery id and its metadata has no slot, and every id in the run differs from every other, across two processes of one program too; and each new id, for a plain value or a delivery with no id, is the UUID made from the random bytes of the WebCrypto the app provides",
  { size: plainDraws, other: plainDraws, chunks: byteDraws },
  ({ size, other, chunks }) =>
    Effect.gen(function* () {
      const feeds = plainFeeds(size);
      const alone = yield* feed(feeds.map(valueOf));

      readsMatch(feeds, alone.reads, "(a)");
      expect(Exit.isSuccess(alone.exit), "(a): the stream ends well").toBe(true);

      const second = plainFeeds(other, size);
      const [first, next] = yield* feedTwo(
        feeds.map((one) => one.tap),
        second.map((one) => one.tap),
      );

      readsMatch(feeds, first.reads, "(b) first");
      readsMatch(second, next.reads, "(b) second");
      expect(
        distinct([...first.reads, ...next.reads].map((read) => read.id)),
        "(b): no id of one process is an id of the other",
      ).toBe(true);

      // (h) Plain values and deliveries with no id, in turn, under a WebCrypto whose random bytes the law knows.
      const known = chunks.map((_, n): Feed =>
        n % 2 === 0
          ? { kind: "plain", tap: Tap.make({ n, ending: "ok" }) }
          : { kind: "unnamed", tap: Tap.make({ n, ending: "ok" }), metadata: {} },
      );
      const minted = yield* feed(known.map(valueOf), { init: false, crypto: knownCrypto(chunks) });

      expect(
        minted.reads.map((read) => read.id),
        "(h): each new id is the UUID of the next random bytes",
      ).toEqual(chunks.map(uuidFrom));
    }),
  check(100),
);

// D2. Plant: mint even when an id is given, and (c) is red; copy the metadata with `Object.assign({}, m)`, and (d) is red (another object, and its
// `__proto__` slot is lost); drop the `program` slot, as if the core took its own, and (d) is red.
it.effect.prop(
  "D2 property: a delivery is carried untouched: for every drawn id, the edges among them, and every drawn metadata record, the step reads the exact id handed in and the same metadata object, every slot kept, __proto__ as an own key",
  { draw: deliveredDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const feeds = deliveredFeeds(draw);
      const fed = yield* feed(feeds.map(valueOf));

      readsMatch(feeds, fed.reads, "(c), (d)");
      expect(
        fed.reads.some((read) => Object.hasOwn(read.metadata, "__proto__")),
        "a __proto__ slot reached a step as an own key",
      ).toBe(true);
      expect(fed.outputs, "the outputs are the plain fold's").toEqual(folded(feeds));
    }),
  check(100),
);

// D3. Plant: keep the last delivery in a variable and give it to the next plain value, and the plain-after-delivery class is red; drop a message whose
// id was seen, and the id handed twice is red; provide the delivery one step late, and the first delivery is red.
it.effect.prop(
  "D3 property: each step sees its own delivery: in every drawn mixed stream, the k-th step reads the k-th value's id and metadata, a plain value after a delivery gets a new id and no slot, a delivery with no id gets a new id and its own metadata, an id handed twice runs two steps that each read it, and the outputs are the plain fold of the same messages",
  { draw: mixedDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const feeds = mixedFeeds(draw, false);
      const fed = yield* feed(feeds.map(valueOf));

      readsMatch(feeds, fed.reads, "(e)");
      expect(fed.outputs, "(e): the outputs are the plain fold's").toEqual(folded(feeds));
      expect(Exit.isSuccess(fed.exit), "(e): the stream ends well").toBe(true);
    }),
  check(100),
);

/** The reports a run should hear: one per typed error, before any step dies, each in that step's own `Program.Step`. */
const reportsMatch = (feeds: ReadonlyArray<Feed>, fed: Fed, label: string) => {
  const failed = ran(feeds).flatMap((one, index) =>
    one.tap.ending === "fail" ? [{ one, index }] : [],
  );

  expect(
    fed.heard.map((heard) => heard.torn),
    `${label}: each typed error is reported once, in order, and a defect is not`,
  ).toEqual(failed.map(({ one }) => [one.tap.n]));

  for (const [index, heard] of fed.heard.entries()) {
    const read = fed.reads[failed[index]?.index ?? -1];
    const step = Option.getOrUndefined(heard.step);

    expect(step?.id, `${label}: report ${index} is in its failed step's Program.Step: its id`).toBe(
      read?.id,
    );
    expect(
      step?.metadata,
      `${label}: report ${index} is in its failed step's Program.Step: its metadata`,
    ).toBe(read?.metadata);
  }
};

// D4. Plant: report outside the provided `Step`, and the reporter reads none; provide the step before it (the previous step's), and the id line is red.
it.effect.prop(
  "D4 property: a typed error is reported with its own step: in every drawn mixed stream with failing steps, each typed error reaches the reporter once, with the failed step's own id and metadata in the reporting fiber's context, the next step reads its own, and a dying step ends the stream with nothing reported for it",
  { draw: mixedDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const feeds = mixedFeeds(draw, true);
      const fed = yield* feed(feeds.map(valueOf));

      readsMatch(feeds, fed.reads, "(f)");
      reportsMatch(feeds, fed, "(f)");
      expect(fed.outputs, "(f): the outputs are the plain fold's").toEqual(folded(feeds));
      expect(died(fed.exit), "(f): the stream ends on a defect exactly when a step dies").toBe(
        feeds.some((one) => one.tap.ending === "die"),
      );
    }),
  check(100),
);

/** The typed errors a refusal holds. */
const errorsOf = (cause: Cause.Cause<unknown>): ReadonlyArray<unknown> =>
  cause.reasons.flatMap((reason) => (Cause.isFailReason(reason) ? [reason.error] : []));

// D5. Plant: label each output with the previous step's id, and the answers line is red; emit a label for a failed step, and the count is red; leave a
// failed step off the labelled stream, and the refusal lines are red; refuse only an error object not seen before, and (s) is red.
it.effect.prop(
  "D5 property: each output and each refusal says which step it answers: in every drawn mixed stream with failing steps, the package's labelled stream gives, in order, one shown entry per step that ended well with its value and one refused entry per step that failed typed with its Cause, each with that step's own id, nothing for a step that dies, and the public stream gives the shown values alone; two deliveries that fail with one shared error object are both refused",
  { draw: mixedDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const feeds = mixedFeeds(draw, true);
      const values = feeds.map(valueOf);
      const inside = yield* feedLabelled(values);
      const outside = yield* feed(values);
      const answered = ran(feeds).flatMap((one, index) =>
        one.tap.ending === "die" ? [] : [{ one, index }],
      );
      const shown = inside.shown.flatMap((one) => (one._tag === "shown" ? [one] : []));

      expect(
        inside.shown.map((one) => [one._tag, one.answers]),
        "one entry per step that did not die, in order, shown or refused, each with its own step's id",
      ).toEqual(
        answered.map(({ one, index }) => [
          one.tap.ending === "ok" ? "shown" : "refused",
          inside.reads[index]?.id,
        ]),
      );
      expect(
        shown.map((one) => one.value),
        "the shown values are the plain fold's",
      ).toEqual(folded(feeds));
      expect(
        inside.shown.flatMap((one) =>
          one._tag === "refused"
            ? [errorsOf(one.cause).map((error) => Schema.is(Torn)(error) && error.n)]
            : [],
        ),
        "each refusal holds its own step's typed error",
      ).toEqual(answered.flatMap(({ one }) => (one.tap.ending === "fail" ? [[one.tap.n]] : [])));
      expect(outside.outputs, "the public stream gives the shown values").toEqual(
        shown.map((one) => one.value),
      );

      // (s) Two deliveries whose steps fail with one shared error object: the second is refused too.
      const ids = [
        Program.DeliveryId.make(`${draw.id}-1`),
        Program.DeliveryId.make(`${draw.twice}-2`),
      ];
      const same = yield* feedLabelled(
        ids.map((id, n) =>
          Program.deliver(Tap.make({ n, ending: "same" }), { id, metadata: draw.first }),
        ),
      );

      expect(
        same.shown.map((one) => [one._tag, one.answers]),
        "(s): both are refused, each with its own id",
      ).toEqual(ids.map((id) => ["refused", id]));
      expect(
        same.shown.map((one) => (one._tag === "refused" ? errorsOf(one.cause) : [])),
        "(s): each refusal holds the one shared error",
      ).toEqual([[shared], [shared]]);
    }),
  check(100),
);

const DEFECT = "program taps: a delivery id must be 1 to 255 letters, digits, -, _, . or :";

const METADATA_DEFECT = "program taps: a delivery's metadata must be a record of JSON values";

// D6. Plant: skip the check, and the step runs; copy the pattern with `/` allowed, and `a/b` is red; with `{0,255}`, and `""` is red; take the machine's
// metadata check out (`Schema.Unknown`), and the metadata lines are red; give either check Effect's own failure, and its defect line is red.
it.effect.prop(
  "D6 property: a bad delivery ends the process: for every drawn bad id and every metadata that is no JSON record, sent past the types between good messages, the good steps before it run and show, then the stream ends on a defect that names what was wrong, the id or the metadata, and no step runs for it or after it",
  { bad: badIds, metadatas: badMetadatas, draw: mixedDraws },
  ({ bad, metadatas, draw }) =>
    Effect.gen(function* () {
      const before = mixedFeeds(draw, false);
      const tap = Tap.make({ n: before.length, ending: "ok" });
      const after = Tap.make({ n: before.length + 1, ending: "ok" });
      const cases = [
        ...bad.map((id) => ({
          label: `id ${String(id)}`,
          delivery: badDelivery(tap, id),
          defect: DEFECT,
        })),
        ...metadatas.map((metadata, index) => ({
          label: `metadata ${index}`,
          delivery: badMetadataDelivery(tap, metadata),
          defect: METADATA_DEFECT,
        })),
      ];

      for (const { label, delivery, defect } of cases) {
        const fed = yield* feed([...before.map(valueOf), delivery, after]);

        expect(
          fed.reads.map((read) => read.n),
          `${label}: the steps before it ran, and none after`,
        ).toEqual(before.map((one) => one.tap.n));
        expect(fed.outputs, `${label}: the steps before it showed`).toEqual(folded(before));
        expect(died(fed.exit), `${label}: the stream ends on a defect`).toBe(true);
        expect(defectMessage(fed.exit), `${label}: the defect names what was wrong`).toBe(defect);
      }
    }),
  check(100),
);

// D7. Plant: `{1,256}`, and the 256 case is red; drop `:` from the alphabet, and the child id is red.
it.prop(
  "D7 property: a delivery id's shape: DeliveryId takes every drawn good id, the edges among them, and refuses every drawn bad one",
  { good: goodIds, bad: badIds },
  ({ good, bad }) => {
    expect(
      good.filter((id) => !isId(id)),
      "every good id is a delivery id",
    ).toEqual([]);
    expect(
      bad.filter((id) => isId(id)),
      "no bad id is",
    ).toEqual([]);
  },
  check(100),
);

// D8. Plant: put the id on `program.run` instead, and the step line is red; add the metadata as an attribute, and the slot line is red; set the id on
// init's span, and the init line is red.
it.effect.prop(
  "D8 property: the span: each program.step span carries kalfa.program.delivery, its step's own id, plain or delivered; program.init, program.outputs and the state calls carry none; and no attribute of any span holds metadata",
  { draw: mixedDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const feeds = mixedFeeds(draw, true);
      const made = tracing();
      const fed = yield* feed(feeds.map(valueOf), { init: true }).pipe(
        Effect.withTracer(made.tracer),
      );
      const spans = made.spans().filter((span) => span.name.startsWith("program."));
      const steps = spans.filter((span) => span.name === "program.step");

      expect(
        steps.map((span) => span.attributes.get("kalfa.program.delivery")),
        "each step span carries its own step's id",
      ).toEqual(fed.reads.map((read) => read.id));
      expect(
        spans.filter((span) => span.name === "program.init").length,
        "the init ran in its span",
      ).toBe(1);

      for (const span of spans.filter((one) => one.name !== "program.step")) {
        expect(span.attributes.has("kalfa.program.delivery"), `${span.name}: no delivery id`).toBe(
          false,
        );
      }

      const words: ReadonlyMap<string, ReadonlySet<string>> = new Map([
        ["kalfa.program.name", new Set(["taps"])],
        ["kalfa.program.state", new Set(["count", "last"])],
      ]);

      for (const span of spans) {
        expect(
          [...span.attributes.keys()].filter(
            (key) => !words.has(key) && key !== "kalfa.program.delivery",
          ),
          `${span.name}: no attribute but the name, the state and the delivery id`,
        ).toEqual([]);
        expect(
          [...span.attributes.entries()].filter(([key, value]) => {
            const known = words.get(key);

            return known !== undefined && !(typeof value === "string" && known.has(value));
          }),
          `${span.name}: the name and the state hold only the program's and the states' names`,
        ).toEqual([]);
      }
    }),
  check(100),
);
