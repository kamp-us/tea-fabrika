import type { Program } from "@kalfa/program";
import { Context, Equal, Predicate } from "effect";

type Need = Program.Declaration["needs"][number];
export type Provider = Program.Provider<Program.Operation>;
/** A declaration keeps its own copy of each contract, so an author's object is the same operation by its fields. */
export const serving = (value: unknown, { contract }: Need): value is Provider =>
  Predicate.hasProperty(value, "call") &&
  typeof value.call === "function" &&
  Predicate.hasProperty(value, "contract") &&
  Object.entries(contract).every(
    ([field, wanted]) =>
      Predicate.hasProperty(value.contract, field) && Equal.equals(value.contract[field], wanted),
  );
/** The project's own service for a need. */
export const suppliedIn = (services: Context.Context<never> | undefined, need: Need) => {
  const own = services && Context.getOrUndefined(services, need.service);
  return serving(own, need) ? own : undefined;
};
/** The first role a program needs that the project itself does not supply. */
export const lackingIn = (
  services: Context.Context<never> | undefined,
  { needs }: Pick<Program.Declaration, "needs">,
): string | undefined => needs.find((need) => !suppliedIn(services, need))?.contract.role;
