import { Membership, type ProjectId, Sender } from "@kalfa/identity";
import { Door, StartRefused } from "@kalfa/kernel";
import { Model, Permission, Relation, RelationshipStore } from "@kalfa/permissions";
import { Effect, Layer, Option, Redacted } from "effect";

export const model = Model.make("os")
  .type("human", {})
  .type("room", {
    relations: { user: Relation.many(["human"]) },
    permissions: { use: (r) => r.union("user") },
  });

class MayUse extends Permission<MayUse>()("@kalfa/os/MayUse", {
  model,
  on: "room",
  permission: "use",
}) {}

/** The trusted host supplies the project and the result of SignIn.check. Neither is a request field. */
export const layer = (project: ProjectId, caller: Sender | undefined) => {
  const command =
    caller !== undefined && Sender.guards.command(caller)
      ? Sender.cases.command.make({ key: caller.key, actsFor: caller.actsFor })
      : undefined;
  return Layer.effect(
    Door,
    Effect.gen(function* () {
      const members = yield* Membership;
      const store = yield* RelationshipStore;
      return Door.of({
        check: Effect.fn("os.check")(function* ({ room }) {
          if (command === undefined) return yield* new StartRefused({ reason: "unauthenticated" });
          const now = yield* members.view.pipe(
            Effect.mapError(
              (cause) => new StartRefused({ reason: "unavailable", cause: Redacted.make(cause) }),
            ),
          );
          const current = now.pipe(
            Option.filter((value) => value.id === project),
            Option.flatMap((value) => value.sender(command.key)),
          );
          if (
            Option.isNone(current) ||
            !Sender.guards.command(current.value) ||
            current.value.actsFor !== command.actsFor
          ) {
            return yield* new StartRefused({ reason: "unauthenticated" });
          }
          yield* MayUse.check(`human:${command.actsFor}`, `room:${room}`).pipe(
            Effect.provideService(RelationshipStore, store),
            Effect.mapError(
              (cause) =>
                new StartRefused({
                  reason: cause._tag === "Denied" ? "denied" : "unavailable",
                  cause: Redacted.make(cause),
                }),
            ),
          );
          return { project, sender: command };
        }),
      });
    }),
  );
};
