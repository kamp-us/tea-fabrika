// Throwaway. Writes a copy of the whole pack with every program in the `.of` form, only to time the check on 24 programs and to see which shapes
// of today it cannot follow. `node convert.ts <patched checkout>`, then `node pack.ts <patched checkout> <the copy>`.
import { cpSync, globSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as is from "typescript/unstable/ast/is";
import { API } from "typescript/unstable/sync";
const root = resolve(process.argv[2]!);
const from = join(root, ".kalfa/packs/fabrika");
const to = join(root, "kalfa/program/prototype/setup-probe-b/outall/fabrika");
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true, filter: (file) => !/node_modules|\.turbo|\.test/u.test(file) });
mkdirSync(join(to, "node_modules/@kalfa"), { recursive: true });
for (const name of ["program", "quality"]) symlinkSync(join(root, "kalfa", name), join(to, "node_modules/@kalfa", name));
const api = new API({ cwd: root });
const config = join(to, "tsconfig.json");
const project = api.updateSnapshot({ openProjects: [config] }).getProject(config)!;
for (const file of globSync("**/*.fab.ts", { cwd: to, exclude: (f) => f.includes("node_modules") }).sort()) {
  const source = project.program.getSourceFile(join(to, file))!;
  const declared = source.statements
    .filter(is.isVariableStatement)
    .flatMap((one) => [...one.declarationList.declarations])
    .find(({ name }) => is.isIdentifier(name) && name.text === "implementation");
  const call = declared?.initializer;
  const setup = call && is.isCallExpression(call) ? call.arguments[1] : undefined;
  if (!setup || !is.isObjectLiteralExpression(setup)) {
    console.log(file, setup && is.isCallExpression(setup) ? "has the new form" : "not an object in place");
    continue;
  }
  const text = readFileSync(join(to, file), "utf8");
  const words = (node: { getText(s: typeof source): string }) => node.getText(source);
  const inputs = setup.properties.find((one) => "name" in one && one.name !== undefined && words(one.name) === "inputs");
  const rest = setup.properties.filter((one) => one !== inputs).map(words);
  const table = inputs && is.isPropertyAssignment(inputs) ? words(inputs.initializer) : "inputs";
  const target = words((call as unknown as { arguments: ReadonlyArray<typeof setup> }).arguments[0]!);
  const next = `Program.gen(function* () { return ${target}.of(${table}); }), { ${rest.join(", ")} }`;
  writeFileSync(join(to, file), text.slice(0, setup.getStart(source)) + next + text.slice(setup.end));
}
api.close();
