// An ordinary library: ids that are never reused and survive a restart. It imports the kernel's public face only.
import { Effect, Schema } from "effect";
import { state } from "../kernel.ts";

export const make = (name: string) => {
  const last = state(`sequence/${name}`, { schema: Schema.Int, defaultValue: () => 0 });
  return { name: last.name, next: last.update((n) => n + 1), last: last.get };
};
