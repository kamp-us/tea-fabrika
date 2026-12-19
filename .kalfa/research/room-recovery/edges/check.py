"""One source, one matching event type, one edge. Each numbered event is distinct."""


def decide(saved, event, after, target):
    # An empty tuple records a notice. An absent key means we have yet to decide.
    if event not in saved:
        saved[event] = (target,) if event > after else ()
    return saved[event]


source = [1]                     # Saved, unheard, no edge yet.
early = source[-1]               # Start preparing an edge.
source.append(2)                 # A push wins the race with registration.
edge = (source[-1], "ci-1")      # Assume one atomic registration with source head.
source.append(3)                 # The flow first hears all three pushes now.

for policy, after, expected in [
    ("Latest graph", 0, [1, 2, 3]),
    ("Early read", early, [2, 3]),
    ("Atomic registration", edge[0], [3]),
]:
    saved = {}
    selected = [n for n in source if decide(saved, n, after, edge[1])]
    assert selected == expected
    print(f"{policy} selects {selected}")

# Simulate a crash after saving the choices but before sending. Change the
# edge. Retries must use the saved choices, including a decision to do nothing.
saved = {}
for event in source:
    decide(saved, event, *edge)
recovered = saved.copy()
inbox = set()
rights = {(who, action) for who in ("sender", "author") for action in ("read", "use")}


def deliver(event, live_id, current):
    for target in decide(recovered, event, 0, "other"):
        if live_id != target or not rights.issubset(current):
            return "refused"
        # One edge, source and input. Assume durable deduplication at the receiver.
        delivery = (event, target)
        if delivery in inbox:
            return "duplicate"
        inbox.add(delivery)
        return "accepted"
    return "notice"


# Independent probes of the same pending work, not successive lives of ci-1.
assert deliver(1, "other", rights) == "notice"
assert deliver(3, "ci-2", rights) == "refused"  # Same name, new process.
for missing in rights:
    assert deliver(3, "ci-1", rights - {missing}) == "refused"
assert not inbox
attempts = [deliver(3, "ci-1", rights) for _ in range(2)]
assert attempts == ["accepted", "duplicate"]
assert recovered == saved and inbox == {(3, "ci-1")}
print("Saved notice unchanged. Reused name and four missing grants refused.")
print("Two permitted attempts, one receipt for push 3 at ci-1.")
