/**
 * The smallest host of today's product: named processes on one Ledger, brought back by `ProcessLedger.recover`, with
 * connections between them. It uses the two public entry points, `@kalfa/program` and `@kalfa/program/ledger`.
 *
 * `connect` is the lab's own. `@kalfa/program` has no connection: the product keeps them in `@kalfa/os`
 * (`Connections.ts`, `Routing.ts`, `RoutingLedger.ts`), as saved lines that a room's flow runs. This one keeps their two
 * rules: an event is read from the sender's saved steps, and each delivery has one id that never changes.
 */
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program, type Journal, type Supervisor } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Layer, Option, Result, Schedule, Schema, Scope } from "effect";

import type { Disk } from "./disk.ts";

export interface Event {
  readonly name: string;
  readonly data: any;
  /** The same for the same event at every read: its place on the ledger, and its number in its step. */
  readonly key: string;
}

export interface Connection {
  readonly from: string;
  readonly event: string;
  readonly to: string;
  readonly input: string;
  readonly map: (data: any) => Schema.Json;
}

/** A declared pair, bound and supervised as the product's hosts do it. */
export const load = (pair: { readonly declaration: any; readonly implementation: any }): Program.Any =>
  Program.supervise(Result.getOrThrow(Program.bind({ declaration: pair.declaration, implementation: pair.implementation }) as Result.Result<any, any>), {
    restart: Schedule.max([Schedule.spaced("5 millis"), Schedule.recurs(3)]),
  }) as Program.Any;

export interface Start {
  readonly name: string;
  readonly program: Program.Any;
  readonly args?: unknown;
}

type Services = Ledger | RemoteLedger | Journal | Supervisor;

export const open = async (
  disk: Disk,
  options: {
    readonly programs: ReadonlyArray<Program.Any>;
    readonly start: ReadonlyArray<Start>;
    readonly connections?: ReadonlyArray<Connection>;
    /** What the programs declare they need. */
    readonly services?: Context.Context<never>;
    readonly version?: string;
    readonly place?: string;
    /** The request each start is made under. The same request gets the first answer again, for good. */
    readonly request?: string;
    /** `root` is a shared service of the host. Left out, it is an ordinary job. */
    readonly role?: "root";
    readonly extra?: Partial<Parameters<typeof ProcessLedger.recover>[0]>;
  },
) => {
  const version = options.version ?? "1";
  const scope = Effect.runSync(Scope.make());
  const layer = Layer.mergeAll(JournalLedger.layer(), SupervisorLedger.layer).pipe(Layer.provideMerge(disk.layer));
  const dead = Promise.withResolvers<never>();
  dead.promise.catch(() => undefined);
  const close = () => Effect.runPromise(Effect.exit(Scope.close(scope, Exit.void))).then(() => undefined);
  const kill = async () => {
    disk.kill();
    dead.reject(new Error("this copy was killed"));
    await close();
  };
  const orKilled = <A>(work: Promise<A>): Promise<A> => {
    work.catch(() => undefined); // Whoever asked hears of the kill. What the dying copy still tried is nobody's to handle.
    if (disk.dead()) return Promise.reject(new Error("this copy was killed"));
    const watch = new Promise<never>((_, reject) => {
      const look = setInterval(() => {
        if (disk.dead()) {
          clearInterval(look);
          reject(new Error("this copy was killed"));
          void kill();
        }
      }, 1);
      void work.then(
        () => clearInterval(look),
        () => clearInterval(look),
      );
    });
    return Promise.race([work, dead.promise, watch]);
  };

  try {
    const context = (await Effect.runPromise(Layer.buildWithScope(layer, scope))) as Context.Context<Services>;
    const ledger = Context.get(context, Ledger);
    const base = Context.add(Context.merge(context, options.services ?? Context.empty()), Scope.Scope, scope);
    let around = base as Context.Context<any>;
    const run = <A, E>(effect: Effect.Effect<A, E, any>): Promise<A> =>
      Effect.runPromise(Effect.provideContext(effect, around) as Effect.Effect<A, E>);
    const service = await run(
      ProcessLedger.recover({
        place: Process.Place.make(options.place ?? "lab"),
        programs: options.programs,
        versions: new Map(options.programs.map((program) => [program, version])),
        ...options.extra,
      } as never) as Effect.Effect<any>,
    );
    // A started process takes the services of the call that starts it, and its steps may start processes too.
    around = Context.add(around, Process, service as never);
    const programOf = new Map(options.start.map(({ name, program }) => [name, program]));
    const idOf = new Map<string, any>();
    for (const { name, program, args } of options.start) {
      const answer = await run(
        service.startChild(
          { name: Process.Name.make(name), program, version, ...(options.role ? { role: options.role } : {}), ...(args === undefined ? {} : { args }) },
          { id: `${options.request ?? "start"}-${name}` },
        ) as Effect.Effect<any>,
      );
      if (answer._tag !== "started") throw new Error(`${name} did not start: ${JSON.stringify(answer)}`);
      idOf.set(name, answer.id);
    }

    /** Every event a process has said, by the product's own reader, which checks the whole journal at each call. */
    const publications = (name: string): Promise<ReadonlyArray<Event>> =>
      run(
        Effect.gen(function* () {
          const read = yield* ledger.transaction((tx) => ({
            view: ProcessLedger.publications(tx, {
              name: Process.Name.make(name),
              id: idOf.get(name),
              version,
              program: programOf.get(name)!,
            }),
          }));
          const view = Option.getOrThrow(yield* read.view);
          return view.events.flatMap((one) =>
            one.event._tag === "ended"
              ? []
              : [{ name: one.event.name, data: one.event.data, key: `${one.position}.${one.index}` }],
          );
        }),
      );

    /**
     * The same events, and the end of each step, from the rows added since the last read. `test/host.test.ts` holds it
     * to `publications`. A saved `step_ok` is a step that is durably done: the product never runs it again.
     */
    interface Tail {
      after: number;
      readonly events: Array<Event>;
      readonly ended: Map<string, "done" | "dropped">;
    }
    const tails = new Map<string, Tail>();
    const journalOf = (name: string) => `journal/${name}#${idOf.get(name)}`;
    const tailOf = async (name: string): Promise<Tail> => {
      const tail: Tail = tails.get(name) ?? { after: 0, events: [], ended: new Map() };
      tails.set(name, tail);
      const rows = await run(
        ledger.transaction((tx) => {
          const found = [];
          for (let after = Option.some(Revision.make(tail.after)); Option.isSome(after); ) {
            const page = tx.read(journalOf(name), after.value);
            found.push(...page.entries);
            after = page.next;
          }
          return found;
        }),
      );
      for (const row of rows as ReadonlyArray<any>) {
        if (row.revision <= tail.after) continue; // Another read got here first.
        tail.after = row.revision;
        const msg = row.body?.record?.msg;
        if (msg?._tag === "step_err") tail.ended.set(msg.cmd.id, "dropped");
        if (msg?._tag !== "step_ok") continue;
        tail.ended.set(msg.cmd.id, "done");
        for (const [index, event] of (msg.value.events ?? []).entries())
          tail.events.push({ name: event.name, data: event.data, key: `${row.position}.${index}` });
      }
      return tail;
    };
    const events = async (name: string): Promise<ReadonlyArray<Event>> => [...(await tailOf(name)).events];

    interface Waiter {
      readonly id: string;
      readonly resolve: (result: "done" | "dropped") => void;
      readonly reject: (error: unknown) => void;
    }
    const waiting = new Map<string, Array<Waiter>>();
    const watching = new Set<string>();
    /** One reader for each process, whoever waits: it reads on each time the journal grows. */
    const watch = async (name: string) => {
      if (watching.has(name)) return;
      watching.add(name);
      const list = waiting.get(name)!;
      try {
        while (list.length > 0) {
          const { after, ended } = await tailOf(name);
          for (const waiter of [...list]) {
            const result = ended.get(waiter.id);
            if (result === undefined) continue;
            list.splice(list.indexOf(waiter), 1);
            waiter.resolve(result);
          }
          if (list.length > 0)
            await run(Effect.timeoutOption(ledger.wait(journalOf(name), Revision.make(after)), "200 millis"));
        }
      } catch (error) {
        for (const waiter of list.splice(0)) waiter.reject(error);
      } finally {
        watching.delete(name);
      }
      if (list.length > 0) void watch(name);
    };

    /** Appends to the inbox under the caller's id. The ledger keeps one entry for one id. */
    const post = (name: string, id: string, message: { readonly _tag: string; readonly data: unknown }) =>
      run(service.send(Process.Name.make(name), message, { id }) as Effect.Effect<void>);

    const settled = (name: string, id: string) =>
      new Promise<"done" | "dropped">((resolve, reject) => {
        const list = waiting.get(name) ?? [];
        waiting.set(name, list);
        list.push({ id, resolve, reject });
        void watch(name);
      });

    /** How many events of each sender this copy has carried. A new copy starts at 0: the ids make a second time harmless. */
    const carried = new Map<Connection, number>();
    let turn: Promise<void> = Promise.resolve();
    const carryAll = async () => {
      for (const connection of options.connections ?? []) {
        const said = await events(connection.from);
        for (const event of said.slice(carried.get(connection) ?? 0)) {
          if (event.name === connection.event) {
            const id = `connection:${connection.from}:${event.key}`;
            await post(connection.to, id, { _tag: connection.input, data: connection.map(event.data) });
            await settled(connection.to, id);
          }
          carried.set(connection, (carried.get(connection) ?? 0) + 1);
        }
      }
    };
    const settle = () => {
      turn = turn.then(carryAll, carryAll);
      return orKilled(turn);
    };

    return {
      run,
      ledger,
      service,
      idOf,
      events: (name: string) => orKilled(events(name)),
      publications: (name: string) => orKilled(publications(name)),
      post: (name: string, id: string, message: { readonly _tag: string; readonly data: unknown }) =>
        orKilled(post(name, id, message)),
      send: (name: string, id: string, message: { readonly _tag: string; readonly data: unknown }) =>
        orKilled(post(name, id, message).then(() => settled(name, id))),
      settle,
      kill,
      close,
    };
  } catch (error) {
    await kill();
    throw error;
  }
};
export type App = Awaited<ReturnType<typeof open>>;
