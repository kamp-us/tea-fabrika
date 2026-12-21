import { source } from "@kalfa/fabrika";
import { buildPack } from "@kalfa/os/build";

/** Only this project chooses which reviewed package to install. */
export const buildPacks = (target: string) => buildPack(source, target);
