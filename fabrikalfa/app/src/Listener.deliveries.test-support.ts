// What the laws of the listener's webhook deliveries share: the receiver over the real `hearing`, a change on the local host together with the
// signed delivery GitHub would send of it, what a stop leaves on disk, and the ways to send the listener a delivery GitHub never sent.
import dns from "node:dns";
import { realpath } from "node:fs/promises";

import { RepositoryPath } from "@kalfa/codehost";
import type * as Listening from "@kalfa/fabrika/listener";
import { HumanId, type Signer } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { SendDoor } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema, Stream } from "effect";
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
  f: Lab,
  app: App,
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

/** The reads of the host one saved message asked for, each once, however often it was handed over. */
export const readsOf = (app: App, entry: string) =>
  new Set(app.asked.filter(({ read }) => read.step === entry).map(({ token }) => token.id)).size;

/** Where a message GitHub never sent comes from. */
export const SOURCES = ["flow", "host", "computer"] as const;
export type Source = (typeof SOURCES)[number];

/**
 * The ways to send the listener a delivery GitHub never sent: as the flow that started it, which sends as itself with the receiver's own
 * senders; as the project host itself, whose own sends never carry the receiver's prefix; and from a member's computer over a real loopback
 * link. The host saves the first two for the listener to judge. It refuses the third unsaved: a listener a typed line started is behind its
 * flow. Gives what was saved, if anything.
 */
export const forging = Effect.fnUntraced(function* (f: Lab, app: App, { to, target }: Started) {
  const { device, senders, file, door } = f;
  const { gateway } = app.runner;
  if (!device || !gateway) return yield* Effect.die("a member's computer needs the project host");
  const home = yield* Effect.cached(linked(file + "-member", gateway, device));
  const sends = {
    flow: (local: Program.DeliveryId, message: Schema.Json) =>
      app.dispatch(target.owner, {
        to,
        local,
        message,
        metadata: { identity: { _tag: "stamped", senders } },
      }),
    host: (local: Program.DeliveryId, message: Schema.Json) =>
      app.runner.submit(to, local, message).pipe(Effect.provideService(SendDoor, door)),
    computer: (local: Program.DeliveryId, message: Schema.Json) =>
      Effect.flatMap(home, ({ submit }) => submit({ to, local, message })),
  } satisfies Record<Source, unknown>;
  return Effect.fnUntraced(function* (source: Source, local: string, data: Telling["message"]) {
    const before = (yield* inboxOf(app, to.name)).map(({ entry }) => entry);
    const outcome = yield* sends[source](deliveryId(local), { _tag: "delivered", data });
    // (the listener's own reads are answered through the same inbox)
    const saved = (yield* inboxOf(app, to.name)).filter(
      ({ entry, send }) => !before.includes(entry) && send.local === local,
    );
    return { outcome, saved };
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
