import { source } from "@kalfa/fabrika";
import { compilePack, loadPack } from "@kalfa/os/build";
import { Effect } from "effect";

/** Only this project chooses which reviewed package to install. The result is plain data, for any process to load. */
export const compilePacks = (target: string) => compilePack(source, target);
export const buildPacks = (target: string) => Effect.flatMap(compilePacks(target), loadPack);
