"""Explore all reachable states of a small, abstract inbox. No Kalfa runtime is imported.
Python 3.11+. Run 'python3 orders.py'. No network, files or timing assumptions.

There is one saved, authenticated message to the first holder of t7, and two
copies of its packet. Each can be dispatched, delivered, or delayed. An arbitrary
number of drops, retries, crashes, restarts and permission changes may intervene.
A packet or an acknowledgement may be lost individually. Both replicas carry
the same authenticated request. Changed or independently created requests are
exercised by the companion SQLite experiment.
"""
from collections import deque
from dataclasses import dataclass, replace
from enum import IntEnum
import json

class Life(IntEnum):
    UP = 0
    DECIDING = 1
    OWED = 2
    ENDED = 3
    REPLACED = 4

@dataclass(frozen=True, slots=True)
class State:
    life: Life = Life.UP
    permission: bool = True
    packets: tuple[str, str] = ('-', '-')  # - absent, wire, yes/no preflight, ok/deny reply
    outcome: str = '-'  # saved recipient result
    observed: str = '-'  # saved final answer at the sender
    unread: bool = False
    reads: int = 0

def with_packet(s, n, value):
    a = list(s.packets)
    a[n] = value
    return replace(s, packets=tuple(a))

def transitions(s, mutation):
    live = s.life in (Life.UP, Life.OWED)
    eligible = live and s.permission
    if s.life == Life.UP:
        yield 'crash, restart undecided', replace(s, life=Life.DECIDING), None
    if s.life == Life.DECIDING:
        yield 'restart owed', replace(s, life=Life.OWED), None
    if s.life == Life.OWED:
        yield 'restart with same id', replace(s, life=Life.UP), None
    if s.life in (Life.UP, Life.DECIDING, Life.OWED):
        yield 'stop', replace(s, life=Life.ENDED), None
    if s.life == Life.ENDED:
        yield 'reuse name', replace(s, life=Life.REPLACED), None
    yield 'revoke' if s.permission else 'grant', replace(s, permission=not s.permission), None
    # The issuing kernel and recipient can both lose all volatile information.
    # A committed result and the original, saved at home, survive this action.
    yield 'crash both, drop network', replace(s, packets=('-', '-')), None
    if s.unread and (s.life == Life.UP or (s.life == Life.REPLACED and mutation=='no_read_fence')):
        fault = 'new holder read old mail' if s.life == Life.REPLACED else None
        yield 'take message', replace(s, unread=False, reads=s.reads+1), fault
    for n, phase in enumerate(s.packets):
        name = 'copy ' + str(n+1) + ' '
        if phase == '-':
            if s.observed == '-':
                yield name+'dispatch saved send', with_packet(s,n,'wire'), None
            continue
        yield name+'lost', with_packet(s,n,'-'), None
        if phase in ('ok','deny'):
            fault = None
            if s.observed not in ('-',phase):
                fault = 'sender got contradictory answers'
            if phase == 'deny' and s.outcome == 'ok':
                fault = 'refusal reaches sender for already accepted send'
            yield name+'receive '+phase, replace(with_packet(s,n,'-'), observed=phase), fault
            continue
        if phase == 'wire':
            yield name+'preflight', with_packet(s,n,'yes' if eligible else 'no'), None
            continue
        # The linearization point. Every fact used for fresh admission is
        # sampled here unless the specific negative control moves it earlier.
        fresh = s.outcome == '-'
        if mutation == 'live_first' and not live and s.outcome == 'ok':
            yield name+'check life before receipt', s, 'accepted retry lost its receipt'
            continue
        if mutation == 'permission_first' and not s.permission and s.outcome == 'ok':
            yield name+'check permission before receipt', s, 'accepted retry lost its receipt'
            continue
        if not fresh:
            if mutation == 'append_twice' and s.outcome=='ok' and eligible:
                yield name+'append again', s, 'two acceptances for one send'
            else:
                yield name+'replay '+s.outcome, with_packet(s,n,s.outcome), None
            continue
        if s.life == Life.DECIDING:
            yield name+'await restart decision', with_packet(s,n,'wire'), None
            continue
        admit = eligible
        if mutation == 'stale_preflight':
            admit = (phase=='yes')
        if mutation == 'name_only':
            admit = (live or s.life == Life.REPLACED) and s.permission
        if mutation == 'no_owed' and s.life == Life.OWED:
            admit = False
        fault = None
        if admit and not live:
            fault = 'wrong or dead target accepted'
        elif admit and not s.permission:
            fault = 'accepted following revocation'
        elif not admit and eligible:
            fault = 'eligible first send refused'
        elif admit and s.observed=='deny':
            fault = 'work accepted after final refusal'
        answer = 'ok' if admit else 'deny'
        # Persisting the first *refusal* is a hypothesis under test.
        kept = '-' if (answer=='deny' and mutation=='keep_only_success') else answer
        nxt = replace(with_packet(s,n,answer), outcome=kept, unread=admit)
        yield name+'commit '+answer, nxt, fault

def explore(mutation):
    initial = State()
    seen, todo = {initial:None}, deque([initial])
    visits = 0
    coverage = set()
    while todo:
        s = todo.popleft()
        assert s.reads <= 1
        if s.outcome=='ok' and s.life==Life.REPLACED and s.observed=='-':
            coverage.add('accepted and reply missing after name reuse')
        if s.life==Life.OWED and s.unread:
            coverage.add('unread during owed restart')
        if s.packets==('yes','yes'):
            coverage.add('both copies in flight')
        if s.outcome=='deny' and s.permission and s.life==Life.UP and s.observed=='-':
            coverage.add('denial lost then permission granted')
        for action, dest, fault in transitions(s,mutation):
            visits += 1
            if fault:
                trace=[action]
                while seen[s] is not None:
                    s, prev = seen[s]
                    trace.append(prev)
                return dict(model=mutation, failure=fault, shortest_trace=trace[::-1])
            if dest not in seen:
                seen[dest] = (s, action)
                todo.append(dest)
    assert len(coverage)==4
    return dict(model=mutation, reachable_states=len(seen), transitions=visits, coverage=sorted(coverage))

if __name__ == '__main__':
    reference=explore('remember_both')
    assert 'failure' not in reference
    probes=['keep_only_success','name_only','stale_preflight','no_read_fence','live_first',
            'permission_first','append_twice','no_owed']
    reports=[explore(m) for m in probes]
    assert all('failure' in r for r in reports)
    print(json.dumps([reference,*reports],indent=2))
