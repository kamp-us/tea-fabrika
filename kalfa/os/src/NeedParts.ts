/** The optional members of a service a program needs, and whether a provider's members fit the program and the project. */
import type { Program } from "@kalfa/program";
import { type Context, Predicate } from "effect";

import { lackingIn, type Provider, suppliedIn } from "./Needs.ts";
import type { StartupHost } from "./Start.ts";

type Need = Program.Declaration["needs"][number];
type Supplying = Pick<StartupHost["Service"], "services" | "optional">;
/** Everything a program could find on a provider beside its contract and its call, on its class too. */
function membersOf(value: object) {
  const found = new Set<PropertyKey>();
  for (let at = value; at && at !== Object.prototype; at = Object.getPrototypeOf(at))
    for (const key of Reflect.ownKeys(at))
      if (key !== "contract" && key !== "call" && (key !== "constructor" || at === value))
        found.add(key);
  return found;
}
export const memberOf = (provider: Provider, key: PropertyKey): unknown =>
  Reflect.get(provider, key);
export const gives = (value: unknown, contract: Program.Operation): value is Provider =>
  Predicate.hasProperty(value, "contract") &&
  value.contract === contract &&
  Predicate.hasProperty(value, "call") &&
  typeof value.call === "function";
/** The optional members this project has of a need's service: those its host names, or else the listed ones its own service has. */
export function optionalOf(
  host: Supplying,
  need: Need,
): Readonly<Record<string, Program.Operation>> {
  const own = suppliedIn(host.services, need);
  return (
    host.optional?.get(need.service.key) ??
    Object.fromEntries(
      Object.entries(need.optional ?? {}).filter(
        ([key, contract]) => own && gives(memberOf(own, key), contract),
      ),
    )
  );
}
/**
 * Why a provider's optional members cannot be passed on, or none when they can: they are the ones the host offers, and the ones the program
 * lists. Any other would be lost to the program without a word. An installed program lists the host's own contracts. A replacement is another
 * build with contracts of its own, so its provider's members have those, as its operation does.
 */
export function misfit(host: Supplying, need: Need, provider: Provider, installed: boolean) {
  const { contract, optional } = need;
  const offered = new Map<PropertyKey, Program.Operation>(Object.entries(optionalOf(host, need)));
  const listed = new Map<PropertyKey, Program.Operation>(Object.entries(optional ?? {}));
  const told = (key: PropertyKey, how: string) =>
    `The provider for ${JSON.stringify(contract.role)} ${how}: ${JSON.stringify(String(key))}.`;
  for (const key of new Set([...offered.keys(), ...membersOf(provider)])) {
    const member = memberOf(provider, key);
    const offer = offered.get(key);
    const wanted = listed.get(key);
    if (member === undefined && !offer) continue;
    if (member === undefined) return told(key, "is missing a part this project offers");
    if (
      !offer ||
      !wanted ||
      (installed && wanted !== offer) ||
      !gives(member, wanted) ||
      membersOf(member).size > 0
    )
      return told(key, "has a part this project does not know");
  }
  return undefined;
}
/**
 * How the project's own services answer all these needs of one role, for a start file's line and a typed one alike: none when they do not, so
 * a process has to. `says` is why they cannot after all, in the words of `misfit`. A process never stands in for them then.
 */
export function ownAnswer(host: Supplying, needs: readonly Need[]) {
  let says: string | undefined;
  for (const need of needs) {
    const own = suppliedIn(host.services, need);
    if (!own) return undefined;
    says ??= misfit(host, need, own, true);
  }
  return { says };
}
/** The first role a program needs that this project does not supply, or supplies with a part that nobody here knows. */
export const missingIn = (
  services: Context.Context<never>,
  declaration: Pick<Program.Declaration, "needs">,
): string | undefined =>
  lackingIn(services, declaration) ??
  declaration.needs.find((need) => misfit({ services }, need, suppliedIn(services, need)!, true))
    ?.contract.role;
