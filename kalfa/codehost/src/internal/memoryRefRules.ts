import { Effect, Exit, HashMap, Option, Scope } from "effect";
import { type ReadError, TooMany } from "../Errors.ts";
import type { Name } from "../Read.ts";
import { RefRuleList } from "../RefRule.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type { Most } from "../Settings.ts";

export type MemoryReadName = Name | "refRules";

interface ReadFailures {
  readonly failing: ReadonlyMap<MemoryReadName, ReadError>;
}

interface HeldRefRules extends ReadFailures {
  readonly refRules: HashMap.HashMap<RepositoryPath, RefRuleList>;
}

export const setReadFailure = <Host extends ReadFailures>(
  host: Host,
  name: MemoryReadName,
  error?: ReadError,
): Host => {
  const failing = new Map(host.failing);
  if (error === undefined) failing.delete(name);
  else failing.set(name, error);
  return { ...host, failing };
};

export const replaceRefRules = <Host extends HeldRefRules>(
  host: Host,
  repository: RepositoryPath,
  rules: RefRuleList,
): Host => ({ ...host, refRules: HashMap.set(host.refRules, repository, rules) });

export const readRefRules = <R>(
  get: Effect.Effect<HeldRefRules, never, R>,
  repository: RepositoryPath,
  most: Most,
): Effect.Effect<RefRuleList, ReadError, R> =>
  Scope.make().pipe(
    Effect.flatMap((scope) =>
      Effect.gen(function* () {
        const host = yield* get;
        const failure = host.failing.get("refRules");
        if (failure !== undefined) return yield* Effect.fail(failure);

        const list = Option.getOrElse(HashMap.get(host.refRules, repository), () => RefRuleList.make({ rules: [] }));
        if (list.rules.length > most) return yield* new TooMany({ most });
        return list;
      }).pipe(
        Effect.withSpanScoped("codehost.refRules", { attributes: { "kalfa.codehost.repository": repository } }),
        Scope.provide(scope),
        // Close this read's span with no payload or failure cause while keeping the caller's outcome.
        Effect.ensuring(Scope.close(scope, Exit.void)),
      ),
    ),
  );
