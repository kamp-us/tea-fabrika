// What the laws of the listener's webhook deliveries share: the receiver over the real `hearing`, a change on the local host together with the
// signed delivery GitHub would send of it, what a stop leaves on disk, and the ways to send the listener a delivery GitHub never sent.
import dns from "node:dns";
import { realpath } from "node:fs/promises";

import { RepositoryPath } from "@kalfa/codehost";
import type * as Listening from "@kalfa/fabrika/listener";
import { HumanId, type Signer } from "@kalfa/identity";
import { EntryId, Revision } from "@kalfa/ledger";
import { SendDoor } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema, type Scope, Stream } from "effect";
import { vi } from "vitest";

import { project } from "./CI.test-support.ts";
import type { scene } from "./Listener.project.test-support.ts";
import { type Kind, REPO } from "./Listener.test-support.ts";
import { hearing } from "./Listener.ts";
import {
  answer,
  bytesOf,
  delivered,
  headersOf,
  macLayer,
  options,
  post,
  sign,
} from "./Webhook.test-support.ts";
import { type Listener, receive } from "./Webhook.ts";

export type Lab = Effect.Success<ReturnType<typeof scene>>;
export type App = Effect.Success<ReturnType<Lab["open"]>>;
export type Started = Effect.Success<ReturnType<App["start"]>>;

const repository = Schema.decodeUnknownSync(RepositoryPath.RepositoryPath)(REPO);
export const deliveryId = Schema.decodeUnknownSync(Program.DeliveryId);

/** The account GitHub names in a delivery, as the listener's event carries it. */
export const accountOf = (id: number) => ({
  _tag: "Account" as const,
  account: { id, name: "sender" + id },
});

/** A delivery about one change: its event, GitHub's body, and what the listener is told of it. */
export interface Telling {
  readonly event: string;
  readonly body: Schema.JsonObject;
  readonly message: typeof Listening.Delivered.Encoded;
}

const Change = Schema.Struct({
  _tag: Schema.String,
  title: Schema.String,
  newest: Schema.String,
  description: Schema.String,
});
/** The host's answer to a change request it holds. */
const Held = Schema.Struct({ value: Change });

/**
 * Changes one kind's subject as a person would, and gives the delivery GitHub would send of it. Every change of a law goes through one of
 * these, since the local host names its checks and reviewers by the count of its changes.
 */
export const changing = (local: Lab["local"]) => {
  let changes = 0;
  return Effect.fnUntraced(function* (kind: Kind, sender: number) {
    yield* local.change(kind);
    changes += 1;
    const subject = local.subjects[kind];
    const { commit } = Schema.decodeUnknownSync(Schema.Struct({ commit: Schema.String }))(
      local.subjects.checks,
    );
    const { number } = Schema.decodeUnknownSync(Schema.Struct({ number: Schema.Int }))(
      local.subjects.changeRequest,
    );
    const full_name = REPO;
    const past = {
      repository: { id: 1, full_name },
      sender: { id: sender, login: "sender" + sender, type: "User" },
    };
    const told = (event: string, body: Schema.JsonObject, shows: Schema.JsonObject): Telling => ({
      event,
      body: { ...past, ...body },
      message: { touches: { _tag: "subject", subject }, account: accountOf(sender), shows },
    });
    switch (kind) {
      case "checks": {
        const name = "check" + changes;
        return told(
          "status",
          { sha: commit, state: "success", context: name },
          { name, state: "Passed" },
        );
      }
      case "reviews": {
        const id = 100 + changes;
        const user = { id, login: "account" + id };
        return told(
          "pull_request_review",
          {
            action: "submitted",
            pull_request: { number },
            review: { state: "approved", user, commit_id: commit },
          },
          { _tag: "Approve", reviewer: { id, name: user.login }, commit },
        );
      }
      case "changeRequest": {
        const { _tag, title, newest, description } = Schema.decodeUnknownSync(Held)(
          yield* local.answer(kind),
        ).value;
        return told(
          "pull_request",
          {
            action: "synchronize",
            number,
            pull_request: {
              number,
              state: "open",
              draft: false,
              merged_at: null,
              merge_commit_sha: null,
              title,
              body: description,
              user: { id: 7, login: "account7" },
              head: { ref: "topic", sha: newest, repo: past.repository },
              base: { ref: "main", repo: past.repository },
            },
          },
          { _tag, newest, title },
        );
      }
    }
  });
};

/** The webhook receiver over this life's listener process, by the name it holds. `saving` stands around the save alone. */
export const receiving = Effect.fnUntraced(function* (
  f: Pick<Lab, "door">,
  app: { readonly runner: Pick<App["runner"], "send">; readonly ledger: App["ledger"] },
  name: typeof Process.Name.Type,
  saving: (save: ReturnType<App["runner"]["send"]>) => ReturnType<App["runner"]["send"]> = (save) =>
    save,
) {
  const listener: Listener = yield* hearing(
    { send: (...args) => saving(app.runner.send(...args)) },
    app.ledger,
    name,
  ).pipe(Effect.provideService(SendDoor, f.door));
  const receiver = receive(options(new Map([[repository, listener]])));
  const status = (request: Request) =>
    answer(receiver, request).pipe(Effect.map((reply) => reply.status));
  return {
    /** Sends one rightly signed delivery, and gives the status GitHub is told. */
    deliver: (id: string, { event, body }: Telling) =>
      delivered(event, id, body).pipe(Effect.flatMap(status), Effect.provide(macLayer)),
    /** The same delivery, signed with another secret. */
    forge: (id: string, { event, body }: Telling) =>
      Effect.gen(function* () {
        const bytes = bytesOf(body);
        const signature = yield* sign(bytes, "not the webhook's secret");
        return yield* status(post(headersOf(event, id, signature), bytes));
      }).pipe(Effect.provide(macLayer)),
  };
});

/** Every message the project saved for a process of this name, in order: its entry, whom it is for, who sent it and what it says. */
export const inboxOf = (app: App, name: typeof Process.Name.Type) =>
  Stream.runCollect(app.ledger.read(InboxLedger.streamOf(name), Revision.make(0))).pipe(
    Effect.map((rows) =>
      rows
        .filter((row) => row.type === "addressed")
        .map((row) => ({
          entry: deliveryId(row.id),
          ...Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body),
        })),
    ),
  );

/** The receipts of the project's own sends under one local id. */
export const receiptsOf = (f: Lab, app: App, local: string) =>
  app.runner.find().pipe(
    Effect.provideService(SendDoor, f.door),
    Effect.map((rows) => rows.filter((row) => row.send.local === local).map((row) => row.decision)),
  );

/**
 * The reads of the host one saved message asked for, over the `asked` of every opening given, each once however often it was handed over.
 */
export const readsOf = (entry: string, ...asked: ReadonlyArray<App["asked"]>) =>
  new Set(
    asked
      .flat()
      .filter(({ read }) => read.step === entry)
      .map(({ token }) => token.id),
  ).size;

/** Where a message GitHub never sent comes from. */
export const SOURCES = ["flow", "host", "client", "computer"] as const;
export type Source = (typeof SOURCES)[number];

const Failed = Schema.TaggedStruct("failed", { reason: Schema.String });
/** Why a send was not taken: the error's name, or the reason a member's computer is told. None when it was. */
const whyNot = (outcome: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.match(outcome, {
    onFailure: ({ _tag }) => _tag,
    onSuccess: (told) => Option.getOrUndefined(Schema.decodeUnknownOption(Failed)(told))?.reason,
  });

/**
 * The ways to send the listener a delivery GitHub never sent: as the flow that started it, which sends as itself with the receiver's own
 * senders; as the project host itself, whose own sends never carry the receiver's prefix; as a client of the project's Ledger, which may write
 * a plain inbox entry that is no send at all; and from a member's computer over a real loopback link. The host saves the first three for the
 * listener to judge, and refuses the last unsaved: a listener a typed line started is behind its flow. Gives how many entries were saved, and
 * why none was.
 */
export const forging = Effect.fnUntraced(function* (f: Lab, app: App, { to, target }: Started) {
  const { device, senders, file, door } = f;
  const { gateway } = app.runner;
  if (!device || !gateway) return yield* Effect.die("a member's computer needs the project host");
  const home = yield* Effect.cached(linked(file + "-member", gateway, device));
  const sends: Record<
    Source,
    (
      local: Program.DeliveryId,
      message: Schema.Json,
    ) => Effect.Effect<unknown, { readonly _tag: string }, Scope.Scope>
  > = {
    flow: (local, message) =>
      app.dispatch(target.owner, {
        to,
        local,
        message,
        metadata: { identity: { _tag: "stamped", senders } },
      }),
    host: (local, message) =>
      app.runner.submit(to, local, message).pipe(Effect.provideService(SendDoor, door)),
    client: (local, message) =>
      app.ledger.append(InboxLedger.streamOf(to.name), EntryId.make(local), {
        type: "message",
        body: message,
        metadata: { identity: { _tag: "stamped", senders }, writer: { _tag: "client" } },
      }),
    computer: (local, message) =>
      Effect.flatMap(home, ({ submit }) => submit({ to, local, message })),
  };
  return Effect.fnUntraced(function* (source: Source, local: string, data: Telling["message"]) {
    // (the listener's own reads are answered through the same inbox, so only entries under this id count)
    const own = Stream.runCollect(
      app.ledger.read(InboxLedger.streamOf(to.name), Revision.make(0)),
    ).pipe(
      Effect.map(
        (rows) =>
          rows.filter((row) =>
            row.type === "addressed"
              ? Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body).send.local === local
              : row.id === local,
          ).length,
      ),
    );
    const before = yield* own;
    const outcome = yield* Effect.result(
      sends[source](deliveryId(local), { _tag: "delivered", data }),
    );
    return { refused: whyNot(outcome), saved: (yield* own) - before };
  });
});

const HOST = "listener.local";

/** One member's computer, registered with the project and linked to it over loopback. */
const linked = Effect.fnUntraced(function* <E, R>(
  path: string,
  gateway: NonNullable<App["runner"]["gateway"]>,
  device: Signer<E, R>,
) {
  const home = yield* Effect.promise(async () => {
    const at = path.split("/");
    const last = at.pop();
    return (await realpath(at.join("/"))) + "/" + last;
  });
  // The project's address must end in `.local`, a name only this computer's own answer can give here.
  const { lookup } = dns;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
        if (host !== HOST && host !== "127.0.0.1") throw new Error("unexpected network");
        Reflect.apply(lookup, dns, ["127.0.0.1", ...args]);
      }),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const prepared = yield* Node.prepare(project, HumanId.make("member"), device, home);
  yield* gateway.register(prepared);
  const file = yield* gateway.setup({
    name: "listener",
    hostname: HOST,
    bind: "127.0.0.1",
    port: 0,
  });
  return yield* Node.connectProject(JSON.stringify(file), home);
});
