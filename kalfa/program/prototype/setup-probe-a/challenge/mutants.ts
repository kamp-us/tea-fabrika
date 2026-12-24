/** One change each: the text in `lib.ts`, which must be there once, and what replaces it. */
export const mutants: Record<string, readonly [string, string]> = {
  none: ["const oncePerLife = ", "const oncePerLife = "],
  "given: setup runs for every handler call": ["lives.has(given)\n        ? Effect.succeed(lives.get(given)!)", "false\n        ? Effect.succeed(lives.get(given)!)"],
  "yield: setup runs for every read": ["if (lives.has(pid)) return lives.get(pid)!;", ""],
  "given: setup kept over a restart": ["(given: object): Effect.Effect<P, never, any> =>\n    Effect.suspend", "(_given: object, given: object = lives): Effect.Effect<P, never, any> =>\n    Effect.suspend"],
  "yield: setup kept for all processes and lives": ["const { pid } = self.value;", 'const pid = self.value.pid && "all";'],
  "given: setup runs at implement": ["const use = oncePerLife(setup);\n  return Program.implement(\n    declaration,\n    wrapped(\n      handlers,\n      (handler, path)", "try { Effect.runSync(setup as never); } catch {}\n  const use = oncePerLife(setup);\n  return Program.implement(\n    declaration,\n    wrapped(\n      handlers,\n      (handler, path)"],
  "given and each: a value that is no function is wrapped": ['typeof value === "function" ? wrap(value as Fn, [...path, String(key)]) : value', 'typeof value === "function" || typeof value === "number" ? wrap(value as Fn, [...path, String(key)]) : value'],
  "given and each: getters are read": ["  typeof value === \"object\" && value !== null\n    ? Object.getOwnPropertyDescriptor(value, key)?.value\n    : undefined;", "  (value as any)?.[key];"],
  "given: a timeout gets no `use`, and the wrong first argument": ['path[0] === "inputs" || path[0] === "timeout" ? [args[0], args[1]] : [args[0]]', 'path[0] === "inputs" ? [args[0], args[1]] : [args[0]]'],
  "given: init and outputs get no `use`": ['              made,\n            ),\n          ),\n    ),', '              ...(path[0] === "inputs" ? [made] : []),\n            ),\n          ),\n    ),'],
};
