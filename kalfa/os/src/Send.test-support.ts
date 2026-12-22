import { type Sender } from "@kalfa/identity";
import { EntryId, Ledger, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Result, Schema, Stream } from "effect";

import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { commands } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

export const id = () => Process.Id.make(crypto.randomUUID());
const text = Program.make("text").pipe(Program.inputs(Schema.Json, () => Effect.void));
export const read = (ledger: Ledger["Service"], stream = "os/sends") =>
  Stream.runCollect(ledger.read(stream, Revision.make(0)));
export const wrap = (ledger: Ledger["Service"], change: (tx: Transaction) => Transaction) =>
  Ledger.of({
    ...ledger,
    transaction: (step) => ledger.transaction((tx) => step(change(tx))),
  });

export const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  programs: readonly Program.Any[] = [text],
  mayStop?: ProcessLedger.MayStop,
  hosted = false,
) {
  const f = yield* fixture(draw, programs, mayStop, undefined, hosted);
  const { project, computer: place, ledger, guest, bind } = f;
  const root = id();
  const content = memoryContent();
  const name = Process.Name.make("t" + draw.id);
  const local = delivery("send" + draw.word);
  const install = Effect.fnUntraced(function* (
    senders: Array.NonEmptyReadonlyArray<Sender> = [guest],
    source = ledger,
    home = place,
    scope = project,
    standIn = false,
    pageRows?: number,
  ) {
    const { runner, client } = yield* stamped(Context.make(Ledger, source), senders);
    const check = standIn
      ? SendDoor.of(() => {
          return Result.succeed({
            project: scope,
            computer: home,
            senders,
            gate: { check: () => Result.void },
          });
        })
      : (yield* bind(senders, source, scope, home)).sendDoor;
    const p = commands(
      runner,
      { project: scope, place: home },
      senders,
      programs,
      root,
      undefined,
      undefined,
      undefined,
      (options) =>
        projectPosts(
          runner,
          home,
          { _tag: "project", project: scope, root },
          senders,
          content,
          options,
          undefined,
          undefined,
          pageRows,
        ).client,
    );
    const run = <A, E, R>(effect: Effect.Effect<A, E, SendDoor | R>) =>
      Effect.provideService(effect, SendDoor, check);
    return { p, run, runner, client, check };
  });
  const built = yield* install();
  const fact = (body: Schema.Json & { readonly _tag: string }) =>
    built.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
      type: body._tag,
      body,
    });
  const start = Effect.fnUntraced(function* (room = "public", program = "text", version?: string) {
    const registration = id();
    const pid = Process.Pid.make(crypto.randomUUID());
    const life = {
      id: registration,
      process: name,
      journal: name + "#" + registration,
      program,
      place,
    };
    yield* fact({
      ...life,
      ...(version === undefined ? {} : { version }),
      _tag: "starting",
      room,
      shutdown: 5,
      request: JSON.stringify(["app", registration]),
    });
    yield* fact({ ...life, _tag: "started", pid });
    return { to: { name, room, id: registration, computer: place }, pid };
  });
  return {
    ...f,
    ...built,
    postContent: content,
    programs,
    root,
    install,
    name,
    local,
    fact,
    start,
    inbox: "inbox/" + name,
  };
});
