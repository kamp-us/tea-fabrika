import { execFileSync as x } from "node:child_process";
import { writeFileSync } from "node:fs";
const dir = new URL(".", import.meta.url).pathname;
const T = (...a) => x("tmux", ["-L", "fabshtry", "-f", "/dev/null", ...a], { encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try { T("kill-server"); } catch {}
for (const look of ["tokens", "tokens-light"]) {
  T("new-session", "-d", "-s", "try", "-x", "100", "-y", "30", `${process.execPath} ${dir}fabsh-try.mjs live --fast --stop=26 --color=${look}`);
  await sleep(4500);
  T("send-keys", "-t", "try", "-l", "log t7"); T("send-keys", "-t", "try", "Enter"); await sleep(400);
  writeFileSync(`${dir}cap-${look}.txt`, T("capture-pane", "-p", "-t", "try"));
  writeFileSync(`${dir}cap-${look}-esc.txt`, T("capture-pane", "-p", "-e", "-t", "try"));
  T("kill-server");
}
