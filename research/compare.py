"""Policies on one trace. link(): a merge group follows the pull request's verdict or an earlier group's; main's runs follow the group."""
import random, statistics as st
from dataclasses import replace
from sim import Sim; import adapt, measure

def link(runs, near=180):
    by = {r.id: r for r in runs}; v = {}
    q = sorted((r for r in runs if r.lane == 'queue'), key=lambda r: r.at)
    real = lambda r: r.info['verdict']
    group = {r.info['sha']: r for r in q}; out = []
    for r in runs:
        par = None
        if r.lane == 'queue':
            pr = r.info.get('pr')
            c = [p for p in runs if p is not r and real(p) and real(p) <= r.at <= real(p) + near and
                 ((p.lane == 'pr' and p.info['pr'] == pr) or p.lane == 'queue') and p.at < r.at]
            if c: par = max(c, key=real)
        elif r.lane in ('main-check', 'full') and r.info['event'] == 'push' and r.info['sha'] in group:
            p = group[r.info['sha']]
            if real(p) and real(p) <= r.at + 5: par = p
        out.append(replace(r, at=None, after=((par.id, max(r.at - real(par), 0)),)) if par else r)
    return out

def noready(runs):
    """Marking a draft ready no longer checks the same commit again. What followed the repeat follows the first check, not before the click."""
    first, gone = {}, {}
    for r in sorted((r for r in runs if r.lane == 'pr' and r.info['att'] == 1), key=lambda r: r.at):
        k = r.info['pr'], r.info['sha']
        if k in first: gone[r.id] = (first[k], r.at)
        else: first[k] = r.id
    out = []
    for r in runs:
        if r.id in gone: continue
        if r.after and r.after[0][0] in gone:
            p, t = gone[r.after[0][0]]; r = replace(r, after=((p, r.after[0][1]),), at=t + r.after[0][1])
        out.append(r)
    return out

def policy(name, runs, closed):
    """-> runs, Sim arguments. closed: {pr: time it was merged or closed}"""
    k = {}
    if 'noready' in name: runs = noready(runs)
    if 'obsolete' in name:
        runs = [replace(r, cancel_at=closed[r.info['pr']]) if r.lane == 'pr' and r.info['pr'] in closed and closed[r.info['pr']] > r.at and r.cancel_at is None else r for r in runs]
    for part in name.split('+'):
        if part.startswith('mut'):       # mutation in n slots
            n = int(part[3:]); runs = [replace(r, jobs=[replace(j, group='mutation-slot-%d' % (int(r.info['pr']) % n)) for j in r.jobs]) if r.lane == 'mutation' else r for r in runs]
        if part == 'inner':              # main's full run: longest task first inside each machine, by inner.py
            import inner; left = inner.shorter(); mean = {l: st.mean(v for (_, m), v in left.items() if m == l) for l in ('test', 'integration')}
            legs = {'tests (%s)' % l: l for l in mean}
            runs = [replace(r, jobs=[replace(j, dur=j.dur * left.get((r.id, legs[j.id]), mean[legs[j.id]])) if j.id in legs else j for j in r.jobs]) if r.lane == 'full' else r for r in runs]
        if part.startswith('par'): k['runcaps'] = {'pr-tests': int(part[3:])}
        if part.startswith('bg'): k.setdefault('caps', {})['pr-tests'] = int(part[2:])
        if part == 'longrun':            # longest first inside each run
            runs = [replace(r, jobs=sorted(r.jobs, key=lambda j: -j.dur)) for r in runs]
        if part.startswith('q') and part[1:].isdigit(): pass
        if part == 'longall': k['priority'] = lambda j, r: -j.dur
        if part == 'queuefirst': k['priority'] = lambda j, r: r.lane != 'queue'     # not possible on GitHub: the best case
    return runs, k

def replay(tr, name='now', cap=20, order='fifo', seed=0, slow=1.0, closed={}, linked=True, blocks=(), base=adapt.BASE):
    g = random.Random(seed); runs = [tr.build(r, g, base) for r in tr.runs]
    if slow != 1: runs = [replace(r, jobs=[replace(j, dur=j.dur * slow) for j in r.jobs]) for r in runs]
    if linked: runs = link(runs)
    runs, k = policy(name, runs, closed)
    return Sim(runs, cap=cap, order=order, seed=seed, blocks=blocks, **k).run()
