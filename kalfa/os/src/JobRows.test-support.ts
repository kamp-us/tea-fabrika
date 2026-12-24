import { child, EntryId, EntryName, Ledger, StorageFailed, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Redacted, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { bare } from "./Given.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { type JobQuery, type JobReply, type JobRow } from "./RoutingLedger.ts";
import { setup as scripts, stream, success } from "./ScriptOrder.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands, digest, keyOf, placeMail } from "./Send.ts";
import { installation } from "./Versions.ts";

type Draw = Parameters<typeof scripts>[0];
type Job = { id: typeof Process.Id.Type; name: typeof Process.Name.Type };
type Senders = Parameters<typeof commands>[2];
type Between = (seen: ReadonlySet<string>) => Effect.Effect<unknown, unknown>;

const declaration = Program.make("tool", {
  args: {},
  inputs: { note: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
});

/** Script jobs that run in `public`, each with a saved start in the room, and one native tool in a room of its own. */
export const setup = Effect.fnUntraced(function* (
  draw: Draw,
  routes: readonly string[],
  separate: boolean | number = false,
) {
  const release = version(draw.word + 7);
  const tool = Result.getOrThrow(
    Program.bind(
      {
        declaration,
        implementation: Program.implement(declaration, { inputs: { note: () => Effect.void } }),
      },
      { name: "/public/secret/tool" },
    ),
  );
  const f = yield* scripts(draw, routes, undefined, separate, undefined, [tool]);
  const computer = { project: f.project, place: f.computer };
  yield* f.add("public", "secret", "secret", "own");
  yield* f.setup("secret");
  /** What the room's flow saves once it has started a job for a typed line. */
  const save = Effect.fnUntraced(function* (
    job: Job,
    senders: Senders = [f.guest],
    room = "public",
  ) {
    const { runner } = yield* f.install(senders);
    const send = { issuer: id(), local: delivery(crypto.randomUUID()) };
    const flow = { name: Process.Name.make("rooms/flow"), id: id(), computer: f.computer, room };
    yield* runner.append("os/steps", keyOf(send), {
      type: "decision",
      body: {
        to: flow,
        send,
        entry: EntryId.make(send.local),
        senders,
        result: { _tag: "started", to: { ...flow, name: job.name, id: job.id } },
      },
    });
  });
  /** A job of the tool, live with nothing said yet. */
  const native = Effect.fnUntraced(function* (key: string, room = "public") {
    const job = { id: id(), name: Process.Name.make("tool" + key) };
    const life = {
      id: job.id,
      process: job.name,
      journal: job.name + "#" + job.id,
      program: "/public/secret/tool",
      place: f.computer,
    };
    const facts = ProcessLedger.streamOf(job.name);
    const { runner } = yield* f.install([f.guest]);
    const entry = (stream: string, key: EntryId, type: string, body: Schema.Json) =>
      runner.append(stream, key, { type, body });
    yield* entry(facts, EntryId.make("starting:" + job.id), "starting", {
      ...life,
      version: release,
      _tag: "starting",
      room,
      shutdown: 5,
      request: JSON.stringify(["app", job.id]),
    });
    yield* entry(stream(job), child(EntryName.make("opened"), EntryId.make("1")), "opened", {
      record: { _tag: "opened", count: 1, id: job.id },
    });
    yield* entry(facts, EntryId.make("started:" + job.id), "started", {
      ...life,
      _tag: "started",
      pid: crypto.randomUUID(),
    });
    return { ...job, room, computer: f.computer };
  });
  /** Another life of such a job, as a project that opens again saves it. */
  const again = Effect.fnUntraced(function* (job: Job) {
    const facts = ProcessLedger.streamOf(job.name);
    const { runner } = yield* f.install([f.guest]);
    const last = (yield* read(f.ledger, facts)).findLast(({ type }) => type === "started")!;
    const life = Schema.decodeUnknownSync(Schema.JsonObject)(last.body);
    const pid = crypto.randomUUID();
    yield* runner.append(facts, EntryId.make("started:" + pid), {
      type: "started",
      body: { ...life, pid },
    });
  });
  /** What the project saves when it takes a line that somebody typed to such a job. */
  const typeTo = Effect.fnUntraced(function* (
    job: typeof ProcessLedger.Addressed.fields.to.Type,
    text: string,
    senders: Senders = [f.guest],
    message: Schema.Json = { _tag: "note", data: {} },
  ) {
    const { runner } = yield* f.install(senders);
    const send = { issuer: id(), local: delivery(crypto.randomUUID()) };
    const readers = readersOf(senders);
    const request = {
      send,
      project: f.project,
      home: f.computer,
      requester: readers[0],
      senders: readers,
      to: job,
      sourceHash: yield* digest(text),
    };
    const claim = { ...request, fingerprint: yield* digest({ ...request, message }) };
    yield* runner.transaction((tx) =>
      tx.append("os/sends", keyOf(send), {
        type: "decision",
        body: { ...claim, decision: placeMail(tx, claim, job, message, {}), source: text },
      }),
    );
  });
  const reader = Effect.fnUntraced(function* (
    senders: Senders = [f.guest],
    options: {
      readonly alter?: (tx: Transaction) => Transaction;
      /** Runs after each transaction, with the streams read so far. */
      readonly between?: Between;
      /** Says which transactions the store loses. */
      readonly lose?: () => boolean;
      readonly path?: string;
      /** The processes whose program version this host does not have. */
      readonly lacks?: readonly string[];
    } = {},
  ) {
    const { alter = (tx) => tx, between, lose, path = "/public", lacks = [] } = options;
    const host = yield* f.install(senders);
    const selected = installation(f.plan.programs, f.plan.versions);
    const seen = new Set<string>();
    const base = wrap(host.runner, (tx) => {
      const changed = alter(tx);
      return {
        ...changed,
        read: (name, after, settings) => {
          seen.add(name);
          return changed.read(name, after, settings);
        },
      };
    });
    const ledger = Ledger.of({
      ...base,
      transaction: (step) =>
        Effect.suspend(() =>
          lose?.()
            ? Effect.fail(new StorageFailed({ cause: Redacted.make("offline") }))
            : base.transaction(step),
        ).pipe(Effect.tap(() => (between ? Effect.orDie(between(seen)) : Effect.void))),
    });
    const raw = Context.make(Ledger, f.ledger);
    const rooms = {
      ...roomHost(
        {
          build: undefined,
          computer,
          flow: shared,
          programs: f.plan.programs,
          versions: f.plan.versions,
        },
        host.runner,
        f.root,
        raw,
      ),
      executable: bare((start: Parameters<typeof selected.executable>[0]) =>
        lacks.includes(start.id)
          ? undefined
          : start.program === "/public/secret/tool"
            ? tool
            : selected.executable(start),
      ),
    };
    const posts = (settings?: Parameters<typeof projectPosts>[5]) =>
      projectPosts(
        ledger,
        f.computer,
        { _tag: "project", project: f.project, root: f.root },
        senders,
        f.postContent,
        settings,
        rooms,
      ).client;
    const { fabsh } = commands(
      ledger,
      computer,
      senders,
      f.plan.programs,
      f.root,
      undefined,
      undefined,
      rooms.executable,
      posts,
    );
    const client = posts();
    const pin = yield* host.run(client.open(path));
    const follow = delivery(crypto.randomUUID());
    const ask = (query: Partial<JobQuery> = { history: true }) =>
      host.run(client.followJobs({ read: pin, follow, ...query }));
    /** Ask until a reply is not full, as a prompt does. */
    const all = Effect.fnUntraced(function* (query: Partial<JobQuery> = { history: true }) {
      const rows: JobRow[] = [];
      let reply: JobReply;
      let after = query.after;
      do {
        reply = yield* ask({ ...query, ...(after ? { after } : {}) });
        rows.push(...reply.rows);
        after = reply.after;
      } while (reply.more);
      return { rows, after };
    });
    const change = (_tag: "join" | "leave") =>
      Effect.gen(function* () {
        const { state } = yield* client.membership(pin);
        yield* client.change({
          _tag,
          read: pin,
          expected: state.revision,
          local: delivery(crypto.randomUUID()),
          sentAt: 0,
        });
      }).pipe(host.run);
    const [join, leave] = [change("join"), change("leave")];
    return { ask, all, join, leave, pin, follow, run: host.run, shell: fabsh({}) };
  });
  const event = Schema.Union([
    Schema.Struct({ name: Schema.String }),
    Schema.Struct({ reason: Schema.Struct({ _tag: Schema.String }) }),
  ]);
  // A script saves the original sender beside an event it passes on.
  const events = Schema.Array(Schema.Union([event, Schema.Struct({ event })]));
  /** What each step said, taken from its raw journal and put in the Ledger's own order. */
  const said = Effect.fnUntraced(function* (jobs: readonly (Job & { readonly label: string })[]) {
    const lines = yield* Effect.forEach(jobs, (job) =>
      Effect.map(read(f.ledger, stream(job)), (entries) =>
        entries.flatMap(({ body, position }) => {
          if (!Schema.is(success)(body)) return [];
          const list = body.record.msg.value.events ?? [];
          return Schema.decodeUnknownSync(events)(list)
            .map((item) => ("event" in item ? item.event : item))
            .map((event) => ({
              position,
              text: job.label + ("name" in event ? event.name : `ended (${event.reason._tag})`),
            }));
        }),
      ),
    );
    return lines.flat().sort((a, b) => a.position - b.position);
  });
  const labels = ["left", "right", "sink"];
  const steps = ({ to, children }: { to: Job; children: readonly Job[] }) => [
    { ...to, label: "" },
    ...labels.map((label, i) => ({ ...children[i]!, label: label + ": " })),
  ];
  return { ...f, save, native, again, typeTo, reader, said, steps };
});

/** The lines a step says itself. Its first work is told by the runner and has no event. */
export const spoken = (rows: readonly JobRow[]) =>
  rows
    .filter(({ text }) => !text.endsWith("running"))
    .map(({ position, text }) => ({ position, text }));
