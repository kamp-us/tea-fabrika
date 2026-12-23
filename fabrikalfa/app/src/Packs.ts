import { source } from "@kalfa/fabrika";
import { buildPack, compilePack } from "@kalfa/os/build";

/** Only this project chooses which reviewed package to install. */
export const buildPacks = (target: string) => buildPack(source, target);
/** The same package as plain data, for another process to load. */
export const compilePacks = (target: string) => compilePack(source, target);
