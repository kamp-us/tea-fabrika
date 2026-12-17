// S16 to S23, a far follow on the Ledger object's class (ticket 3224): the object's gateway, built as the class builds it, on Transport's stand-in Durable
// Object over the stand-in storage. A follow is one saved row and nothing running; after each write the object reads what each row is behind and pushes it
// as `Line`s to the row's connection, by its id. A client follows through the command's half, or by hand with frames. They run in Node on every pull
// request, on the live clock, since a follow that never gives is what most of them look for. The U suite runs through a connection in
// `Connections.test.ts` (S5).
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Stream,
  type Tracer,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import { type Entry, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { followRaw, gather, gatherUntil, startsWithin } from "../Follow.test-support.ts";
import {
  BAD_AFTERS,
  between,
  bodies,
  bodyTexture,
  NAME_CHARS,
  refusedStreams,
  send,
  shapeTexture,
  textBetween,
  watching,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import { channel } from "./Channel.test-support.ts";
import {
  connected,
  connectionRows,
  rawSignedIn,
  type RawClient,
  signedIn,
  soon,
  testSignIn,
} from "./Connections.test-support.ts";
import { type StandIn, standInScoped } from "./Storage.test-support.ts";
import { stub } from "./Stub.ts";

/** The runs of the drawn laws here. */
/** A word for names, streams and ids. */
const word = textBetween(NAME_CHARS, 1, 10);

/** How long a law waits for a follow that must give: one that never gives runs past it and fails the law. */
const NO_HANG = "2 seconds";

/** Whether a switch is on for this push: on for the next `n` pushes, counted down as each one asks. */
const countDown =
  (switches: { failing: number; dropping: number }, key: "failing" | "dropping") => () => {
    if (switches[key] === 0) {
      return false;
    }

    switches[key] -= 1;

    return true;
  };

/**
 * A new object over a new stand-in, with the test sign-in and two switches, for the scope: `failing` fails the next pushes, and `dropping` drops them,
 * sending nothing and succeeding, as the real gateway drops a send the platform threw on.
 */
const fresh = Effect.gen(function* () {
  const standIn = yield* standInScoped();
  const made = testSignIn();
  const switches = { failing: 0, dropping: 0 };
  const object = yield* connected(standIn, made.signIn, {
    pushFails: countDown(switches, "failing"),
    pushDrops: countDown(switches, "dropping"),
  });

  return { standIn, switches, ...made, ...object };
});

/** The follow rows of the stand-in, as a law reads them: written here, not taken from the product. */
const followRows = (standIn: StandIn) =>
  standIn.follows().map((row) => ({
    reader: String(row["reader"]),
    ref: Number(row["ref"]),
    stream: String(row["stream"]),
    after: Number(row["after"]),
  }));

/** Every entry of a stream after `after` through `ledger`, as a read gives it. */
const readAfter = (ledger: RemoteLedger["Service"], stream: string, after: number) =>
  Effect.orDie(Stream.runCollect(ledger.read(stream, Revision.make(after))));

/** Holds what a follow gave, once joined within `NO_HANG`, to what a read after its after gives now: the same entries, field by field. */
const gaveAsRead = (
  ledger: RemoteLedger["Service"],
  follow: {
    readonly id: string;
    readonly stream: string;
    readonly after: number;
    readonly got: ReadonlyArray<Entry>;
    readonly fiber: Fiber.Fiber<void, unknown>;
  },
  label: string,
) =>
  Effect.gen(function* () {
    const joined = yield* Effect.timeoutOption(Fiber.join(follow.fiber), NO_HANG);
    const read = yield* readAfter(ledger, follow.stream, follow.after);

    expect(Option.isSome(joined), `${label}: ${follow.id} gave all it must within ${NO_HANG}`).toBe(
      true,
    );
    expect(
      follow.got.map((entry) => entry.revision),
      `${label}: ${follow.id} gave the revisions past ${follow.after}, oldest first, each once`,
    ).toEqual(read.map((entry) => entry.revision));
    expect(
      follow.got.map((entry) => JSON.stringify(entry)),
      `${label}: ${follow.id}: each entry is the one a read gives, field by field`,
    ).toEqual(read.map((entry) => JSON.stringify(entry)));
  });

// ---- a raw follower: frames by hand

/** A raw client signed in as `name` and opened on the app's log. */
const rawOpened = (object: Parameters<typeof rawSignedIn>[0], name: string) =>
  Effect.gen(function* () {
    const client = yield* rawSignedIn(object, name);

    yield* client.send("value", { _tag: "Open", log: "app" });

    return client;
  });

/** A value frame's value, when it is an answer of this tag for this ref. */
const answersOf = (
  client: RawClient,
  tag: string,
  ref: number,
): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  client.frames.flatMap((frame) =>
    frame.method === "value" &&
    Predicate.hasProperty(frame.value, "_tag") &&
    frame.value._tag === tag &&
    Predicate.hasProperty(frame.value, "ref") &&
    frame.value.ref === ref
      ? [frame.value]
      : [],
  );

/** The revisions of the `Line`s a raw client read for `ref`, in order. */
const linesOf = (client: RawClient, ref: number): ReadonlyArray<number> =>
  answersOf(client, "Line", ref).flatMap((line) =>
    Predicate.hasProperty(line, "entry") && Predicate.hasProperty(line.entry, "revision")
      ? [Number(line.entry.revision)]
      : [],
  );

/** Every `Line` a raw client read, for any ref. */
const allLines = (client: RawClient): number =>
  client.frames.filter(
    (frame) =>
      frame.method === "value" &&
      Predicate.hasProperty(frame.value, "_tag") &&
      frame.value._tag === "Line",
  ).length;

/** Lets the stand-in's background work and the sockets settle, on the live clock. */
const settle = Effect.sleep("100 millis");

// ---- S16: a far follow through sleeps

/** What S16 draws: the history (a), where a follow starts (b), and for each of the 17 body classes of (h) who appends it and how often the object sleeps before. */
const followTexture = Arbitrary.all({
  history: between(0, 8),
  inside: between(0, 1_000),
  moves: Arbitrary.array(Arbitrary.all({ by: between(0, 2), sleeps: between(0, 3) }), {
    minLength: 17,
    maxLength: 17,
  }),
  body: bodyTexture,
});

/** (d) who appends while a follow runs. */
const APPENDERS = [
  "the follower's own connection",
  "another connection",
  "a program's stub",
] as const;

// S16. Plant: push a Wake in place of the lines (the follow never gives: the law's wait fires); keep the follows in a Map in the gateway's memory (the
// first sleep drops it, and nothing more is pushed); read one page only in a delivery (a history past a page is cut short).
it.live.prop(
  "S16 a far follow on the class gives the history kept before it, past a page or not, then each later append as a pushed Line, through 0 to 3 sleeps of the object between moves, whoever appends (the follower's connection, another connection, a program's stub), each the entry a read gives, for every body class",
  { texture: followTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, world, calls } = yield* fresh;
        const client = yield* signedIn(object, "follower");
        const other = yield* signedIn(object, "other");
        const wire = yield* channel(calls, world);
        const program = yield* Effect.provide(
          Effect.service(RemoteLedger),
          stub(wire.namespace, "app").pipe(Layer.provide(wire.readers.reader("program-16"))),
        );
        const stream = "f/followed";
        const classes = bodies(texture.body);

        for (let at = 1; at <= texture.history; at += 1) {
          yield* send(client.ledger, stream, `h-${at}`, {
            type: "T",
            body: Arr.getUnsafe(classes, at % classes.length).value,
          });
        }

        const last = texture.history + texture.moves.length;
        const opened = yield* Effect.forEach(
          startsWithin(texture.history, texture.inside),
          (after) =>
            gather(
              `a follow from ${after}`,
              stream,
              after,
              followRaw(client.ledger, stream, after),
              last - after,
            ),
        );

        // Each follow gives the whole history kept before it, with no later append to carry the rest.
        expect(
          yield* soon(() =>
            opened.every((each) => each.got.length >= texture.history - each.after),
          ),
          "each follow gave the history before any later append",
        ).toBe(true);

        for (const [at, move] of texture.moves.entries()) {
          for (let slept = 0; slept < move.sleeps; slept += 1) {
            yield* object.sleep;
          }

          const appender = [client.ledger, other.ledger, program][move.by] ?? client.ledger;

          yield* send(appender, stream, `m-${at}`, {
            type: "T",
            body: Arr.getUnsafe(classes, at % classes.length).value,
          });
        }

        for (const each of opened) {
          yield* gaveAsRead(client.ledger, each, APPENDERS.join(", "));
        }
      }),
    ),
  draw({ fast: 3, full: 30 }, 120_000),
);

// ---- S17: one Line per follow

/** What S17 draws: how many connections follow one stream, the head it starts at, and a word. */
const fanTexture = Arbitrary.all({ followers: between(1, 5), head: between(0, 3), id: word });

// S17. Plant: push by a tag to every socket (the other stream's follower reads a Line); deliver once for the parked sweep and once for the follow (two Lines
// per follow); key the rows by connection, not by follow (the second ref of one connection reads nothing).
it.live.prop(
  "S17 with 1 to 5 connections following one stream, one of them under two refs, and one connection following another stream: one append makes exactly one Line frame per follow of that stream, read raw, for that follow's ref, and none for the other stream's follower",
  { texture: fanTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object } = yield* fresh;
        const appender = yield* signedIn(object, "appender");
        const stream = "f/fan";

        for (let at = 1; at <= texture.head; at += 1) {
          yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: {} });
        }

        const followers = yield* Effect.forEach(Arr.range(1, texture.followers), (n) =>
          rawOpened(object, `follower-${n}`),
        );

        for (const [at, client] of followers.entries()) {
          yield* client.send("value", {
            _tag: "Follow",
            ref: 10 + at,
            stream,
            after: texture.head,
          });
        }

        const first = Arr.getUnsafe(followers, 0);

        yield* first.send("value", { _tag: "Follow", ref: 99, stream, after: texture.head });

        const elsewhere = yield* rawOpened(object, "elsewhere");

        yield* elsewhere.send("value", { _tag: "Follow", ref: 7, stream: "f/other", after: 0 });
        yield* settle;
        yield* send(appender.ledger, stream, `new-${texture.id}`, { type: "T", body: {} });

        const follows = [
          ...followers.map((client, at) => ({ client, ref: 10 + at })),
          { client: first, ref: 99 },
        ];

        expect(
          yield* soon(() => follows.every((each) => linesOf(each.client, each.ref).length >= 1)),
          "every follow of the stream read its Line",
        ).toBe(true);
        yield* settle;

        for (const each of follows) {
          expect(
            linesOf(each.client, each.ref),
            `the follow under ref ${each.ref}: exactly one Line, the new entry`,
          ).toEqual([texture.head + 1]);
        }

        expect(allLines(elsewhere), "the other stream's follower read no Line").toBe(0);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S18: nothing runs while follows are open

/** What S18 draws: the follows, each a connection and a stream, the head, and how often the object sleeps. */
const idleTexture = Arbitrary.all({
  follows: Arbitrary.array(Arbitrary.all({ client: between(0, 2), stream: between(0, 2) }), {
    minLength: 1,
    maxLength: 6,
  }),
  head: between(0, 3),
  sleeps: between(0, 3),
});

// S18. Plant: run each follow in a fiber of its frame's handler (the next frame on that connection never runs: its list never ends); save no row.
it.live.prop(
  "S18 while follows are open and no one appends, nothing runs in the object: no frame is pushed, each connection still answers its next call, and the follows' rows are their only trace, one row per follow with its reader, ref, stream and after, through 0 to 3 sleeps",
  { texture: idleTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn } = yield* fresh;
        const appender = yield* signedIn(object, "appender");
        const streams = ["i/a", "i/b", "i/c"];

        for (const stream of streams) {
          for (let at = 1; at <= texture.head; at += 1) {
            yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: {} });
          }
        }

        const clients = yield* Effect.forEach(Arr.range(0, 2), (n) =>
          rawOpened(object, `idle-${n}`),
        );

        for (const [ref, each] of texture.follows.entries()) {
          yield* Arr.getUnsafe(clients, each.client).send("value", {
            _tag: "Follow",
            ref,
            stream: Arr.getUnsafe(streams, each.stream),
            after: texture.head,
          });
        }

        yield* settle;

        for (let slept = 0; slept < texture.sleeps; slept += 1) {
          yield* object.sleep;
        }

        yield* settle;

        const rows = followRows(standIn);

        expect(
          rows.map((row) => `${row.ref} ${row.stream} ${row.after}`).toSorted(),
          "one row per follow, with its ref, stream and after",
        ).toEqual(
          texture.follows
            .map((each, ref) => `${ref} ${Arr.getUnsafe(streams, each.stream)} ${texture.head}`)
            .toSorted(),
        );
        expect(
          rows.every((row) => row.reader.startsWith("@kalfa/ledger/connection/")),
          "each row's reader is a connection's",
        ).toBe(true);
        expect(clients.map(allLines), "no Line was pushed").toEqual([0, 0, 0]);

        for (const [at, client] of clients.entries()) {
          yield* client.send("value", { _tag: "Streams", ref: 1_000 + at, prefix: "i/" });
          expect(
            yield* soon(() => answersOf(client, "Ended", 1_000 + at).length === 1),
            `connection ${at} still answers its next call`,
          ).toBe(true);
        }
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S19: stopping a follow, and a connection that ends

/** (g) how a connection with follows ends. A client's close takes 1000 or 3000 to 4999, as a browser's does; a tab that goes away is the socket's end. */
const ENDS = [
  "the client closes with 1000",
  "the client closes with 3000",
  "the client closes with 4000",
  "the socket ends with no close frame",
] as const;

// S19. Plant: Stop does nothing (the stopped ref still reads a Line); leave clears ledger_parked only (the follow rows stay); leave matches the reader as a
// prefix (the longer reader's row goes).
it.live.prop(
  "S19 an Interrupt of a follow's ref takes its row out: a later append pushes nothing under that ref, and the connection's other follow is still pushed; however a connection ends, its follow rows and its parked rows are gone once it closed, and no other reader's rows are touched",
  { head: between(0, 3), id: word },
  ({ head, id }) =>
    Effect.gen(function* () {
      for (const end of ENDS) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { object, standIn } = yield* fresh;
            const appender = yield* signedIn(object, "appender");
            const stream = "s/stop";

            for (let at = 1; at <= head; at += 1) {
              yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: {} });
            }

            // Another connection's follow and parked wait, and a program's parked row, which must stay.
            const keeper = yield* signedIn(object, "keeper", "1 hour");
            const kept = yield* gather(
              "the keeper's follow",
              stream,
              head,
              followRaw(keeper.ledger, stream, head),
            );

            yield* Effect.forkChild(keeper.ledger.wait("s/keep", Revision.make(0)));
            standIn.plant({ reader: "program-1", stream: "s/keep", after: 0 });

            const leaving = yield* signedIn(object, "leaving", "1 hour");
            const stopped = yield* gather(
              "the stopped follow",
              stream,
              head,
              followRaw(leaving.ledger, stream, head),
            );
            const going = yield* gather(
              "the follow that goes on",
              stream,
              head,
              followRaw(leaving.ledger, stream, head),
            );

            yield* Effect.forkChild(leaving.ledger.wait("s/park", Revision.make(0)));
            expect(
              yield* soon(
                () => followRows(standIn).length === 3 && connectionRows(standIn).length === 2,
              ),
              `${end}: three follow rows and two parked rows`,
            ).toBe(true);

            // The connection with two follows is the leaving one; the keeper has one.
            const count = (reader: string) =>
              followRows(standIn).filter((row) => row.reader === reader).length;
            const readers = [...new Set(followRows(standIn).map((row) => row.reader))];
            const leavingReader = readers.find((reader) => count(reader) === 2) ?? "none";
            const keeperRows = followRows(standIn)
              .filter((row) => row.reader !== leavingReader)
              .map((row) => `${row.reader} ${row.ref}`);

            standIn.plantFollow({ reader: `${leavingReader}x`, ref: 0, stream, after: head });
            yield* Fiber.interrupt(stopped.fiber);
            expect(
              yield* soon(
                () =>
                  followRows(standIn).filter((row) => row.reader === leavingReader).length === 1,
              ),
              `${end}: the stopped follow's row is gone, the other kept`,
            ).toBe(true);

            yield* send(appender.ledger, stream, `new-${id}`, { type: "T", body: {} });
            expect(
              yield* soon(() => going.got.length === 1 && kept.got.length === 1),
              `${end}: the connection's other follow and the keeper's follow are pushed`,
            ).toBe(true);
            expect(stopped.got.length, `${end}: nothing under the stopped ref`).toBe(0);

            switch (end) {
              case "the socket ends with no close frame":
                yield* object.drop(leaving.socket);
                break;
              default:
                yield* leaving.close(Number(end.slice(-4)));
            }

            expect(
              yield* soon(
                () =>
                  !followRows(standIn).some((row) => row.reader === leavingReader) &&
                  !standIn.parked().some((row) => row["reader"] === leavingReader),
              ),
              `${end}: its follow rows and parked rows are gone`,
            ).toBe(true);
            expect(
              followRows(standIn)
                .map((row) => `${row.reader} ${row.ref}`)
                .toSorted(),
              `${end}: the keeper's row and the planted row are kept, and no other`,
            ).toEqual([...keeperRows, `${leavingReader}x 0`].toSorted());
            expect(
              standIn
                .parked()
                .map((row) => String(row["reader"]))
                .toSorted(),
              `${end}: every other parked row is kept`,
            ).toEqual(expect.arrayContaining(["program-1"]));
            expect(
              standIn.parked().length,
              `${end}: the keeper's and the program's parked rows`,
            ).toBe(2);
          }),
        );
      }
    }),
  draw({ fast: 3, full: 30 }, 120_000),
);

// ---- S20: a page that resumes on a new connection

/** What S20 draws: the history, how many entries the page got before it lost its connection, how many it missed, and how it lost it. */
const resumeTexture = Arbitrary.all({
  history: between(1, 6),
  got: between(1, 6),
  missed: between(0, 5),
  end: between(0, ENDS.length - 1),
});

// S20. Plant: the class starts a follow at the head, not its after (the missed entries never come); the command's half asks again from after + 1 (S20's
// first missed entry is lost, and the follow stalls).
it.live.prop(
  "S20 a page that follows on one connection, gets some entries, loses the connection however it ends, misses 0 to 5 appends, and follows on a new connection from the revision of the last entry it got, gets exactly the missed entries and then the new ones, none twice",
  { texture: resumeTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn } = yield* fresh;
        const appender = yield* signedIn(object, "appender");
        const stream = "r/resume";
        const got = 1 + ((texture.got - 1) % texture.history);

        for (let at = 1; at <= texture.history; at += 1) {
          yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: { at } });
        }

        const first = yield* signedIn(object, "page-1");
        // Still following when its connection goes: it got at least `got` entries, and maybe more of the history.
        const before = yield* gatherUntil(followRaw(first.ledger, stream, 0), got).pipe(
          Effect.timeout(NO_HANG),
        );

        const end = Arr.getUnsafe(ENDS, texture.end);

        if (end === "the socket ends with no close frame") {
          yield* object.drop(first.socket);
        } else {
          yield* first.close(Number(end.slice(-4)));
        }

        expect(
          yield* soon(() => followRows(standIn).length === 0),
          `${end}: the first connection's row is gone`,
        ).toBe(true);

        for (let at = 1; at <= texture.missed; at += 1) {
          yield* send(appender.ledger, stream, `missed-${at}`, { type: "T", body: { at } });
        }

        const from = before.got.at(-1)?.revision ?? 0;
        const second = yield* signedIn(object, "page-2");
        const head = texture.history + texture.missed;
        const after = yield* gather(
          "the follow again",
          stream,
          from,
          followRaw(second.ledger, stream, from),
          head + 1 - from,
        );

        yield* send(appender.ledger, stream, "new", { type: "T", body: {} });
        yield* gaveAsRead(appender.ledger, after, end);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S21: a failed sweep and a failed push

/** What S21 draws: the head the follow starts at, and a word. */
const failTexture = Arbitrary.all({ head: between(0, 3), id: word });

// S21. The follower is raw, so no command's half asks again on a gap: what it reads is what the object pushed. Plant: advance a row's after before its push
// (the failed push's entry is never pushed again: the lines skip it); take a row out on a failed delivery (the follow never gets the next entry).
it.live.prop(
  "S21 when the read of the follows due fails after an append, the append still answers Placed, and the follow gets that entry with the next append, in order; when a delivery's push fails, its entries are pushed again with the next delivery; the lines a raw follower reads skip none, and none comes twice",
  { texture: failTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn, switches } = yield* fresh;
        const appender = yield* signedIn(object, "appender");
        const stream = "x/fail";

        for (let at = 1; at <= texture.head; at += 1) {
          yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: {} });
        }

        const follower = yield* rawOpened(object, "follower");
        const past = (n: number) => Arr.range(texture.head + 1, texture.head + n);

        yield* follower.send("value", { _tag: "Follow", ref: 3, stream, after: texture.head });
        expect(yield* soon(() => followRows(standIn).length === 1), "the follow is saved").toBe(
          true,
        );

        // The read of the rows due fails once, on the first query of the follows' table after the append.
        standIn.arm(
          { at: "query", matching: /ledger_follows/u },
          new Error(`the disk said ${texture.id}`),
        );

        const placed = yield* Effect.exit(
          send(appender.ledger, stream, "a", { type: "T", body: {} }),
        );

        expect(Exit.isSuccess(placed), "the append answers Placed").toBe(true);
        expect(standIn.fired(), "the read of the rows due failed").toBe(true);
        yield* settle;
        yield* send(appender.ledger, stream, "b", { type: "T", body: {} });
        expect(
          yield* soon(() => linesOf(follower, 3).length >= 2),
          "the follow gets both entries with the next append",
        ).toBe(true);
        expect(linesOf(follower, 3), "both, in order, each once").toEqual(past(2));

        // The next push fails once: its entry comes with the delivery after it.
        switches.failing = 1;
        yield* send(appender.ledger, stream, "c", { type: "T", body: {} });
        yield* settle;
        yield* send(appender.ledger, stream, "d", { type: "T", body: {} });
        expect(
          yield* soon(() => linesOf(follower, 3).length >= 4),
          "the follow gets the entry of the failed push",
        ).toBe(true);
        yield* settle;
        expect(
          linesOf(follower, 3),
          "after a failed read and a failed push: every entry, in order, each once",
        ).toEqual(past(4));
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S24: a push the platform dropped

/** What S24 draws: the head the follow starts at, how many appends follow, and which of their pushes is dropped. */
const dropTexture = Arbitrary.all({
  head: between(0, 3),
  appends: between(1, 4),
  drop: between(0, 1_000),
});

// S24. The real gateway drops a send the platform threw on and answers success, so the row's after moves past a Line the page never read; only the command's
// half, seeing the gap, asks again under the same ref, and the class must start the row again from there. Plant: the saved follow keeps its after when it is
// asked again (`ON CONFLICT (reader, ref) DO NOTHING`: the re-ask pushes nothing and the follow stalls).
it.live.prop(
  "S24 when the gateway drops the push of a Line, sending nothing and answering success, a page following through the command's half still gets every entry once and in order: the next Line shows it the gap, it asks again from the last revision it got, and the class pushes from there",
  { texture: dropTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn, switches } = yield* fresh;
        const appender = yield* signedIn(object, "appender");
        const follower = yield* signedIn(object, "follower");
        const stream = "d/dropped";
        const dropAt = texture.drop % texture.appends;

        for (let at = 1; at <= texture.head; at += 1) {
          yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: {} });
        }

        const following = yield* gather(
          "the follow",
          stream,
          texture.head,
          followRaw(follower.ledger, stream, texture.head),
          texture.appends + 1,
        );

        expect(yield* soon(() => followRows(standIn).length === 1), "the follow is saved").toBe(
          true,
        );

        for (let at = 0; at < texture.appends; at += 1) {
          if (at === dropAt) {
            switches.dropping = 1;
          }

          yield* send(appender.ledger, stream, `a-${at}`, { type: "T", body: {} });
          yield* settle;
        }

        expect(switches.dropping, "the push was dropped").toBe(0);
        // The entry past the dropped one shows the gap, if no later append of the drawn ones did.
        yield* send(appender.ledger, stream, "last", { type: "T", body: {} });
        yield* gaveAsRead(follower.ledger, following, "after a dropped push");
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S25: a follow through an eviction

/** What S25 draws: the head the follow starts at, and for each later append how often the object is evicted before it. */
const evictTexture = Arbitrary.all({
  head: between(0, 3),
  evictions: Arbitrary.array(between(0, 2), { minLength: 1, maxLength: 3 }),
});

// S25. An eviction drops the object's memory: the new instance reads its follows from storage. Plant: the new layer believes no follow is saved
// (`return false` in place of the read at build: no append after the eviction is pushed, and the follow stalls).
it.live.prop(
  "S25 a follow saved before the object is evicted, its layer built again over the same storage while the page's socket stays, still gets each later append as a pushed Line, once and in order, through 0 to 2 evictions before each append",
  { texture: evictTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn, evict } = yield* fresh;
        const appender = yield* signedIn(object, "appender");
        const follower = yield* signedIn(object, "follower");
        const stream = "e/evicted";

        for (let at = 1; at <= texture.head; at += 1) {
          yield* send(appender.ledger, stream, `h-${at}`, { type: "T", body: {} });
        }

        const following = yield* gather(
          "the follow",
          stream,
          texture.head,
          followRaw(follower.ledger, stream, texture.head),
          texture.evictions.length,
        );

        expect(yield* soon(() => followRows(standIn).length === 1), "the follow is saved").toBe(
          true,
        );

        for (const [at, times] of texture.evictions.entries()) {
          // At least one eviction before the first append, so every run starts the layer again with the follow saved.
          for (let n = 0; n < Math.max(times, at === 0 ? 1 : 0); n += 1) {
            yield* evict;
          }

          yield* send(appender.ledger, stream, `a-${at}`, { type: "T", body: {} });
        }

        yield* gaveAsRead(follower.ledger, following, "through evictions");
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S22: spans

/** The parent span id of a span. */
const parentOf = (span: Tracer.Span): string | undefined =>
  Option.getOrUndefined(span.parent)?.spanId;

// S22. Plant: a span per Line, not per delivery (more ledger.push spans than deliveries, and a count of 1); put the stream's body in an attribute; keep
// ledger.follow open for the follow's life (it has not ended once the frame is sent).
it.live(
  "S22 scenario: each delivery after a write is one ledger.push span in the writer's trace, a sibling of ledger.wake, with the messaging names, the stream, the reader, the after and the count of entries it pushed; no span holds an id, a type or a body; the command's ledger.follow span has ended once its Follow frame is sent",
  () =>
    // scenario: one write of three entries woken by one follow and one parked wait; the spans' shape does not vary with a drawn value.
    Effect.gen(function* () {
      const watch = yield* watching;
      const stream = "t/traced";

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { object, standIn, ledger } = yield* fresh;
          const client = yield* signedIn(object, "traced", "1 hour");
          const following = yield* gather(
            "the follow",
            stream,
            0,
            followRaw(client.ledger, stream, 0),
            3,
          );

          yield* Effect.forkChild(client.ledger.wait(stream, Revision.make(0)));
          expect(
            yield* soon(
              () => followRows(standIn).length === 1 && connectionRows(standIn).length === 1,
            ),
            "the follow and the wait are saved",
          ).toBe(true);

          const follow = watch.spans.find((span) => span.name === "ledger.follow");

          expect(follow?.kind, "the command's ledger.follow span is a client span").toBe("client");
          expect(follow?.status._tag, "it has ended once its frame is sent").toBe("Ended");

          yield* Effect.orDie(
            ledger.transaction((tx) => {
              for (const n of [1, 2, 3]) {
                tx.append(stream, EntryId.make(`secret-id-${n}`), {
                  type: "SecretType",
                  body: { secret: "secret-body" },
                });
              }
            }),
          ).pipe(Effect.withSpan("writer"));
          expect(
            yield* soon(() => following.got.length === 3),
            "the follow got the three entries",
          ).toBe(true);
          yield* Effect.promise(() => standIn.background());
        }),
      ).pipe(Effect.withTracer(watch.tracer));

      const writer = watch.spans.find((span) => span.name === "writer");
      const pushes = watch.spans.filter(
        (span) => span.name === "ledger.push" && span.traceId === writer?.traceId,
      );
      const wake = watch.spans.find((span) => span.name === "ledger.wake");

      expect(
        pushes.length,
        "one ledger.push span in the writer's trace, for the one delivery the write caused",
      ).toBe(1);

      const push = Arr.getUnsafe(pushes, 0);

      expect(push.traceId, "in the writer's trace").toBe(writer?.traceId);
      expect(parentOf(push), "a sibling of ledger.wake").toBe(
        wake === undefined ? "no wake" : parentOf(wake),
      );
      expect(
        Object.fromEntries([...push.attributes].filter(([key]) => key !== "kalfa.ledger.reader")),
        "its attributes",
      ).toEqual({
        "messaging.system.name": "kalfa.ledger",
        "messaging.operation.name": "push",
        "messaging.operation.type": "send",
        "messaging.destination.name": stream,
        "kalfa.ledger.after": 0,
        "messaging.batch.message_count": 3,
      });
      expect(
        String(push.attributes.get("kalfa.ledger.reader")),
        "its reader is the connection's",
      ).toMatch(/^@kalfa\/ledger\/connection\//u);

      for (const span of watch.spans) {
        const text = JSON.stringify([...span.attributes]);

        for (const secret of ["secret-id-", "SecretType", "secret-body"]) {
          expect(text.includes(secret), `${span.name} holds no ${secret}`).toBe(false);
        }
      }
    }),
  120_000,
);

// ---- S23: a Follow sent by hand past the command's guards

// S23. Plant: save the row before the checks (a bad after or a refused name leaves a row).
it.live.prop(
  "S23 a Follow sent by hand with an after the wire takes but the Ledger refuses is answered Ended with the Ledger's own defect text, and one the wire does not take with a defect naming follow; one for a name no append would take sends nothing; none of them saves a row",
  { shape: shapeTexture },
  ({ shape }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn } = yield* fresh;
        const client = yield* rawOpened(object, "by-hand");
        let ref = 0;

        // The Ledger's own text for an after below 0, as a read sent by hand gets it.
        yield* client.send("value", { _tag: "Read", ref: 500, stream: "h/s", after: -1 });
        expect(
          yield* soon(() => answersOf(client, "Ended", 500).length === 1),
          "the read's own answer",
        ).toBe(true);

        const textOf = (answer: Readonly<Record<string, unknown>> | undefined) =>
          JSON.stringify(answer?.["exit"] ?? null);
        const readText = textOf(answersOf(client, "Ended", 500)[0]);

        for (const after of BAD_AFTERS) {
          ref += 1;
          yield* client.send("value", { _tag: "Follow", ref, stream: "h/s", after });
          expect(
            yield* soon(() => answersOf(client, "Ended", ref).length === 1),
            `after ${Inspectable.toStringUnknown(after)}: one Ended`,
          ).toBe(true);

          const text = textOf(answersOf(client, "Ended", ref)[0]);

          if (Number.isInteger(after)) {
            expect(text, `after ${Inspectable.toStringUnknown(after)}: the Ledger's own text`).toBe(
              readText,
            );
          } else {
            expect(
              text,
              `after ${Inspectable.toStringUnknown(after)}: a defect naming follow`,
            ).toContain("follow: the call is not the wire's shape");
          }
        }

        const named: Array<number> = [];

        for (const each of refusedStreams(shape)) {
          ref += 1;
          yield* client.send("value", { _tag: "Follow", ref, stream: each.value, after: 0 });

          if (Predicate.isString(each.value)) {
            named.push(ref);
          }
        }

        yield* settle;

        for (const each of named) {
          expect(
            client.frames.filter(
              (frame) => Predicate.hasProperty(frame.value, "ref") && frame.value.ref === each,
            ),
            `ref ${each}: nothing sent`,
          ).toEqual([]);
        }

        expect(followRows(standIn), "no row is saved").toEqual([]);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);
