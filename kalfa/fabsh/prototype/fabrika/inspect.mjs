import { pathToFileURL } from "node:url";

import { compile } from "./compile.mjs";
import { readFab } from "./reader.mjs";
import { possible } from "./routes.mjs";

function argumentsOf(declaration) {
  return Object.entries(declaration.args).map(([name, type]) => ({
    name,
    type,
    optional: Object.hasOwn(declaration.defaults ?? {}, name),
    ...(Object.hasOwn(declaration.defaults ?? {}, name)
      ? { default: declaration.defaults[name] }
      : {}),
  }));
}

function operationsOf(contract) {
  return Object.fromEntries(
    ["inputs", "events", "outputs", "settings"].map((key) => [key, contract[key] ?? {}]),
  );
}

// Recheck the current source on each inspection. Only declaration data crosses
// this boundary. A selected name, operation or power is no grant of authority.
export function inspect(name, sources, declarations) {
  const root = compile(name, sources, declarations);
  const steps = [];
  const requirements = [];
  const projectRole = (role) => ({ kind: "project", role });

  function visit(program, declaration, path, bindings, suppliedArgs = {}) {
    const scripted = Object.hasOwn(sources, program);
    steps.push({
      path,
      program,
      ...(declaration.version === undefined ? {} : { version: declaration.version }),
      arguments: argumentsOf(declaration),
      supplied: suppliedArgs,
      requiredPowers: scripted ? [] : [...(declaration.powers ?? [])],
    });
    // A script's checked roles include inherited needs. Visit only its direct
    // uses here, and let recursion record the children at their own paths.
    const directRoles = scripted
      ? Object.fromEntries(
          readFab(sources[program])
            .nodes.filter((node) => node.kind === "requires")
            .map((node) => {
              const role = node.actor.value.slice(1);
              return [role, declarations["@" + role]];
            }),
        )
      : (declaration.roles ?? {});
    for (const [role, contract] of Object.entries(directRoles)) {
      requirements.push({
        path,
        program,
        role,
        selected: bindings[role] ?? projectRole(role),
        operations: operationsOf(contract),
      });
    }
    for (const [alias, step] of Object.entries(declaration.steps ?? {})) {
      const child = step.child ?? declarations[step.name];
      const supplied = Object.fromEntries(
        Object.keys(child.roles ?? {}).map((role) => {
          const selected = step.bindings[role];
          const local = declaration.steps[selected];
          const destination =
            selected === undefined
              ? (bindings[role] ?? projectRole(role))
              : local
                ? { kind: "step", path: [...path, selected], program: local.name }
                : (bindings[selected] ?? projectRole(selected));
          return [role, destination];
        }),
      );
      visit(step.name, child, [...path, alias], supplied, step.args);
    }
  }

  visit(name, root, [name], {});
  return structuredClone({
    help: {
      program: name,
      ...(root.version === undefined ? {} : { version: root.version }),
      arguments: argumentsOf(root),
      ...operationsOf(root),
      roles: Object.keys(root.roles ?? {}),
      requiredPowers: [...(root.powers ?? [])],
    },
    deps: {
      steps,
      requirements,
      routes: Object.fromEntries(
        Object.keys(root.forwards ?? {}).map((key) => [key, possible(root, key, declarations)]),
      ),
    },
  });
}

function show(result) {
  const { help, deps } = result;
  const lines = [help.program];
  for (const arg of help.arguments) {
    lines.push(`  --${arg.name} ${arg.type}${arg.optional ? ` (default ${arg.default})` : ""}`);
  }
  for (const key of ["inputs", "events", "outputs", "settings"]) {
    for (const [operation, schema] of Object.entries(help[key])) {
      lines.push(`  ${key}.${operation} ${JSON.stringify(schema)}`);
    }
  }
  if (help.roles.length)
    lines.push(`  Required roles: ${help.roles.map((role) => "@" + role).join(", ")}`);
  if (help.requiredPowers.length)
    lines.push(`  Required powers: ${help.requiredPowers.join(", ")}`);
  for (const [input, path] of Object.entries(deps.routes)) {
    lines.push(`  ${input} may reach ${path.events.join(", ") || "no public result"}`);
    lines.push(`    Handler behavior unverified: ${path.unverified.join(", ")}`);
  }
  for (const step of deps.steps.slice(1)) {
    lines.push(`${step.path.join(" → ")}  ${step.program}`);
    for (const [arg, value] of Object.entries(step.supplied)) {
      lines.push(`  --${arg} ${value}`);
    }
    for (const arg of step.arguments.filter(
      (arg) => arg.optional && !Object.hasOwn(step.supplied, arg.name),
    )) {
      lines.push(`  --${arg.name} defaults to ${arg.default}`);
    }
    if (step.requiredPowers.length) lines.push(`  Requires ${step.requiredPowers.join(", ")}`);
  }
  for (const need of deps.requirements) {
    const selected =
      need.selected.kind === "project" ? "@" + need.selected.role : need.selected.path.join(" → ");
    lines.push(`${need.path.join(" → ")}  uses @${need.role} from ${selected}`);
    for (const [key, operations] of Object.entries(need.operations)) {
      for (const [operation, schema] of Object.entries(operations)) {
        lines.push(`  ${key}.${operation} ${JSON.stringify(schema)}`);
      }
    }
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { sources } = await import("./sources.mjs");
  const { declarations } = await import("./catalog.mjs");
  const name = process.argv[2];
  if (!name) throw new Error("Use inspect.mjs /packs/fabrika/land");
  console.log(show(inspect(name, sources, declarations)));
}
