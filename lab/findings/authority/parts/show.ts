/** Prints the experiment for some models. From lab/: node --no-warnings findings/authority/parts/show.ts sql tx ... */
import { drivers } from "../c7/drivers.ts";
import { experiment, line } from "./parts.ts";

/** Runs big enough that the model takes a snapshot in each half. */
const big: Record<string, { two: number; three: number }> = {
  component: { two: 20_000, three: 120_000 },
  ledger: { two: 70_000, three: 600_000 },
};
const names = process.argv.slice(2);
for (const name of names) {
  const load = drivers[name];
  if (load === undefined) throw new Error(`no model "${name}"`);
  const driver = await load();
  for (const shape of [{}, ...(big[name] === undefined ? [] : [big[name]!])]) {
    const { early, late, rows } = await experiment(driver, shape);
    console.log(
      `\n== ${name}${"two" in shape ? ", big notes" : ""}\n   late:  ${line(late)}\n   early: ${line(early)}`,
    );
    for (const { back, gone, moved, part } of rows) {
      if (!moved) {
        console.log(` - ${part}: did not move`);
        continue;
      }
      console.log(
        ` - ${part}\n     put back: ${back!.verdict.toUpperCase()}  ${back!.verdict === "parted" ? line(back!.seen) : ""}\n     emptied:  ${gone!.verdict.toUpperCase()}  ${gone!.verdict === "parted" ? line(gone!.seen) : ""}`,
      );
    }
  }
}
process.exit(0);
