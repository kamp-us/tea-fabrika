// O2 of https://github.com/kamp-us/tea-fabrika/issues/3838: what the steps of the real `changerequest` program save, read from their journal.
import { expect, it } from "@effect/vitest";
import * as changerequest from "@kalfa/fabrika/changerequest";
import { CommitId } from "@kalfa/fabrika/checks";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Program, Tool } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Layer, Option, Result, Schema, Stream } from "effect";

const name = "/packs/fabrika/changerequest";
const { declaration, implementation } = changerequest;
const program = Result.getOrThrow(Program.bind({ declaration, implementation }, { name }));
type Input = Stream.Success<Parameters<ReturnType<typeof program>>[0]>;
type Pushed = Extract<changerequest.Event, { _tag: "pushed" }>;

const repository = "local/try";
const args = { repository, branch: "work/tea", target: "main" };
const commitOf = (n: number) => CommitId.make(n.toString(16).padStart(40, "0"));

/** A finished step in a saved journal, with the place it wrote and its events. */
const readStep = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.tag("step_ok"),
        value: Schema.Struct({
          writes: Schema.Struct({ told: Schema.Int }),
          events: Schema.optionalKey(
            Schema.Array(Schema.Struct({ name: Schema.String, data: Schema.Json })),
          ),
        }),
      }),
    }),
  }),
);

const move = Arbitrary.all({
  /** A push of ours, or a wake: with this many new sets, or with none. */
  kind: Arbitrary.schema(Schema.Literals(["own", "news", "news", "nothing"])),
  count: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
  /** Whether the host names older sets again. */
  again: Arbitrary.schema(Schema.Boolean),
});

// Plants: keep the place in a variable of the module, not in the saved state; save the place of the wake before; save none.
it.effect.prop(
  "O2 the real program, stopped and started again between any two messages, tells each outside set once and in order, in the step that also saves that it did",
  { run: Arbitrary.array(move, { minLength: 1, maxLength: 8 }) },
  ({ run }) =>
    Effect.gen(function* () {
      const ledger = Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger);
      const journal = JournalLedger.layer().pipe(
        Layer.provide(Layer.succeed(RemoteLedger, ledger)),
      );
      let token: Parameters<
        Context.Service.Shape<typeof changerequest.Publish>["call"]
      >[0]["token"];
      /** One life of the program: it takes one message in, and stops. */
      const life = (message: Input, found: changerequest.Found | null = null) =>
        Stream.make(message).pipe(
          program(args),
          Stream.runDrain,
          Effect.provide(journal),
          Effect.provideService(changerequest.Publish, {
            contract: changerequest.publish,
            call: (input) =>
              Effect.sync(() => {
                ({ token } = input);
              }),
          }),
          Effect.provideService(changerequest.Outcome, {
            contract: changerequest.outcome,
            call: () => Effect.succeed(null),
          }),
          Effect.provideService(changerequest.Outside, {
            contract: changerequest.outside,
            call: () => Effect.succeed(found),
          }),
        );
      const steps = Effect.map(
        Stream.runCollect(ledger.read("journal/" + name, Revision.make(0))),
        (rows) =>
          rows.flatMap(({ body }) =>
            Option.toArray(Option.map(readStep(body), ({ record }) => record.msg.value)),
          ),
      );
      const wanted: unknown[] = [];
      const tells = ({ _tag, ...data }: Pushed) => wanted.push({ name: _tag, data });
      const outside: changerequest.Found["sets"][number][] = [];
      let [newest, told, head] = [0, 0, commitOf(0)];
      const pushes = Effect.fnUntraced(function* () {
        const from = { job: "J1", turn: "t1" };
        const patchSet = ++newest;
        const commit = commitOf(patchSet);
        const request = Program.DeliveryId.make("d" + patchSet);
        const commits = [commit] as const;
        yield* life(
          Program.deliver(
            patchSet === 1
              ? { _tag: "propose", data: { ...from, base: head, commits } }
              : { _tag: "push", data: { ...from, parent: head, commits } },
            { id: request },
          ),
        );
        const pushed = { change: 1, patchSet, commit, account: "bot" };
        const answer = { _tag: "pushed", repository, ...pushed } as const;
        yield* life({ _tag: "@published", data: Tool.succeed(token, { request, answer }) });
        head = commit;
        tells({ _tag: "pushed", ...pushed, repository, asker: { ...from, request } });
      });
      yield* pushes();
      for (const { kind, count, again } of run) {
        if (kind === "own") yield* pushes();
        else {
          const fresh = Array.from({ length: kind === "news" ? count : 0 }, () => {
            const patchSet = ++newest;
            return { patchSet, commit: commitOf(patchSet), account: null };
          });
          outside.push(...fresh);
          for (const set of fresh)
            tells({ _tag: "pushed", repository, change: 1, asker: null, ...set });
          told = fresh.at(-1)?.patchSet ?? told;
          yield* life(
            { _tag: "@wake", data: {} },
            fresh.length || again
              ? { repository, change: 1, sets: again ? [...outside] : fresh }
              : null,
          );
          // No cut can come between the news and the place, since one step saves both.
          const last = (yield* steps).at(-1);
          expect(last?.writes).toEqual({ told });
          expect(last?.events ?? []).toHaveLength(fresh.length);
        }
        expect((yield* steps).flatMap(({ events }) => events ?? [])).toEqual(wanted);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { seed: 3838, runs: runsFor({ fast: 30, full: 150 }) } },
);
