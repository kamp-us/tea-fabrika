/**
 * Lists every test whose answer differs between two runs of `suite.sh`, and counts both.
 * `node findings/v1/x/join2/compare.mjs <join.json> <join2.json>`
 */
import { readFileSync } from "node:fs";

const read = (path) => {
  const all = new Map();
  for (const { assertionResults, message, name } of JSON.parse(readFileSync(path, "utf8"))
    .testResults) {
    const file = name.replace(/^.*?\/lab\//, "");
    if (assertionResults.length === 0) all.set(`${file} > (the file)`, message.split("\n")[0]);
    for (const one of assertionResults) all.set(`${file} > ${one.fullName}`, one.status);
  }
  return all;
};
const [before, after] = [read(process.argv[2]), read(process.argv[3])];
const count = (all) =>
  JSON.stringify([...all.values()].reduce((n, one) => ({ ...n, [one]: (n[one] ?? 0) + 1 }), {}));
console.log(`join  ${count(before)}\njoin2 ${count(after)}`);
for (const key of new Set([...before.keys(), ...after.keys()]))
  if (before.get(key) !== after.get(key))
    console.log(`${key}: ${before.get(key)} -> ${after.get(key)}`);
