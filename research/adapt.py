"""Real runs and jobs -> simulator input, by the rules in .github/workflows. Input rows (UTC seconds):
run: id wf event sha pr branch created ended result    job: run name created started ended result"""
import json, random, re, statistics as st
from collections import defaultdict
from datetime import datetime
from sim import Run, Job

def ts(x): return None if not x else datetime.fromisoformat(x.replace('Z', '+00:00')).timestamp()
BASE = 3.0     # seconds a job needs from "ready" to "started" on a free machine; set from the quiet hours by calibrate()

def lane(r):
    w, e = r['wf'], r['event']
    if w == 'check': return {'pull_request': 'pr', 'merge_group': 'queue', 'push': 'main-check'}.get(e, 'other')
    if w == 'scheduled': return 'full'
    if w == 'mutation': return 'mutation'
    return 'other'

def needs(wf, names):
    def f(n):
        if wf == 'check':
            if n in ('plan', 'checks', 'release'): return ['freeze']
            if n.startswith('tests'): return ['plan']
            if n in ('ci-required', 'ci-build'): return [m for m in names if m != n and 'gitleaks' not in m]
        if wf == 'scheduled' and n == 'broken-main': return [m for m in names if m != n]
        return []
    return {n: tuple(m for m in f(n) if m in names) for n in names}

SLOT = {d: str(k % 5) for k, d in enumerate('16273849')}
def slot(pr): d = str(pr)[-1]; return {'1':'1','6':'1','2':'2','7':'2','3':'3','8':'3','4':'4','9':'4'}.get(d, '5')

def group(r):
    w = r['wf']
    if w == 'check': return ('check-%s' % (r['pr'] if r['event'] == 'pull_request' and r['pr'] else r['sha'] + (r['branch'] if str(r['branch']).startswith('kalfa-ci/') else '')),
                             'cancel' if r['event'] == 'pull_request' else 'pending1')
    if w == 'mutation': return 'mutation-%s' % r['pr'], 'cancel'
    if w == 'scheduled': return ('scheduled-daily' if r['event'] == 'schedule' else 'scheduled-' + str(r['branch'])), 'pending1'
    return None, None

def cls(wf, ev, n):
    if wf == 'mutation': return 'mutation'
    if wf == 'scheduled': return 'full'
    if wf == 'check' and ev == 'pull_request' and n.startswith('tests'): return 'pr-tests'
    if wf == 'check' and ev == 'pull_request': return 'pr-small'
    if wf == 'check' and ev == 'push': return 'main-check'
    if wf == 'check': return 'queue'
    return 'other'

def kind(wf, ev, n):   # jobs whose lengths are comparable
    return wf, ev, 'tests' if wf == 'check' and n.startswith('tests') else n

class Trace:
    def __init__(s, runs, jobs):
        s.runs = {r['id']: r for r in runs}; s.jobs = defaultdict(list)
        for j in jobs:
            if j['run'] in s.runs: s.jobs[j['run']].append(j)
        for k in s.jobs: s.jobs[k].sort(key=lambda j: (j['created'], j['name']))
        s.pool = defaultdict(list)
        for rid, js in s.jobs.items():
            r = s.runs[rid]
            for j in js:
                if j['result'] in ('success', 'failure') and j['ended'] > j['started']:
                    s.pool[kind(r['wf'], r['event'], j['name'])].append((j['started'], j['ended'] - j['started']))
        s.guess = 0; s.slots_from = None
        s.alone = s.stops()

    def stops(s, grace=17):
        """Runs that something other than a newer run of their group stopped, and when."""
        g = defaultdict(list); out = {}
        for r in s.runs.values(): g[group(r)[0]].append(r)
        for v in g.values():
            v.sort(key=lambda r: r['created'])
            for i, r in enumerate(v):
                if r['result'] == 'cancelled' and not any(r['created'] <= n['created'] <= r['ended'] + 5 for n in v[i+1:]):
                    e = [j['ended'] for j in s.jobs.get(r['id'], []) if j['result'] == 'cancelled' and j['ended']]
                    out[r['id']] = max((min(e) if e else r['ended']) - grace, r['created'])
        return out

    def draw(s, k, t, least, rng):
        """A finished job of the same kind that ran at least `least`, from the 12 nearest in time."""
        p = [(abs(a - t), d) for a, d in s.pool.get(k, ()) if d >= least]
        s.guess += 1
        if not p: return max(least * 1.5, 30.0)
        return rng.choice(sorted(p)[:12])[1]

    def real_jobs(s, rid): return [j for j in s.jobs.get(rid, []) if j['result'] != 'skipped']

    def build(s, rid, rng, base=BASE):
        r = s.runs[rid]; js = s.real_jobs(rid); w, e = r['wf'], r['event']
        g, mode = group(r)
        cancelled = r['result'] == 'cancelled'
        out, names = [], [j['name'] for j in js]
        extra = []
        if cancelled and not (w == 'mutation' and names):   # what the stop cut off before it existed
            have = set(names) - {'ci-required'}
            full = {'check': ['freeze', 'plan', 'checks', 'release', 'workflows', 'gitleaks', 'ci-required'],
                    'scheduled': ['tests (test)', 'tests (integration)', 'visual', 'dead-exports', 'broken-main'],
                    'mutation': ['mutator']}.get(w, [])
            extra = [n for n in full if n not in names]
            if w == 'check' and not any(n.startswith('tests') for n in names):
                extra += s.like(r, rng)
            names = names + extra
        nd = needs(w, names); by = {j['name']: j for j in js}
        for n in names:
            j = by.get(n); k = kind(w, e, n)
            always = n in ('ci-required', 'ci-build', 'broken-main')
            if j and j['result'] in ('success', 'failure') and not (cancelled and always) and j['started']:
                d = max(j['ended'] - j['started'], 1.0); fail = j['result'] == 'failure'
            else:
                seen = max((j['ended'] or 0) - (j['started'] or j['ended'] or 0), 0) if j else 0
                d = s.draw(k, r['created'], 0 if always else seen, rng); fail = False
            dep = [by[m]['ended'] for m in nd[n] if m in by and by[m]['ended']]
            ref = max(dep) if dep and len(dep) == len(nd[n]) else (r['created'] if not nd[n] else None)
            gap = min(max(j['created'] - ref, 0), 60) if j and ref is not None else 1.0
            out.append(Job(n, d, nd[n], gap=gap, start=rng.choice(base) if isinstance(base, list) else base, always=always,
                           cancel_dur=4.0, failed=fail, cls=cls(w, e, n),
                           group='mutation-slot-' + slot(r['pr']) if w == 'mutation' and (s.slots_from is None or r['created'] >= s.slots_from) else None))
        verdict = tuple(n for n in names if n in ('ci-required', 'gitleaks')) if w == 'check' else ()
        return Run(rid, lane(r), out, at=r['created'], group=g, mode=mode, verdict_jobs=verdict, info=r, cancel_at=s.alone.get(rid))

    def like(s, r, rng):
        """The test jobs of a finished run of the same pull request, else of any run of this event."""
        ok = [x for x in s.runs.values() if x['wf'] == 'check' and x['event'] == r['event'] and x['result'] in ('success', 'failure')
              and any(j['name'].startswith('tests') for j in s.real_jobs(x['id']))]
        same = [x for x in ok if x['pr'] and x['pr'] == r['pr']]
        if not (same or ok): return ['tests 1']
        x = min(same, key=lambda x: abs(x['created'] - r['created'])) if same else rng.choice(sorted(ok, key=lambda x: abs(x['created'] - r['created']))[:8])
        return [j['name'] for j in s.real_jobs(x['id']) if j['name'].startswith('tests')]
