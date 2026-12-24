/** One real copy of Notes on a file. Usage: node child.ts <file> <who> <first> <count>. Prints each save it was told is done. */

import * as App from "../host/app.ts";
import * as Disk from "../host/disk.ts";
import * as Notes from "../programs/notes.fab.ts";

const [file, who, first, count] = process.argv.slice(2) as [string, string, string, string];
const program = App.load(Notes);
const app = await App.open(Disk.open(file, "commit", undefined, 5_000), { programs: [program], start: [{ name: "p", program }] });
process.stdout.write("open\n");
for (let i = Number(first); i < Number(first) + Number(count); i++) {
  try {
    const result = await app.send("p", `${who}-${i}`, { _tag: "save", data: { text: `${who}-${i}` } });
    process.stdout.write(`${result} ${who}-${i}\n`);
  } catch (error) {
    process.stdout.write(`refused ${who}-${i} ${(error as Error)?.message ?? error}\n`);
    break;
  }
}
process.exit(0);
