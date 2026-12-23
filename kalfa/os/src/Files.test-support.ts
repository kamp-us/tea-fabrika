import { Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process } from "@kalfa/program";
import { Secrets } from "@kalfa/secrets";
import { Context, Effect, Layer } from "effect";

import { Computer, owner } from "./Computer.ts";
import { setup } from "./Fabsh.test-support.ts";
import { type Fabsh } from "./Fabsh.ts";
import { installFiles } from "./Files.ts";
import { delivery } from "./node.test-support.ts";
import type { PersonalStart } from "./PersonalScript.ts";
import { memoryContent } from "./PostContent.ts";
import { permission, personal } from "./Preparation.ts";
import { laptop } from "./Project.test-support.ts";
import { commands } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { rules, stamped } from "./Writers.ts";

export const profile = { room: "home", name: "profile.fab" };
export const bin = (name: string) => ({ room: "home-bin", name: name + ".fab" });
export const create = (at: typeof profile, text: string, key: string = crypto.randomUUID()) =>
  ({ at, text, request: delivery(key), base: { _tag: "absent" } }) as const;
export const edit = (previous: import("./FileLedger.ts").Saved, text: string) =>
  ({
    ...create({ room: previous.room, name: previous.name }, text),
    base: { _tag: "current", id: previous.id, revision: previous.revision },
  }) as const;
export const leaf = "from /bin use child\nargs --ticket\nchild --ticket $ticket as check";
export const personalHost = Effect.fnUntraced(function* (draw: Parameters<typeof setup>[0]) {
  const f = yield* setup(draw);
  const computer = Computer.cases.personal.make({
    project: f.project,
    owner: f.member,
    place: Process.Place.make("personal"),
  });
  const { secrets } = yield* laptop(f.member);
  const admission = rules([]);
  const ledger = yield* Ledger.pipe(
    Effect.provide(Memory.layer(undefined, admission.list).pipe(Layer.provide(admission.layer))),
  );
  const issuer = yield* owner(ledger, computer);
  // A real laptop prepares before its host opens. Here one ledger does both, so the host's own writer prepares.
  const first = yield* stamped(Context.make(Ledger, ledger), [f.guest]);
  const home = yield* personal(first.runner, issuer).pipe(
    Effect.provideService(Secrets.Secrets, secrets),
    Effect.provide(permission(f.member)),
  );
  const prepared = yield* home.prepare(f.project, f.member, f.other);
  const sender = Sender.cases.computer.make({ key: prepared.key, actsFor: f.member });
  const senders = [sender] as const;
  const { runner, client } = yield* stamped(Context.make(Ledger, ledger), senders);
  const content = memoryContent();
  const starts: PersonalStart[] = [];
  const receive = (start: PersonalStart) =>
    Effect.sync(() => {
      starts.push(start);
      return { _tag: "local" } as const;
    });
  const options = { shell: f.options, tree: f.tree, receive };
  const open = (config: Partial<Parameters<typeof installFiles>[0]> = {}) =>
    installFiles({
      ledger: runner,
      computer,
      issuer,
      prepared,
      senders,
      content,
      ...options,
      ...config,
    });
  const session = yield* open();
  const run = <A, E, R>(effect: Effect.Effect<A, E, SendDoor | R>, door = session.door) =>
    Effect.provideService(effect, SendDoor, door);
  const shell = (host = session, settings: Fabsh = {}) =>
    commands(
      runner,
      computer,
      senders,
      [],
      issuer,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      host.select,
    ).fabsh({ ...f.options, ...settings });
  const prompt = (host = session, settings: Fabsh = {}) =>
    run(shell(host, settings).prompt("/public"), host.door);
  const files = session.files;
  const save = (...args: Parameters<typeof files.save>) => run(files.save(...args));
  const exec = (line: string) => run(shell().exec("/public", line));
  return {
    f,
    session,
    files,
    open,
    computer,
    issuer,
    prepared,
    home,
    senders,
    client,
    runner,
    content,
    starts,
    run,
    shell,
    prompt,
    save,
    exec,
  };
});
