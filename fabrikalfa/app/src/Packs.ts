import { source } from "@kalfa/fabrika";
import type { ProjectId } from "@kalfa/identity";
import { buildPack, compilePack } from "@kalfa/os/build";
import type { Process } from "@kalfa/program";
import type { Effect } from "effect";

/** Only this project chooses which reviewed package to install. */
export const buildPacks = (target: string) => buildPack(source, target);
/** The same package as plain data, for another process to load. */
export const compilePacks = (target: string) => compilePack(source, target);

/** A program that was found in a pack, and the project that its processes run in. */
export interface Found {
  readonly read: { readonly project: ProjectId; readonly computer: typeof Process.Place.Type };
}
type Loaded = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof buildPacks>>["resolve"]>>;
/** Where an installer gets its program: a pack mounted in a project's tree, or the programs that an installed kalfa holds. */
export interface Source<F extends Found, E, R> {
  readonly inspect: (folder: string, name: string) => Effect.Effect<F, E, R>;
  readonly resolve: (found: F) => Effect.Effect<Loaded, E, R>;
}
