import { expect } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Result, Schema } from "effect";

import { commands } from "./Fabsh.test-support.ts";
import { none } from "./Given.test-support.ts";
import { mentionInstaller, type MentionTarget } from "./MentionAccess.ts";
import { recovery } from "./Mentions.ts";
import { delivery, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { transaction } from "./PostLedger.ts";
import { projectPosts } from "./Posts.ts";
import { roomHost } from "./RoomFlow.ts";
import { PostAttempt } from "./RoutingLedger.ts";
import { id, lab, read } from "./Send.test-support.ts";

const payload = Schema.Struct({
  project: ProjectId,
  room: RoomId,
  post: ProcessLedger.Addressed.fields.send,
  content: Schema.String,
});
export const receiver = (wrong = false) => {
  const declaration = Program.make(wrong ? "other" : "receiver", {
    args: {},
    inputs: {
      mention: (wrong ? Schema.Struct({ required: Schema.Number }) : payload).annotate({
        actions: [],
      }),
    },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const registration = "/bin/" + declaration.name;
  const implementation = Program.implement(declaration, { inputs: { mention: () => Effect.void } });
  const program = Result.getOrThrow(
    Program.bind({ declaration, implementation }, { name: registration }),
  );
  return { program, registration, declaration };
};
export const setup = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  installer: "member" | "owner" = "member",
) {
  const good = receiver();
  const other = receiver(true);
  const check = commands("check");
  const generic = Program.make("json").pipe(Program.inputs(Schema.Json, () => Effect.void));
  const programs = [good.program, other.program, check.program, generic];
  const f = yield* lab(draw, programs);
  const computer = { project: f.project, place: f.computer };
  const release = version(draw.word);
  const content = memoryContent();
  const mentionTargets: MentionTarget[] = [];
  const mentions = mentionInstaller(mentionTargets);
  const operator = installer === "owner" ? yield* f.install([f.host]) : f;
  const rooms = roomHost(
    {
      build: undefined,
      computer,
      programs,
      mentions,
      versions: new Map(programs.map((p) => [p, release])),
    },
    operator.runner,
    f.root,
    Context.make(Ledger, f.ledger),
  );
  const registry = yield* Effect.cached(
    rooms
      .recover(operator.p.sendFrom, operator.p.scripts, none)
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, operator.runner),
      ),
  );
  const owner = { _tag: "project", project: f.project, root: f.root } as const;
  const targets = new Map<
    string,
    {
      to: typeof ProcessLedger.Addressed.fields.to.Type;
      registration: string;
      version: string;
      declaration: Program.Declaration;
    }
  >();
  const options = { top: (name: string) => targets.get(name) };
  const start = Effect.fnUntraced(function* (
    alias: string,
    room = "public",
    registration = good.registration,
    flow = false,
    scope?: MentionTarget["scope"],
  ) {
    const name = Process.Name.make(alias);
    const launch = Effect.gen(function* () {
      // A name that was free and is taken again keeps its target, as at an installer.
      if (!mentionTargets.some((one) => one.name === name))
        mentionTargets.push({ name, room, program: good.program, scope: scope! });
      return started(
        yield* (yield* registry).start(
          {
            name,
            room,
            program: good.program,
            version: release,
            ...(flow ? { role: "flow" as const } : {}),
          },
          {
            root: f.root,
            caller: { name: "root", pid: Process.Pid.make(crypto.randomUUID()) },
            id: crypto.randomUUID(),
          },
        ),
      );
    });
    const claim = scope ? yield* launch : undefined;
    const pid = claim?.pid ?? Process.Pid.make(crypto.randomUUID());
    const emit = (body: Schema.Json & { readonly _tag: string }) =>
      f.runner.append(ProcessLedger.streamOf(name), EntryId.make(crypto.randomUUID()), {
        type: body._tag,
        body,
      });
    const registrationId = claim?.id ?? id();
    const life = {
      id: registrationId,
      process: name,
      place: f.computer,
      program: registration,
      journal: name + "#" + registrationId,
    };
    if (!claim) {
      yield* emit({
        ...life,
        _tag: "starting",
        version: release,
        request: JSON.stringify(["app", life.id]),
        room,
        shutdown: 5,
        ...(flow ? { role: "flow" } : {}),
      });
      yield* emit({ ...life, _tag: "started", pid });
    }
    const to = { name, id: life.id, computer: f.computer, room };
    const binding = { to, registration, version: release, declaration: good.declaration };
    targets.set(alias, binding);
    return {
      to,
      binding,
      inbox: "inbox/" + name,
      down: emit({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } }),
      resume: emit({ _tag: "owed", pid }),
      end: emit({ _tag: "ended", pid }),
      exit: emit({ _tag: "released", process: name, id: to.id }),
      register: (scope: MentionTarget["scope"]) =>
        transaction(f.runner, (tx) => mentions.registerTarget(tx, computer, rooms, to, scope)),
    };
  });
  const session = Effect.fnUntraced(function* (
    chain: PostAttempt["senders"] = [f.guest],
    ledger = f.ledger,
  ) {
    const { run, runner } = yield* f.install(chain, ledger);
    const { client, exchange } = projectPosts(
      runner,
      f.computer,
      owner,
      chain,
      content,
      options,
      rooms,
    );
    const view = (room = "public") => run(client.read(room));
    const post = Effect.fnUntraced(function* (
      words: string,
      path = "/public",
      local = delivery(crypto.randomUUID()),
    ) {
      const opened = yield* run(client.open(path));
      const submit = run(client.submit(opened, local, words));
      expect(yield* submit).toMatchObject({ _tag: "posted" });
      const request = Schema.decodeUnknownSync(Schema.Struct({ request: PostAttempt }))(
        (yield* read(f.ledger, "os/post-decisions")).at(-1)?.body,
      ).request;
      return { request, submit, remove: run(client.remove(opened.room, request.send)) };
    });
    return { post, view, run, client, exchange };
  });
  const worker = (ledger = f.ledger, installed = rooms) =>
    recovery(ledger, computer, f.root, content, installed, [f.host]);
  const settle = (request: PostAttempt, ledger = f.ledger, installed = rooms) =>
    Effect.forEach(request.mentions, (m) =>
      worker(ledger, installed).recover(request.send, m.send),
    );
  return {
    ...f,
    ...(yield* session()),
    computer,
    rooms,
    content,
    session,
    worker,
    settle,
    targets,
    options,
    start,
    check,
    good,
    wrong: other,
  };
});
