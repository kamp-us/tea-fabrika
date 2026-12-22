import { Schema } from "effect";

type Pair = { declaration: unknown; implementation: unknown; version: string };
type Lookup = (key: string) => Schema.Top | undefined;
const loads = new WeakMap<object, Pair & { read: Lookup }>();
const programs = new WeakMap<object, { registration: string; version: string; read: Lookup }>();

// Only a load created by the build owns this evidence. Copying a module's exports
// (even the original pair and version) into another load cannot transfer it.
export function remember(
  load: object,
  { declaration, implementation, version }: Pair,
  states: Iterable<readonly [string, unknown]>,
) {
  const schemas = new Map<string, Schema.Top>();
  for (const [key, schema] of states) {
    if (schemas.has(key) || !Schema.isSchema(schema)) return;
    schemas.set(key, schema);
  }
  loads.set(load, { declaration, implementation, version, read: (key) => schemas.get(key) });
}

export function transfer(load: object, pair: Pair, registration: string, program: object) {
  const saved = loads.get(load);
  if (
    saved &&
    saved.declaration === pair.declaration &&
    saved.implementation === pair.implementation &&
    saved.version === pair.version
  )
    programs.set(program, { registration, version: pair.version, read: saved.read });
}

export function lookup(program: object, registration: string, version: string) {
  const saved = programs.get(program);
  return saved && saved.registration === registration && saved.version === version
    ? saved.read
    : undefined;
}
