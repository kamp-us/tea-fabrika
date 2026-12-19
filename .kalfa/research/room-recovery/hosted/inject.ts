// Only the local test's Durable Object class changes. Its ordinary start, ledger and Waker still come from the repository.
// Inject an uncaught error before the runner can call setAlarm, while retaining a durable count of deliveries.
import { TestRunner as Base } from "FIXTURE";
export { default, Callers, LedgerHost, ThrowingRunner } from "FIXTURE";
export class TestRunner extends Base {
  async alarm(info?: { retryCount: number; isRetry: boolean }) {
    const attempts = this.ctx.storage.kv.get("observed") ?? [];
    attempts.push({
      at: Date.now(),
      retry: info?.retryCount ?? null,
      isRetry: info?.isRetry ?? null,
    });
    this.ctx.storage.kv.put("observed", attempts);
    if (this.ctx.storage.kv.get("blocked"))
      throw new Error("test: fault before the runner can install the guard");
    return super.alarm();
  }
}
