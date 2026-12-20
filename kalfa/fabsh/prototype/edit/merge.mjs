// Throwaway. Can a clean text merge change what Ada thought she was accepting?
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const guide = readFileSync(".kalfa/guidelines/programs/fabsh.md", "utf8");
const standard = guide.split("```text\n")[1].split("```")[0];
const personal = standard
  .replace("inputs fix builder.fix", "inputs fix builder.fix\n       release merger.ready")
  .replace("approved -> @merger.ready", "approved -> ? -> @merger.ready");
const corrected = personal.replace("fix max 2", "fix max 3");
const dir = mkdtempSync(join(tmpdir(), "proposal-"));
try {
  const paths = [corrected, personal, standard].map((text, i) => {
    const file = join(dir, i + ".fab");
    writeFileSync(file, text);
    return file;
  });
  const merged = execFileSync("git", ["merge-file", "--stdout", ...paths], { encoding: "utf8" });
  const cases = { personal, corrected, standard, merged };
  if (process.argv.includes("--json")) console.log(JSON.stringify(cases));
  else {
    for (const [name, text] of Object.entries(cases)) {
      console.log(
        name,
        text.match(/@reviewer: changes  -> .*max (\d+)/)[1],
        "fixes",
        text.includes("approved -> ?")
          ? "then ask before queueing"
          : "then send approval to Delivery directly",
      );
    }
    console.log("Git merged without a conflict. Review again before saving either file.");
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
