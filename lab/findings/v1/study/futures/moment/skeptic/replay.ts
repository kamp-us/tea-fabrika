// Run: node findings/v1/study/futures/moment/skeptic/replay.ts   (from lab/)
import { count, READERS, runAll } from "./resolver.ts";

for (const reader of READERS) {
  const answers = runAll(reader);
  console.log(`\n== reader: ${reader} ==`);
  for (const a of answers)
    console.log(`rev ${a.rev}  ${a.question.padEnd(22)} ${a.score.padEnd(19)} ${a.said}`);
  const c = count(answers);
  console.log(
    `counts: right ${c.right}, honest miss ${c.miss}, wrong and confident ${c.wrong}, total ${c.total} of 24`,
  );
}
