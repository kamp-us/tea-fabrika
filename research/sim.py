"""Discrete-event replay of GitHub Actions scheduling. One pool of hosted-runner slots; workers inside a job are not
modelled (a job's duration already holds them).

Documented rules in the model: a job waits for its needs; a job or run waiting for a concurrency group holds no slot;
a group keeps one waiting run, a newer one replaces it (or up to 100 with queue: max); cancel-in-progress stops the
older run; a job with always() still needs a slot after a cancel. The order in which waiting jobs get a free slot is
NOT documented, so it is a parameter (`order`)."""
import heapq, itertools, random
from dataclasses import dataclass, field

@dataclass
class Job:
    id: str
    dur: float                      # seconds on the runner
    needs: tuple = ()
    gap: float = 0.0                # needs done -> asks for a slot
    start: float = 0.0              # slot granted -> job says started (holds the slot)
    group: str = None               # job-level concurrency group (queue: max)
    always: bool = False            # runs even when the run is cancelled
    cancel_dur: float = 0.0         # an always() job's length after a cancel
    failed: bool = False
    cls: str = ''                   # class for caps ("mutation", "pr-tests", ...)
    pool: str = 'linux'

@dataclass
class Run:
    id: str
    lane: str
    jobs: list
    at: float = None                # fixed arrival
    after: tuple = ()               # ((run id, lag), ...): arrival = max(verdict of each + lag), and >= at if given
    group: str = None
    mode: str = None                # 'cancel' | 'pending1' | 'max'
    cancel_at: float = None         # a stop from outside (pull request closed, person)
    verdict_jobs: tuple = ()        # jobs whose end is the required verdict; default all
    info: dict = field(default_factory=dict)

class Sim:
    def __init__(s, runs, cap=20, order='fifo', caps=None, grace=5.0, blocks=(), seed=0, priority=None, runcaps=None):
        """blocks: (from, to, slots) taken by others. caps: {cls: most at once}. priority(job,run)->sortable, lower first."""
        s.runs = {r.id: r for r in runs}; s.cap = cap; s.order = order; s.caps = caps or {}; s.grace = grace
        s.rng = random.Random(seed); s.priority = priority; s.runcaps = runcaps or {}; s.run_busy = {}
        s.now = 0.0; s.ev = []; s.n = itertools.count()
        s.ready = []                # (key, seq, run, job)
        s.busy = 0; s.taken = 0; s.cls_busy = {}
        s.st = {}                   # (run, job) -> dict(ready, start, end, state)
        s.rs = {r.id: dict(state='new', arrive=None, admit=None, end=None, cancelled=None) for r in runs}
        s.grp = {}                  # workflow groups: key -> [running run id|None, [waiting ids]]
        s.jgrp = {}                 # job groups: key -> [holder|None, [waiting]]
        s.occ = []                  # (t, busy+taken) on change
        s.waiters = {}
        for r in runs:
            if len(set(j.id for j in r.jobs)) != len(r.jobs): raise ValueError('double job id in ' + r.id)
            if r.after:
                for p, _ in r.after: s.waiters.setdefault(p, []).append(r.id)
            else: s.push(r.at, 'arrive', r.id)
            if r.cancel_at is not None: s.push(r.cancel_at, 'cancel', r.id)
        for a, b, k in blocks: s.push(a, 'block', k); s.push(b, 'block', -k)

    def push(s, t, kind, *a): heapq.heappush(s.ev, (t, 0 if kind in ('done', 'block') else 1, next(s.n), kind, a))

    def run(s, until=None):
        while s.ev:
            t, _, _, kind, a = heapq.heappop(s.ev)
            if until is not None and t > until: break
            s.now = t
            getattr(s, 'on_' + kind)(*a)
            if not s.ev or s.ev[0][0] > t: s.dispatch()     # everything at one instant first, then slots
        return s

    def on_block(s, k): s.taken += k

    # ---- runs
    def on_arrive(s, rid):
        r, q = s.runs[rid], s.rs[rid]
        if q['state'] != 'new': return
        q['arrive'] = s.now
        if not r.group: return s.admit(rid)
        g = s.grp.setdefault(r.group, [None, []])
        if g[0] is None: g[0] = rid; return s.admit(rid)
        if r.mode in ('cancel', 'pending1'):
            for w in g[1]: s.drop(w, by=rid)
            g[1] = []
        g[1].append(rid); q['state'] = 'pending'
        if r.mode == 'cancel': s.on_cancel(g[0], rid)

    def drop(s, rid, by=None):
        s.rs[rid].update(state='superseded', end=s.now, cancelled=s.now, by=by); s.finished(rid)

    def admit(s, rid):
        r, q = s.runs[rid], s.rs[rid]
        q.update(state='running', admit=s.now)
        for j in r.jobs: s.st[rid, j.id] = dict(state='blocked', ready=None, start=None, end=None)
        for j in r.jobs:
            if not j.needs: s.push(s.now + j.gap, 'ready', rid, j.id)
        if not r.jobs: s.close(rid)

    def on_ready(s, rid, jid):
        x = s.st[rid, jid]
        if x['state'] != 'blocked': return
        j = s.job(rid, jid); x['deps'] = s.now
        if j.pool == 'none':            # stands for work that already holds a slot elsewhere
            x.update(state='running', ready=s.now, start=s.now, tok=next(s.n)); s.busy += 1; s.taken -= 1
            s.cls_busy[j.cls] = s.cls_busy.get(j.cls, 0) + 1; s.run_busy[rid, j.cls] = s.run_busy.get((rid, j.cls), 0) + 1
            s.push(s.now + j.dur, 'done', rid, jid, x['tok'], False); s.push(s.now + j.dur, 'block', 1); return
        if j.group:
            g = s.jgrp.setdefault(j.group, [None, []])
            if g[0] is not None: g[1].append((rid, jid)); x['state'] = 'grouped'; return
            g[0] = (rid, jid)
        s.enqueue(rid, jid)

    def enqueue(s, rid, jid):
        x = s.st[rid, jid]; x.update(state='ready', ready=s.now)
        k = s.now + s.rng.gauss(0, s.order) if isinstance(s.order, (int, float)) else {'fifo': 0, 'random': s.rng.random(), 'lifo': -s.now}[s.order]
        if s.priority: k = (s.priority(s.job(rid, jid), s.runs[rid]), k)
        heapq.heappush(s.ready, (k, s.now, next(s.n), rid, jid))

    def job(s, rid, jid):
        return next(j for j in s.runs[rid].jobs if j.id == jid)

    def note(s):
        v = s.busy + s.taken
        if s.occ and s.occ[-1][0] == s.now: s.occ[-1] = (s.now, v, s.busy)
        else: s.occ.append((s.now, v, s.busy))

    def dispatch(s):
        held = []
        while s.ready and s.busy + s.taken < s.cap:
            it = heapq.heappop(s.ready); rid, jid = it[-2:]
            x = s.st[rid, jid]
            if x['state'] != 'ready': continue
            j = s.job(rid, jid); m = s.caps.get(j.cls)
            if m is not None and s.cls_busy.get(j.cls, 0) >= m: held.append(it); continue
            m = s.runcaps.get(j.cls)
            if m is not None and s.run_busy.get((rid, j.cls), 0) >= m: held.append(it); continue
            s.run_busy[rid, j.cls] = s.run_busy.get((rid, j.cls), 0) + 1
            s.busy += 1; s.cls_busy[j.cls] = s.cls_busy.get(j.cls, 0) + 1
            d = j.cancel_dur if (s.rs[rid]['cancelled'] is not None and j.always) else j.dur
            x.update(state='running', start=s.now, tok=next(s.n))
            s.push(s.now + j.start + d, 'done', rid, jid, x['tok'], False)
        for it in held: heapq.heappush(s.ready, it)
        s.note()

    def on_done(s, rid, jid, tok, cancelled):
        x = s.st[rid, jid]
        if x['state'] != 'running' or x['tok'] != tok: return
        j = s.job(rid, jid)
        x.update(state='cancelled' if cancelled else 'done', end=s.now)
        s.busy -= 1; s.cls_busy[j.cls] -= 1; s.run_busy[rid, j.cls] -= 1
        s.release(j, (rid, jid)); s.after_job(rid)

    def release(s, j, me):
        if not j.group: return
        g = s.jgrp[j.group]
        if g[0] == me:
            g[0] = None
            while g[1]:
                n = g[1].pop(0)
                if s.st[n]['state'] == 'grouped': g[0] = n; s.enqueue(*n); break

    def after_job(s, rid):
        r = s.runs[rid]; over = ('done', 'cancelled', 'skipped')
        gone = s.rs[rid]['cancelled'] is not None
        for j in r.jobs:
            x = s.st[rid, j.id]
            if x['state'] == 'blocked' and j.needs and all(s.st[rid, n]['state'] in over for n in j.needs) and not x.get('sent'):
                x['sent'] = True; s.push(s.now + j.gap, 'ready', rid, j.id)
        if all(s.st[rid, j.id]['state'] in over for j in r.jobs): s.close(rid)

    def on_cancel(s, rid, by=None):
        r, q = s.runs[rid], s.rs[rid]
        if q['state'] == 'pending':
            s.grp[r.group][1] = [w for w in s.grp[r.group][1] if w != rid]; return s.drop(rid, by)
        if q['state'] == 'new' : q['state'] = 'superseded'; return
        if q['state'] != 'running' or q['cancelled'] is not None: return
        q['cancelled'] = s.now; q['by'] = by
        for j in r.jobs:
            x = s.st[rid, j.id]
            if j.always: continue
            if x['state'] == 'running':
                x['tok'] = next(s.n); s.push(s.now + s.grace, 'done', rid, j.id, x['tok'], True)
            elif x['state'] in ('ready', 'grouped', 'blocked'):
                was = x['state']; x.update(state='cancelled', end=s.now)
                if was == 'ready': s.release(j, (rid, j.id))
        s.after_job(rid)

    def close(s, rid):
        q = s.rs[rid]
        if q['end'] is not None: return
        q.update(state='done' if q['cancelled'] is None else 'cancelled', end=s.now)
        s.finished(rid)

    def finished(s, rid):
        r = s.runs[rid]
        if r.group:
            g = s.grp[r.group]
            if g[0] == rid:
                g[0] = None
                if g[1]: g[0] = g[1].pop(0); s.admit(g[0])
        for w in s.waiters.get(rid, []):
            ends = [s.verdict(p) for p, _ in s.runs[w].after]
            if all(e is not None for e in ends) and s.rs[w]['state'] == 'new' and not s.rs[w].get('sent'):
                s.rs[w]['sent'] = True
                t = max(e + lag for e, (_, lag) in zip(ends, s.runs[w].after))
                s.push(max(t, s.now, s.runs[w].at or 0), 'arrive', w)

    # ---- answers
    def verdict(s, rid):
        r, q = s.runs[rid], s.rs[rid]
        if q['end'] is None: return None
        if not r.verdict_jobs or q['state'] == 'superseded': return q['end']
        return max((s.st[rid, j]['end'] or q['end']) for j in r.verdict_jobs)
