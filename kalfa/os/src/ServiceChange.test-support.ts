import { expect } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { Process, Program, State, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, DateTime, Effect, Schema, SchemaGetter } from "effect";

import { remember } from "./BuiltProof.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { copy } from "./node.test-support.ts";
import { source, version } from "./Pack.test-support.ts";
import type { Choice } from "./Start.ts";
import { member, until } from "./StartActs.test-support.ts";
import { file, flow, joined, key, lab, name } from "./Startup.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { installation } from "./Versions.ts";
import { rules, stamped } from "./Writers.ts";

/** Waits in real time for what a command's message brings about: the guard checks such a message with real crypto. */
export const arrived = Effect.fnUntraced(function* (done: () => boolean) {
  yield* until(Effect.sync(done));
  expect(done()).toBe(true);
});

export const service = Effect.fnUntraced(function* (
  n: number,
  order: boolean,
  variations: string[] = [],
  mode:
    | "service"
    | "empty"
    | "system"
    | "events"
    | "provider"
    | "members"
    | "range"
    | "filter"
    | "transform"
    | "noRestart" = "service",
  sharedRestarts?: number,
  /** Put the service in a room in `/etc` with access of its own, where a member has only what they are given. */
  closed = false,
) {
  const base = yield* lab(n, 1);
  const room = mode === "system" ? "bin" : closed ? "desk" : "etc";
  const folder = closed ? "/etc/desk" : "/" + room;
  const registration = folder + "/counter";
  const desk = {
    _tag: "added" as const,
    parent: "etc",
    entry: { kind: "room" as const, id: "desk", name: "desk" },
    access: "own" as const,
  };
  const withProvider = mode === "provider" || mode === "members";
  const config = source("config", "board", base.calls);
  const hostContract = {
    role: "provider",
    operation: "watch",
    path: ["tickets"],
    version: "1",
    input: Schema.Int,
    answer: Schema.Int,
    events: {},
  };
  /** The optional members this host offers, by the installed build's contracts. Each later build has its own. */
  const offered = { peek: { ...hostContract, operation: "peek" } };
  const events: unknown[] = [];
  const attempts: Tool.Token<"read", number, never>[] = [];
  const later = Tool.deferred("read", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: (_, __, token) =>
      Effect.sync(() => {
        attempts.push(token);
      }),
  });
  const hooks = {
    before: Effect.void,
    output: Effect.void,
    crash: false,
    timer: false,
    defaults: 0,
    projections: 0,
    /** The host answers every build with the installed build's members. */
    foreign: false,
    /** The actions the project may start this service with. */
    granted: new Set<string>(),
  };
  const shared =
    sharedRestarts === undefined
      ? undefined
      : ProcessLedger.restartAfter(Array.from({ length: sharedRestarts }, () => 0));
  const positive = Schema.Int.check(Schema.makeFilter((value) => value > 0));
  const install = Effect.fnUntraced(function* (kind: string, index: number) {
    const digest = version(n + index);
    const count = State.make("count", {
      schema:
        kind === "negative"
          ? Schema.Int.check(Schema.isLessThan(0))
          : kind === "encoding" || kind === "broken"
            ? Schema.Int.pipe(
                Schema.decodeTo(Schema.Int, {
                  decode: SchemaGetter.transform((value) => {
                    if (kind === "broken") throw new Error("bad codec");
                    return value;
                  }),
                  encode: SchemaGetter.transform((value) => value + 1),
                }),
              )
            : Schema.Int,
      defaultValue: () => {
        hooks.defaults++;
        return 0;
      },
    });
    const extra = State.make("extra", {
      schema: Schema.Struct({ nested: Schema.Int, more: Schema.Int }),
      defaultValue: () => {
        throw new Error("no default");
      },
    });
    const wrong = State.make("extra", {
      schema: kind === "wrong" ? Schema.String : Schema.Struct({ nested: Schema.Int }),
      defaultValue: () => {
        throw new Error("no default");
      },
    });
    const contract = index === 0 ? hostContract : { ...hostContract };
    const members = index === 0 ? offered : { peek: { ...offered.peek } };
    class Watch extends Context.Service<
      Watch,
      Program.Provider<typeof contract> & {
        readonly peek?: Program.Provider<typeof members.peek>;
      }
    >()("test/Watch") {}
    const watch = () => {
      if (mode === "range")
        return Schema.Int.check(Schema.isGreaterThan(kind === "different" ? 1 : 0));
      if (mode === "filter")
        return kind === "different"
          ? Schema.Int.check(Schema.makeFilter((value) => value < 0))
          : positive;
      if (mode === "transform")
        return Schema.Int.pipe(
          Schema.decodeTo(Schema.Int, {
            decode: SchemaGetter.transform((value) => (kind === "different" ? -value : value)),
            encode: SchemaGetter.transform((value) => (kind === "different" ? -value : value)),
          }),
        );
      return kind === "different" ? Schema.Natural : Schema.Int;
    };
    const publishes =
      mode === "events" || mode === "filter" || mode === "transform" || mode === "range";
    const declaration = Program.make("counter", {
      args: { seed: kind === "args" ? Schema.Int.check(Schema.isGreaterThan(n)) : Schema.Int },
      inputs: {
        "@read": later.answer.annotate({ actions: [] }),
        add: (kind === "narrow" ? Schema.Natural : Schema.Int).annotate({ actions: [] }),
      },
      outputs: { value: Schema.Int },
      events: publishes
        ? {
            answered: Schema.Struct({
              checked: Schema.DateTimeUtc,
              answer:
                mode === "range"
                  ? Schema.Int.check(
                      Schema.isBetween({ minimum: 0, maximum: n + 1 }),
                      Schema.isMultipleOf(1),
                    )
                  : Schema.Json,
              watch: watch(),
            }).annotate({ final: kind === "final" }),
          }
        : {},
      startup: { actions: kind === "reader" ? ["read"] : [] },
      needs: withProvider ? ([{ service: Watch, contract, optional: members }] as const) : [],
    });
    const implementation =
      kind === "noTimer"
        ? Program.implement(declaration, {
            inputs: { "@read": () => Effect.void, add: () => Effect.void },
            outputs: () => Effect.succeed({ value: n }),
          })
        : Program.implement(declaration, {
            init: ({ args }) =>
              Effect.gen(function* () {
                events.push(["init", kind, args.seed]);
                if (hooks.timer) yield* Process.startTimer(1000);
                if (mode === "empty") return;
                yield* count.set(args.seed);
                yield* extra.set({ nested: n, more: args.seed });
              }),
            timeout: () =>
              Effect.sync(() => {
                events.push(["timer", kind]);
              }),
            inputs: {
              "@read": (reply) =>
                Effect.sync(() => {
                  events.push(["reply", kind, reply.result]);
                }),
              add: (value, { args }) =>
                Effect.gen(function* () {
                  events.push([
                    kind,
                    value,
                    yield* count,
                    args.seed,
                    (yield* Program.Step).id,
                    yield* ProcessLedger.Recipient,
                  ]);
                  yield* hooks.before;
                  if (publishes)
                    yield* Program.emit(declaration, "answered", {
                      checked: yield* DateTime.now,
                      answer: n,
                      watch: value,
                    });
                  if (withProvider) {
                    const { call, peek } = yield* Watch;
                    yield* call(value);
                    if (mode === "members")
                      events.push([
                        "peek",
                        kind,
                        peek?.contract === members.peek && (yield* peek.call(value)),
                      ]);
                  }
                  if (hooks.crash) {
                    hooks.crash = false;
                    return yield* Effect.die("restart");
                  }
                  if (value === -4) yield* later(n);
                  if (value === -2) return yield* Effect.fail("refused");
                  yield* count.update((v) => v + value);
                }),
            },
            outputs: () => {
              hooks.projections++;
              return Effect.gen(function* () {
                const value = yield* count;
                yield* hooks.output;
                events.push(["out", kind, value]);
                return { value };
              });
            },
          });
    const pair = { version: digest, declaration, implementation };
    const load = Effect.succeed(pair);
    if (kind !== "lazy" && mode !== "empty") {
      const schemas = new Map<string, Schema.Top>([["count", count.schema]]);
      if (kind !== "missing")
        schemas.set("extra", kind === "wrong" || kind === "lossy" ? wrong.schema : extra.schema);
      remember(load, pair, schemas);
    }
    return yield* prepareStartup({
      changes: [
        ...(closed ? [desk] : []),
        { _tag: "added", parent: room, entry: { kind: "program", name: "counter", id: digest } },
        ...(withProvider
          ? [
              {
                _tag: "added" as const,
                parent: room,
                entry: { kind: "program" as const, name: "config", id: version(n + 70) },
              },
            ]
          : []),
      ],
      packs: [],
      restart:
        shared ?? ProcessLedger.restartAfter(mode === "noRestart" && kind === "b" ? [] : [0]),
      direct: [
        {
          room,
          path: registration,
          version: digest,
          load,
        },
        ...(withProvider
          ? [
              {
                room,
                path: "/etc/config",
                version: version(n + 70),
                load: Effect.succeed({ version: version(n + 70), ...config }),
              },
            ]
          : []),
      ],
    });
  });
  const [a, b, c, ...others] = yield* Effect.forEach(["a", "b", "c", ...variations], install);
  const revisions = [b!, c!, ...others].map((i) => i.entries.get(registration)!);
  if (order) revisions.reverse();
  const versions = new Map([
    ...a!.versions,
    ...revisions.map((r) => [r.program, r.version] as const),
  ]);
  const programs = [...versions.keys(), flow];
  const admission = rules(programs, undefined, installation(programs, versions).resolve);
  // The project's own members and tree, so its mail comes from somebody who may use the service's room.
  const { people } = base;
  if (closed) yield* people.change(desk);
  yield* people.grant(room, "user", people.them);
  const raw = yield* joined(programs, people.ledger, installation(programs, versions).resolve);
  const ledger = Context.get(raw, Ledger);
  const human = yield* member(base.host, raw, people.guest, programs);
  const open = (current = a!, replacements = revisions, source = ledger) =>
    openStartup.pipe(
      Effect.provideService(StartupHost, {
        ...base.host,
        installation: current,
        contracts: new Map([["test/Watch", hostContract]]),
        replacements,
        ...(mode === "members"
          ? {
              optional: new Map([["test/Watch", offered]]),
              supply: (choice: Choice, need: Program.Operation) => {
                const provider = base.host.supply(choice, need);
                const own = [a!.entries.get(registration)!, ...revisions]
                  .flatMap((entry) => entry.declaration.needs)
                  .find((n) => n.contract === need);
                const contract = hooks.foreign ? offered.peek : own?.optional?.["peek"];
                return (
                  provider &&
                  contract && {
                    ...provider,
                    peek: {
                      contract,
                      call: (value: unknown) => Effect.succeed(Number(value) * 10),
                    },
                  }
                );
              },
            }
          : {}),
        grants: (tx, scope, path, actions) =>
          base.host.grants(
            tx,
            scope,
            path,
            path === registration ? actions.filter((a) => !hooks.granted.has(a)) : actions,
          ),
        ledger: {
          ...source,
          transaction: (step) =>
            source
              .transaction((tx) => step(base.state.change(tx)))
              .pipe(Effect.tap(() => base.state.ack)),
        },
      }),
    );
  /** The project's owner at a prompt, with every right in the service's room. */
  const controller = Effect.gen(function* () {
    yield* people.setup(room);
    yield* copy(people.ledger, ledger);
    const { computer, root } = base.host;
    const chain = [people.host] as const;
    const { runner } = yield* stamped(raw, chain);
    const bound = yield* controls(computer, chain, approvals().authority);
    return { submit: bound.forRunner(runner, root) };
  });
  const alias = name("counter" + n);
  const summon = (seed: number) =>
    "from " +
    (room === "etc" ? "." : folder) +
    " use counter" +
    (withProvider ? ", config\nsummon config as board" : "") +
    "\nsummon counter --seed " +
    seed +
    (withProvider ? " with { provider: @board }" : "") +
    " as " +
    alias;
  const original = file("initial", summon(n));
  const start = Effect.fnUntraced(function* (p: Effect.Success<typeof openStartup>) {
    const report = (yield* p.deploy(original)).find((r) => r.name === alias);
    if (!report?.actual) return yield* Effect.die(new Error(JSON.stringify(report)));
    const { id } = report.actual;
    const change = {
      request: key("select" + n),
      name: alias,
      id,
      registration,
      from: version(n),
      to: version(n + 1),
    };
    return {
      change,
      report,
      journal: "journal/" + alias + "#" + id,
      facts: ProcessLedger.streamOf(alias),
    };
  });
  const send = (value: number, k = "m" + value) =>
    human.runner.append("inbox/" + alias, key(k), {
      type: "message",
      body: { _tag: "add", data: value },
    });
  return {
    ...base,
    ledger,
    events,
    open,
    a: a!,
    b: b!,
    alias,
    original,
    summon,
    start,
    send,
    /** Sends as a command does, and fails when the message is not accepted. */
    addressed: Effect.fnUntraced(function* (
      id: typeof Process.Id.Type,
      value: number,
      local: string,
    ) {
      const answer = yield* human.send({ name: alias, id, room }, local, {
        _tag: "add",
        data: value,
      });
      if (answer._tag !== "accepted") return yield* Effect.fail(answer);
    }),
    hooks,
    attempts,
    reply: () =>
      human.runner.append("inbox/" + alias, key("answer"), {
        type: "message",
        body: {
          _tag: "@read",
          data: Schema.encodeSync(Schema.toCodecJson(later.answer))(Tool.succeed(attempts[0]!, n)),
        },
      }),
    revisions,
    admission,
    human,
    controller,
  };
});
