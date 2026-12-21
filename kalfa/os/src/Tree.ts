import { ProjectId, Sender } from "@kalfa/identity";
import { type Access, Door, StartRefused, TreeRefused } from "@kalfa/kernel";
import { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Context, Effect, Layer, Redacted, Result, Schema } from "effect";

import { type Listing, reader } from "./Read.ts";
import { SendDoor } from "./Send.ts";
import { stream, strict } from "./TreeLedger.ts";

const binding = Schema.decodeUnknownResult(
  Schema.Struct({
    project: ProjectId,
    computer: Process.Place,
    senders: Schema.NonEmptyArray(Sender),
  }),
  strict,
);

interface Binding {
  readonly project: ProjectId;
  readonly computer: typeof Process.Place.Type;
  readonly senders: readonly Sender[];
}

export class Tree extends Context.Service<
  Tree,
  {
    readonly open: (path: string) => Effect.Effect<typeof Listing.Type, TreeRefused>;
    readonly resume: (read: unknown) => Effect.Effect<typeof Listing.Type, TreeRefused>;
    readonly check: (room: string, action: Access) => Effect.Effect<void, TreeRefused>;
  }
>()("@kalfa/os/Tree") {
  static readonly stream = stream;
  static readonly layer = (input: Binding) => {
    const bound = binding(input);
    return Layer.effectContext(
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const no = () => Effect.fail(new TreeRefused({ reason: "unauthenticated" }));
        const tree = Result.match(bound, {
          onFailure: () => Tree.of({ open: no, resume: no, check: no }),
          onSuccess: ({ project, computer, senders }) =>
            Tree.of(reader(ledger, project, computer, senders)),
        });
        const door = Door.of({
          check: Effect.fn("os.project.start")(function* ({ room }) {
            if (Result.isFailure(bound))
              return yield* new StartRefused({ reason: "unauthenticated" });
            const { project, senders } = bound.success;
            const command = senders[0];
            if (!Sender.guards.command(command))
              return yield* new StartRefused({ reason: "unauthenticated" });
            yield* tree.check(room, "use").pipe(
              Effect.mapError(
                (cause) =>
                  new StartRefused({
                    reason: cause.reason === "ended" ? "denied" : cause.reason,
                    cause: Redacted.make(cause),
                  }),
              ),
            );
            return { project, sender: { ...command }, senders: structuredClone(senders) };
          }),
        });
        const sends = Result.match(bound, {
          onFailure: () =>
            SendDoor.of(() => Result.fail(new TreeRefused({ reason: "unauthenticated" }))),
          onSuccess: ({ project, computer, senders }) => SendDoor.bound(project, computer, senders),
        });
        return Context.make(Tree, tree).pipe(Context.add(Door, door), Context.add(SendDoor, sends));
      }),
    );
  };
}
