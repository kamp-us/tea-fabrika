// The laws of ticket 4444 for a script that the start file starts and a process that its line lends it. First the way out: a line that sends
// there, without a right to. Then the way back: whether an answer still leads to who asked for it.
// A law here reads what a host saved with its own small reader, never with the product's.
import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schema } from "effect";

import { behind } from "./BorrowedLines.ts";
import { delivery } from "./node.test-support.ts";
import { savedEvents } from "./SavedEvents.ts";
import { askers } from "./Send.ts";
import {
  type Crash,
  type Job,
  lab,
  nameOf,
  packed,
  stampOf,
  stepRunner,
} from "./StepRunner.test-support.ts";

type Lab = Effect.Success<ReturnType<typeof lab>>;
const program = (name: string) => ({ _tag: "program", id: "sample/" + name });
const Start = Schema.Struct({ id: ProcessLedger.Starting.fields.id, version: Schema.String });
const jobOf = Effect.fnUntraced(function* (f: Lab, name: string) {
  const [start] = yield* f.startsOf(name);
  return { name: nameOf(name), id: Schema.decodeUnknownSync(Start)(start!.body).id } satisfies Job;
});

it.effect.each(["far/keeper", "sink"] as const)(
  // Red on d59724f3a: the line says `started`, its step says `made`, and `board` is sent nothing. No receipt and no refusal is saved about it.
  // The words of the reason are not fixed here, since the right has no name yet. It has to say which program, which input and whose.
  "R2 scenario: a start line is refused before anything is saved when its script sends to a process it was lent (%s) and no row allows that",
  (board) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 6, word: 3, order: false }, ["asks"]);
      const { value } = yield* f.life([stepRunner("asks")], (p) =>
        p.deploy(
          f.file("first", [
            `summon ${board.split("/").at(-1)} as board`,
            "summon asks with { provider: @board } as job",
          ]),
        ),
      );
      const [lent, job] = Option.getOrThrow(value);
      const seen = {
        report: job!.status,
        "sent to board": (yield* f.inbox("board")).length,
        "saved about board": (yield* f.sends).filter(({ to }) => to.name === "board").length,
        "saved refusals": (yield* f.rowsOf("os/refusals")).length,
        "starts of job": (yield* f.startsOf("job")).length,
      };
      expect(lent!.status).toBe("started");
      expect(seen).toEqual({
        report: "refused",
        "sent to board": 0,
        "saved about board": 0,
        "saved refusals": 0,
        "starts of job": 0,
      });
      const text = JSON.stringify(job);
      for (const named of ["sample/asks", "take", "sample/" + board]) expect(text).toContain(named);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const board = "far/teller";
/** What the lent process said, from its saved rows, as a script that listens to it reads them. */
const saidBy = Effect.fnUntraced(function* (f: Lab) {
  const { id: _, ...from } = yield* jobOf(f, "board");
  const [start] = yield* f.startsOf("board");
  const saved = Schema.decodeUnknownSync(ProcessLedger.Starting, { onExcessProperty: "ignore" })(
    start!.body,
  );
  const { program } = f.installation.entries.get(packed + board)!;
  const source = { ...from, id: saved.id, version: saved.version!, program };
  const owner = saved.parent?.id;
  const { read } = yield* f.ledger.transaction((tx) => ({
    read: savedEvents(tx, { ...source, ...(owner !== undefined && { owner }) }),
  }));
  return Option.getOrThrow(yield* read);
});
const Told = Schema.Struct({ data: Schema.Struct({ n: Schema.Int }) });
const numberOf = (event: unknown) => Schema.decodeUnknownSync(Told)(event).data.n;

const Step = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literals(["init_ok", "step_ok"]),
      cmd: Schema.Struct({ id: Schema.optionalKey(Schema.String) }),
      value: Schema.Struct({
        timers: Schema.Struct({ started: Schema.Array(Schema.Struct({ ref: Schema.String })) }),
      }),
    }),
  }),
});
const Mail = Schema.Struct({
  send: Schema.Struct({ issuer: Schema.String }),
  senders: Schema.Array(Schema.Json),
});
/**
 * Who asked for each thing the lent process said, by its number. An event names the step that said it. A timer's step leads to the step that
 * set the timer, however often, and that is a row of the journal. The first step has the id of its message in the inbox, and the message
 * names its senders and the process that sent it. Nobody asked for what its `init` began.
 */
const askedFor = Effect.fnUntraced(function* (f: Lab) {
  const { id } = yield* jobOf(f, "board");
  const setBy = new Map<string, string>();
  for (const { body } of yield* f.rowsOf("journal/board#" + id)) {
    const step = Option.getOrUndefined(Schema.decodeUnknownOption(Step)(body));
    if (!step) continue;
    const { cmd, value } = step.record.msg;
    for (const { ref } of value.timers.started) setBy.set("timer:" + ref, cmd.id ?? "init");
  }
  const mail = new Map(
    (yield* f.rowsOf("inbox/board")).map((row) => [
      row.id as string,
      Schema.decodeUnknownSync(Mail)(row.body),
    ]),
  );
  return (yield* saidBy(f)).map(({ turn, event }) => {
    let step: string = turn;
    while (setBy.has(step)) step = setBy.get(step)!;
    const { send, senders } = mail.get(step) ?? {};
    return [numberOf(event), step === "init" ? "nobody" : [send?.issuer, senders]] as const;
  });
});
const sorted = <A extends readonly [number, unknown]>(all: readonly A[]) =>
  all.toSorted(([a], [b]) => a - b);

/** A person who typed something, as a message names them. The device they typed it on is in the stamp alone. */
const human = (f: Lab) => ({ _tag: "human", id: f.guest.actsFor });

const lines = [
  "summon teller as board",
  "summon listens with { provider: @board } as earlier",
  "summon listens with { provider: @board } as job",
  "summon relay as second",
];
const rows = [stepRunner("listens"), stepRunner("relay")];
const roomOf = (f: Lab) => f.installation.entries.get(packed + board)!.source.room;
const ways = ["now", "slow", "later"] as const;
/** The project with all of it running: the process that is lent, two jobs of one program that hear it, and a job of another program. */
const opened = Effect.fnUntraced(function* () {
  const f = yield* lab({ id: 6, word: 3, order: false }, ["listens", "relay"]);
  yield* f.life(rows, (p) => p.deploy(f.file("first", lines)));
  const [to, earlier, job, second] = [
    { ...(yield* jobOf(f, "board")), room: roomOf(f) },
    yield* jobOf(f, "earlier"),
    yield* jobOf(f, "job"),
    yield* jobOf(f, "second"),
  ];
  const put = (from: Job, which: readonly Ask[]) =>
    Effect.forEach(which, (message) => f.put(from, to, "ask-" + message.data.n, message));
  /** The guest asks through the door for people. */
  const typed = Effect.fnUntraced(function* (p: Host, which: readonly Ask[]) {
    const guest = yield* p.as(f.guest);
    for (const message of which) yield* guest.send(to, "ask-" + message.data.n, message);
  });
  return { f, to, earlier, job, second, put, typed };
});
type Host = Effect.Success<ReturnType<Lab["open"]>>;
type Ask = { readonly _tag: string; readonly data: { readonly n: number } };
/** Every ask of these laws: the tens say who asks, the ones say how. */
const asks = (who: number) => ways.map((_tag, at) => ({ _tag, data: { n: who * 10 + at } }));

const deaths: Record<string, (text: string) => boolean> = {
  "the answer of a slow tool": (text) =>
    text.includes('"_tag":"answered"') && text.includes('"lookUp"'),
  "a timer that goes off": (text) => text.includes('"_tag":"fired"'),
  "the step that sets a second timer": (text) =>
    text.includes('"step_ok"') && text.includes('"id":"timer:') && text.includes('"next":"say"'),
  "an answer": (text) => text.includes('"step_ok"') && text.includes('"name":"told"'),
};
const dies = (at: string, saved: boolean, armed: { on: boolean }): Crash => ({
  saved,
  at: (stream, { body }) =>
    armed.on && stream.startsWith("journal/board#") && deaths[at]!(JSON.stringify(body)),
});

it.effect.each(Object.keys(deaths).flatMap((at) => [false, true].map((saved) => ({ at, saved }))))(
  "R9 scenario: what a lent process answers at once, from a slow tool and from a timer leads from its saved rows to the very process that asked, and says whether a person did, over a host that dies at $at (saved: $saved)",
  ({ at, saved }) =>
    Effect.gen(function* () {
      const { f, earlier, job, second, put, typed } = yield* opened();
      const armed = { on: false };
      const first = yield* f.life(
        rows,
        (p) =>
          Effect.gen(function* () {
            yield* put(earlier, asks(1));
            yield* typed(p, asks(2));
            yield* put(job, asks(3));
            yield* put(second, asks(4));
            // The process that asked is over before its answer comes.
            yield* p.stop(earlier);
            armed.on = true;
          }),
        dies(at, saved, armed),
      );
      expect(first.died, "the host died").toBe(true);
      // While the host is down, two programs ask for something at once. The next host dies at the first answer.
      yield* put(second, [{ _tag: "now", data: { n: 45 } }]);
      yield* put(job, [{ _tag: "now", data: { n: 35 } }]);
      yield* f.life(rows, () => Effect.void, dies("an answer", saved, { on: true }));
      yield* f.life(rows, () => Effect.void);

      const by = (from: Job, who: number, senders: readonly unknown[], more: number[] = []) =>
        [...asks(who).map(({ data }) => data.n), ...more].map(
          (n) => [n, [from.id, senders]] as const,
        );
      expect(sorted(yield* askedFor(f))).toEqual(
        sorted([
          [0, "nobody"],
          ...by(earlier, 1, [program("listens")]),
          ...by({ ...job, id: f.root }, 2, [human(f)]),
          ...by(job, 3, [program("listens")], [35]),
          ...by(second, 4, [program("relay")], [45]),
        ]),
      );
      // The stamp on the event itself says only whether a person or the project was behind it.
      for (const { event, metadata } of yield* saidBy(f)) {
        const n = numberOf(event);
        const { identity } = stampOf(f.project);
        expect(metadata.identity, "the stamp of " + n).toEqual(
          Math.floor(n / 10) === 2 ? { _tag: "stamped", senders: [f.guest] } : identity,
        );
      }
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "R9 scenario: a message that these laws put by hand has the rows that a start line's script gives its own step today, also when a host dies on the way",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 6, word: 3, order: false });
      const crash: Crash = {
        saved: false,
        at: (stream, { body }) =>
          stream === "os/sends" && /"name":"flow\/[^/"]+\/1"/u.test(JSON.stringify(body)),
      };
      const { died } = yield* f.life(
        rows,
        (p) => p.deploy(f.file("first", ["summon relay as job"])),
        crash,
      );
      expect(died).toBe(true);
      yield* f.life(rows, () => Effect.void);
      const job = yield* jobOf(f, "job");
      const step = { ...(yield* f.stepOf(job.id, 1)), room: f.room };
      yield* f.put(job, step, "by-hand", { _tag: "take", data: { n: 1 } });
      const isHere = ({ body }: { readonly body: unknown }) =>
        JSON.stringify(body).includes(step.name);
      for (const stream of ["inbox/" + step.name, "os/sends"]) {
        const [real, made] = (yield* f.rowsOf(stream)).filter(isHere).map((row) => ({
          type: row.type,
          metadata: row.metadata,
          fields: Object.keys(row.body as object).toSorted(),
        }));
        expect(made, stream).toEqual(real);
      }
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const others = {
  "an earlier job of the same program": 1,
  "a person": 2,
  "another program": 4,
  "nobody, for the process speaks by itself": undefined,
} as const;
it.effect.each(
  Object.entries(others).flatMap(([name, who]) => ways.map((way, at) => ({ name, who, way, at }))),
)(
  // Red on d59724f3a for `an earlier job of the same program`, in each way: the two events carry the very same metadata. The others differ by
  // their stamp or by the build that wrote the message, and no code reads that build as a name today.
  "R9 scenario: what `behind` is given, the event and its metadata, tells an answer to this script (asked: $way) from an answer to $name",
  ({ who, at }) =>
    Effect.gen(function* () {
      const { f, earlier, job, second, put, typed } = yield* opened();
      yield* f.life(rows, (p) =>
        Effect.gen(function* () {
          yield* put(earlier, asks(1));
          yield* typed(p, asks(2));
          yield* put(job, asks(3));
          yield* put(second, asks(4));
        }),
      );
      const said = new Map(
        (yield* saidBy(f)).map(({ event, metadata }) => [numberOf(event), metadata] as const),
      );
      const [mine, theirs] = [said.get(30 + at), said.get(who === undefined ? 0 : who * 10 + at)];
      expect(mine).toBeDefined();
      expect(theirs).toBeDefined();
      expect(theirs).not.toEqual(mine);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.each(ways.map((way, at) => ({ way, n: 30 + at })))(
  // Red on d59724f3a: `behind` answers with nobody, since it wants a person. The word is passed over, and the script's step hears nothing.
  "R9 scenario: a start line's script hears the answer to what its own program asked of the process it was lent (asked: $way), once",
  ({ n }) =>
    Effect.gen(function* () {
      const { f, job, put } = yield* opened();
      yield* f.life(rows, () => put(job, asks(3)));
      const answer = (yield* saidBy(f)).find(({ event }) => numberOf(event) === n)!;
      const step = yield* f.stepOf(job.id, 0);
      expect({
        "somebody is behind it": !!behind(answer, { activation: stampOf(f.project) as never }),
        "its step heard it": (yield* f.heard(step.name)).filter((one) => one.n === n).length,
      }).toEqual({ "somebody is behind it": true, "its step heard it": 1 });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.each([
  { first: "a person", next: "this script" },
  { first: "this script", next: "a person" },
])(
  // Red on d59724f3a: both answers lead to whoever asked first, and both carry that one's stamp. What is saved says whose message set the
  // timer. It cannot say whose question a step answers when the process keeps several and answers them together.
  "R9 scenario: when a lent process answers $first and then $next on one timer, each answer leads to who asked for it",
  ({ first }) =>
    Effect.gen(function* () {
      const { f, job, put, typed } = yield* opened();
      const batch = (n: number) => [{ _tag: "batch", data: { n } }];
      yield* f.life(rows, (p) =>
        Effect.gen(function* () {
          if (first === "a person") yield* typed(p, batch(120));
          yield* put(job, batch(130));
          if (first !== "a person") {
            yield* typed(p, batch(120));
          }
        }),
      );
      expect(sorted(yield* askedFor(f))).toEqual([
        [0, "nobody"],
        [120, [f.root, [human(f)]]],
        [130, [job.id, [program("listens")]]],
      ]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  // Red on d59724f3a: `askers` fails with `denied` for the program, since it wants a person behind every message. A tool that hands its work
  // over and answers in a later message (`Tool.deferred`) looks there for who waits, so its answer never comes back to a program.
  "R9 scenario: a tool that answers in a later message finds who waits for it, when a person asked and when a program did",
  () =>
    Effect.gen(function* () {
      const { f, to, job, put, typed } = yield* opened();
      yield* f.life(rows, (p) => Effect.andThen(typed(p, asks(2)), put(job, asks(3))));
      const { version } = f.installation.entries.get(packed + board)!;
      const look = askers(
        f.ledger,
        { project: f.project, place: f.computer },
        { name: packed + board, version },
      );
      const waits = (n: number) =>
        look(delivery("ask-" + n)).pipe(
          Effect.provideService(ProcessLedger.Recipient, to.id),
          Effect.match({ onSuccess: ({ _tag }) => _tag, onFailure: ({ reason }) => reason }),
        );
      expect({ "a person": yield* waits(20), "a program": yield* waits(30) }).toEqual({
        "a person": "Live",
        "a program": "Live",
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
