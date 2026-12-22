import { expect, it } from "@effect/vitest";
import { type Entry, Position, type Transaction } from "@kalfa/ledger";
import { type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { picture, reader, released, requests } from "./Follow.test-support.ts";
import { direct } from "./RoomFlow.test-support.ts";
import { review, send, setup } from "./ScriptOrder.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const answer = (
  result: Result.Result<typeof Program.FollowReply.Type, { readonly reason: string }>,
) =>
  Result.isFailure(result)
    ? result.failure.reason
    : result.success._tag === "ended"
      ? "ended " + result.success.reason
      : result.success._tag;

const without =
  (stream: string) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    get: (name, key) => (name === stream ? Option.none() : tx.get(name, key)),
    read: (name, after, options) =>
      name === stream ? { entries: [], next: Option.none() } : tx.read(name, after, options),
    head: (name) => tx.head(name === stream ? "os/nothing" : name),
  });

/** Which of the two folders a reader may use. */
const rights = [[], ["vault"], ["vault2"], ["vault", "vault2"]] as const;

for (const [kind, moment] of [
  ["app", "before"],
  ["app", "after"],
  ["room", "before"],
  ["room", "between"],
  ["room", "after"],
] as const)
  it.effect.prop(
    "J11 a job is shown by the folder its program's path named when it was asked for: " +
      kind +
      ", path changed " +
      moment,
    draws,
    (draw) =>
      Effect.gen(function* () {
        for (const ended of [false, true]) {
          const f = yield* direct(draw, kind, moment);
          const asked = moment === "before" ? "vault2" : "vault";
          const other = moment === "before" ? "vault" : "vault2";
          yield* f.say(f.guest, "check --commit c" + draw.word);
          const guest = yield* f.as(f.guest);
          const unrecorded = yield* f.as(f.guest, undefined, without("os/steps"));
          const { read: pin } = yield* (yield* f.browser([f.guest])).open(f.path);
          const drop = (room: string) => f.grant(room, "reader", f.them, "Delete");
          const searches = [{}, { job: "robot" }, { job: f.to.id }];
          const jobs = Effect.forEach(searches, (job) =>
            Effect.map(guest.inspect({ read: pin, ...job }), (found) =>
              found.jobs.map(({ id }) => id),
            ),
          );
          // This follow opens before the path changes.
          yield* f.grant(asked, "reader");
          const early = requests(f.to, "early");
          let { through } = picture(yield* guest.follow(early.open));
          const next = () => guest.follow(early.next(through));

          const changes = {
            renamed: moment === "after" ? f.rename : Effect.void,
            replaced: moment === "after" ? f.replace : Effect.void,
          };
          for (const [path, change] of Object.entries(changes)) {
            yield* change;
            const taken = path === "replaced";
            if (taken) yield* Effect.andThen(f.grant(other, "reader"), drop(other));
            const going = picture(yield* next());
            expect({ path, going: going._tag }).toEqual({ path, going: "updated" });
            through = going.through;
          }
          if (ended) {
            yield* f.end;
            const last = picture(yield* next());
            expect(last._tag).toBe("finished");
            through = last.through;
          }
          yield* drop(asked);
          expect(answer(yield* Effect.result(next()))).toBe("ended access");
          for (const readable of rights) {
            for (const room of readable) yield* f.grant(room, "reader");
            const shown = readable.some((room) => room === asked);
            const view = requests(f.to, ["late", ...readable].join("-"));
            const follow = answer(yield* Effect.result(guest.follow(view.open)));
            // A started job is followed the same way before its room records it.
            const soon = requests(f.to, ["soon", ...readable].join("-"));
            expect(answer(yield* Effect.result(unrecorded.follow(soon.open)))).toBe(follow);
            expect({ ended, readable, follow, jobs: yield* jobs }).toEqual({
              ended,
              readable,
              follow: shown ? (ended ? "finished" : "opened") : "denied",
              jobs: searches.map(() => (shown ? [f.to.id] : [])),
            });
            for (const room of readable) yield* drop(room);
          }
        }
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "J11 a job whose program's path named no folder when it was asked for is shown to nobody",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* direct(draw, "app", "gone");
      const guest = yield* f.as(f.guest);
      const { read: pin } = yield* (yield* f.browser([f.guest])).open(f.path);
      const seen = Effect.fnUntraced(function* (key: string) {
        const follow = answer(yield* Effect.result(guest.follow(requests(f.to, key).open)));
        return { follow, jobs: (yield* guest.inspect({ read: pin })).jobs };
      });
      const nothing = { follow: "denied", jobs: [] };
      expect(yield* seen("room")).toEqual(nothing);
      yield* f.grant("vault", "reader");
      expect(yield* seen("renamed")).toEqual(nothing);
      yield* f.replace;
      yield* f.grant("vault2", "reader");
      expect(yield* seen("replaced")).toEqual(nothing);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J11 a job that no room started was asked for at its start, even when its start carries a room's line",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* direct(draw, "app", "before");
      yield* f.grant("vault2", "reader");
      const [real] = yield* read(f.ledger, "processes/" + f.to.name);
      // A job started from a room job's work can carry that room's line. This one was accepted first of all.
      const flow = { send: { issuer: f.root, local: "earlier" }, to: { ...f.to, id: f.root } };
      const key = keyOf(Schema.decodeUnknownSync(ProcessLedger.Addressed.fields.send)(flow.send));
      const line = { ...real!, stream: "os/sends", id: key, position: Position.make(1) };
      const carry = (row: Entry) =>
        row.id === real!.id ? { ...row, metadata: { ...row.metadata, initiator: { flow } } } : row;
      const guest = yield* f.as(f.guest, undefined, (tx) => ({
        ...tx,
        get: (stream, id) =>
          stream === "os/sends" && id === key
            ? Option.some(line)
            : Option.map(tx.get(stream, id), carry),
        read: (stream, after, options) => {
          const page = tx.read(stream, after, options);
          return { ...page, entries: page.entries.map(carry) };
        },
      }));
      expect(answer(yield* Effect.result(guest.follow(requests(f.to).open)))).toBe("opened");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J11 a room's job whose start does not name its accepted line is unavailable",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* direct(draw, "room");
      yield* f.grant("vault", "reader");
      const own = "processes/" + f.to.name;
      const object = Schema.decodeUnknownSync(Schema.JsonObject);
      const start =
        (change: (flow: Schema.JsonObject) => Schema.Json | undefined) => (row: Entry) => {
          if (row.stream !== own || row.type !== "starting") return row;
          const initiator = object(row.metadata.initiator);
          const flow = change(object(initiator.flow));
          const { flow: _, ...rest } = initiator;
          const next = flow === undefined ? rest : { ...rest, flow };
          return { ...row, metadata: { ...row.metadata, initiator: next } };
        };
      const faults: Record<string, (row: Entry) => Entry> = {
        none: (row) => row,
        "no line": start(() => undefined),
        "another room": start((flow) => ({ ...flow, to: { ...object(flow.to), id: id() } })),
        "a line never accepted": start((flow) => ({
          ...flow,
          send: { ...object(flow.send), local: "never" },
        })),
        "a later line": (row) =>
          row.stream === "os/sends" ? { ...row, position: Position.make(999_999) } : row,
      };
      const answers: Record<string, string> = {};
      for (const [name, fault] of Object.entries(faults)) {
        const guest = yield* f.as(f.guest, undefined, (tx) => ({
          ...tx,
          get: (stream, key) => Option.map(tx.get(stream, key), fault),
          read: (stream, after, options) => {
            const page = tx.read(stream, after, options);
            return { ...page, entries: page.entries.map(fault) };
          },
        }));
        const view = requests(f.to, name.replaceAll(" ", "-"));
        answers[name] = answer(yield* Effect.result(guest.follow(view.open)));
      }
      expect(answers).toEqual({
        none: "opened",
        "no line": "unavailable",
        "another room": "unavailable",
        "a line never accepted": "unavailable",
        "a later line": "unavailable",
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J11 a script and its nested steps are shown by the folders they were chosen from",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const ended of [false, true]) {
        const f = yield* setup(draw, [send, review, "stopped!"], undefined, true);
        const { publish, submit, to, children } = f;
        const ask = reader(f);
        const tree = yield* f.browser();
        const roomOf = (path: string) => Effect.map(tree.open(path), (found) => found.read.room);
        const pack = yield* roomOf("/packs/sample");
        const inner = yield* roomOf("/packs/sample/private");
        for (const room of [pack, inner]) {
          yield* f.change({ _tag: "restricted", room });
          yield* f.setup(room);
        }
        const drop = (room: string) => f.grant(room, "reader", f.them, "Delete");
        const all = [to, ...children].map(({ id }) => id);
        // The alias in the inner folder is the script's last step. It runs one step of its own.
        const [alias] = all.slice(-1);
        for (const room of [pack, inner]) yield* f.grant(room, "reader");
        const early = requests(to, "early");
        const first = picture(yield* ask(early.open));
        expect(first.steps).toHaveLength(all.length + 1);

        const taken = draw.order ? [inner, pack] : [pack, inner];
        const fresh: string[] = [];
        for (const room of taken) {
          const [parent, name] = room === pack ? ["packs", "sample"] : [pack, "private"];
          yield* f.change({ _tag: "renamed", parent, room, name: "old" });
          const next = "new" + fresh.length;
          yield* f.add(parent, next, name, "own");
          yield* f.setup(next);
          fresh.push(next);
        }
        if (ended) {
          yield* publish(0, "last", "c" + draw.word);
          yield* submit("finish");
          yield* released(f, to);
        }
        const going = picture(yield* ask(early.next(first.through)));
        expect(going.steps.map(({ id }) => id)).toEqual(first.steps.map(({ id }) => id));
        for (const readable of [[], fresh, [pack], [inner, ...fresh], [pack, inner]]) {
          for (const room of [pack, inner]) yield* drop(room);
          for (const room of readable) yield* f.grant(room, "reader");
          const view = requests(to, ["late", ...readable].join("-"));
          const reply = yield* Effect.result(ask(view.open));
          const seen = Result.isSuccess(reply) ? picture(reply.success).steps : undefined;
          expect({
            readable,
            follow: answer(reply),
            alias: seen?.some((s) => s.id === alias),
            steps: seen?.length,
          }).toEqual(
            readable.includes(pack)
              ? {
                  readable,
                  follow: ended ? "finished" : "opened",
                  alias: readable.includes(inner),
                  steps: readable.includes(inner) ? all.length + 1 : all.length - 1,
                }
              : { readable, follow: "denied", alias: undefined, steps: undefined },
          );
          for (const room of fresh) yield* drop(room);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);
