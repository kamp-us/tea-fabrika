import { Effect } from "effect";

/** Hashes that WebCrypto has not answered. They run on Node's own threads, and Node lists them nowhere. */
const hashes = new Set<Promise<unknown>>();
{
  const { digest } = crypto.subtle;
  crypto.subtle.digest = (...asked: Parameters<typeof digest>) => {
    const answer = digest.apply(crypto.subtle, asked);
    const over = () => hashes.delete(answer);
    hashes.add(answer);
    answer.then(over, over);
    return answer;
  };
}

/** Far more turns than any law takes. */
const most = 100_000;

/**
 * Let everything that can run at this time run. The clock stands still. A fiber that can go on has asked Node for a turn, so this ends when no
 * turn is asked for and no hash is out: it waits for no real time, and a busy machine changes nothing. It sees no file, timer or socket: a
 * world that waits for one of those needs another wait. A test that keeps the loop busy itself never comes to rest, and this says so.
 */
export const still = Effect.promise(async () => {
  for (let turns = 0, quiet = 0; quiet < 2; turns++) {
    if (turns === most) throw new Error("this test never comes to rest");
    await Promise.allSettled(hashes);
    await new Promise<void>((done) => setImmediate(done));
    const busy = hashes.size > 0 || process.getActiveResourcesInfo().includes("Immediate");
    quiet = busy ? 0 : quiet + 1;
  }
});
