"""One room, one active slot, deterministic fault injection. Python 3, no packages."""
from dataclasses import dataclass
from itertools import product


@dataclass
class Job:
    ticket: int
    stage: str = "route"
    due: int = 0


def trial(policy, failure, order="NC", wakes=63, guard=True, index=True,
          bad=1, horizon=24):
    # Accepted deliveries share one durable inbox. A precedes N and C.
    # In the worker case start A committed before the first injected failure.
    name = {"A": "t7", "N": "t7", "C": "t8"}
    poison = ["A"] + [f"P{i}" for i in range(1, bad)]
    name.update({k: k for k in poison[1:]})
    live = {"t7": "A"} if failure == "work" else {}
    pending = {k: Job(i, failure) for i, k in enumerate(poison)}
    pending.update({who: Job(i) for i, who in enumerate(order, bad)})
    answers, attempts, turn = {}, 0, len(pending)

    def tick(t):
        nonlocal attempts, turn
        # A lost wake may cost time. The guard is scheduled outside the worker.
        if not (wakes >> (t % 6) & 1 or guard and t % 4 == 0):
            return
        if not index:  # the common reader dies before it can identify any item
            return
        keys = list(pending)
        if policy in ("fifo", "skip", "prefix"):
            keys = keys[:1]  # fetching one old row before filtering also blocks
        if policy == "workers":
            first = next((k for k in keys if pending[k].stage == "route"), None)
            keys = [k for k in keys if k == first or pending[k].stage == "work"]
        ready = [k for k in keys if pending[k].due <= t]
        if not ready:
            return
        k = min(ready, key=lambda i: pending[i].ticket)
        job = pending[k]
        if policy in ("workers", "prefix", "fair"):
            # The trusted scheduler persists a new turn and a retry time BEFORE
            # running fallible code. A dead attempt loses its slot by next tick.
            job.ticket, job.due = turn, t + 4
            turn += 1
        if k in poison and job.stage == failure and t < horizon:
            attempts += 1
            if policy == "skip":
                del pending[k]  # receipt survives but nobody will revisit it
            return  # "late" only rotates on return. A hard crash never returns.
        if job.stage == "route" and name[k] not in live:
            # One atomic start decision and handoff, with identity k.
            live[name[k]] = k
            pending[k] = Job(turn, "work")
            turn += 1
        else:
            answers[k] = "taken" if job.stage == "route" else "done"
            del pending[k]

    for i in range(horizon):
        tick(i)
    stalled = answers.get("C") != "done"
    lost = set(name) - pending.keys() - answers.keys()
    before = (not stalled, bool(lost), attempts, live.get("t7"), answers.get("N"))
    for i in range(horizon, 2 * horizon):  # lift the injected faults
        tick(i)
    return before, answers


def compare():
    cases = list(product(("NC", "CN"), range(64)))
    print("per fault and policy:", len(cases), "cases. Counts before healing.")
    print("fault policy       t8 done   lost   A attempts range   A settled after fix")
    for fault in ("route", "work"):
        for policy in ("fifo", "workers", "skip", "late", "prefix", "fair"):
            results = [trial(policy, fault, order, wakes) for order, wakes in cases]
            done, lost, tries, owner, rival = zip(*(s for s, _ in results))
            healed = sum("A" in a for _, a in results)
            print(f"{fault:5} {policy:10} {sum(done):8d} {sum(lost):6d}"
                  f" {min(tries):9d}..{max(tries):2d} {healed:19d}")
            progresses = policy in ("skip", "fair") or policy == "workers" and fault == "work"
            assert sum(done) == len(cases) * progresses
            assert sum(lost) == len(cases) * (policy == "skip")
            assert healed == len(cases) - sum(lost)
            if policy == "fair":
                a_first = fault == "work"
                assert set(owner) == ({"A"} if a_first else {"N"})
                assert set(rival) == ({"taken"} if a_first else {"done"})
                for _, answer in results:
                    assert answer == {"A": "done" if a_first else "taken",
                                      "N": "taken" if a_first else "done", "C": "done"}
        for guard, index in [(False, True), (True, False), (True, True)]:
            state, _ = trial("fair", fault, wakes=0, guard=guard, index=index)
            assert state[0] == (guard and index)
    print("All wakes lost, both faults: no guard 0/2, reader down 0/2, guarded 2/2.")
    for horizon in (24, 96):
        state, _ = trial("fair", "route", bad=24, horizon=horizon)
        assert state[0] == (horizon == 96)
        print(f"24 bad inputs, {horizon} ticks: {state[2]} failed attempts, t8 done={state[0]}")


def events(policy):
    # Two ordered events of one source. Their edge holds the old target id.
    # The first fails BEFORE deciding any send. The second is healthy.
    pending = [1, 2]
    live, pinned, history = "old", "old", []

    def consume(event):
        if policy == "ordered" and event != pending[0]:
            return
        target = live if policy == "by-name" else pinned
        history.append((event, target if target == live else "gone"))
        pending.remove(event)

    if policy == "skip":
        pending.remove(1)
    consume(2)
    live = "new"  # final release, then a fresh start under the same t7 name
    for event in pending.copy():  # fix the first defect, then retry what remains
        consume(event)
    return history


if __name__ == "__main__":
    compare()
    expected = {
        "skip": [(2, "old")],
        "by-name": [(2, "old"), (1, "new")],
        "pinned": [(2, "old"), (1, "gone")],
        "ordered": [(1, "gone"), (2, "gone")],
    }
    for policy, trace in expected.items():
        observed = events(policy)
        print(f"events {policy:8}", observed)
        assert observed == trace
