// An example project store with no built-in provider. The only implementation
// in this experiment is the in-memory fake in lifecycle.test.ts.
import * as Alchemy from "alchemy";
import * as Provider from "alchemy/Provider";
import { Effect } from "effect";

type Props = { readonly description: string };
type Stored = { readonly id: string };
type ReportStore = Alchemy.Resource<"Example.ReportStore", Props, Stored>;
export const ReportStore = Alchemy.Resource<ReportStore>("Example.ReportStore");

export interface Installer {
  // Only a confirmed absence returns undefined. Refuse another owner's store.
  readonly read: (instance: string) => Effect.Effect<Stored | undefined, "unknown" | "foreign">;
  // Repeats must converge on one physical store for this instance.
  readonly ensure: (instance: string, props: Props) => Effect.Effect<Stored, "unknown" | "foreign">;
  readonly remove: (instance: string, id: string) => Effect.Effect<void, "unknown" | "foreign">;
}

export const reportProvider = (installer: Installer) =>
  Provider.succeed(ReportStore, {
    read: ({ instanceId }) => installer.read(instanceId),
    reconcile: ({ instanceId, news }) => installer.ensure(instanceId, news),
    delete: ({ instanceId, output }) => installer.remove(instanceId, output.id),
  });

export function checkProvider(installer: Installer) {
  const providers = reportProvider(installer);
  const store = ReportStore("Reports", { description: "Build reports" }).pipe(
    Alchemy.RemovalPolicy.retain(),
  );
  const stack = Alchemy.Stack(
    "Custom",
    { providers, state: Alchemy.localState() },
    store.pipe(Effect.asVoid),
  );

  // @ts-expect-error Even a retained store needs a provider with a delete operation.
  const incomplete = Provider.succeed(ReportStore, {
    reconcile: () => Effect.succeed({ id: "one" }),
  });
  // @ts-expect-error The required description is missing.
  const invalid = ReportStore("Reports", {});
  return { stack, incomplete, invalid };
}
