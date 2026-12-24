import type { Model } from "./model.ts";

export const names = ["tx", "cluster", "workflow", "eventlog", "sql", "service", "atom", "ideal"] as const;
/** Loads one prototype and nothing of the others, so a cold start pays only for its own imports. */
export const load = async (name: string): Promise<Model> => (await import(`./${name}.ts`)).model;
