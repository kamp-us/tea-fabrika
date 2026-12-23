"""One window of a day: what really happened, and the replay of it."""
import bisect, json, os, random
from dataclasses import replace
import adapt, measure, compare
from sim import Sim

DAY = os.environ.get('DAY', '2026-12-23')
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
_d = json.load(open(os.path.join(HERE, os.environ.get('DATA', DAY) + '.json')))
RR = [dict(zip(_d['run_columns'], r)) for r in _d['runs']]
JJ = [dict(zip(_d['job_columns'], j)) for j in _d['jobs']]
CLOSED = {int(k): t for k, t in _d['closed'].items()}
MAINLOG = {r['sha'] for r in RR if r['on_main']}

def free(JJ):
    """How long a job takes to start when at most 14 machines are busy: the waits of the day itself."""
    J = [j for j in JJ if j['started'] is not None]; a = sorted(j['started'] for j in J); b = sorted(j['ended'] for j in J)
    busy = lambda t: bisect.bisect_right(a, t) - bisect.bisect_right(b, t)
    return sorted(j['started'] - j['created'] for j in J if busy(j['created']) <= 13 and busy(j['started'] - .5) <= 14 and j['started'] - j['created'] <= 60)
_first = json.load(open(os.path.join(HERE, '2026-12-23.json')))
FREE = free([dict(zip(_first['job_columns'], j)) for j in _first['jobs']])     # frozen: from the hours that set the model
Z = lambda h: adapt.ts(DAY + 'T%s:00Z' % h)
def trace():
    v = {}
    for j in JJ:
        if j['name'] in ('ci-required', 'gitleaks') and j['ended']: v[j['run']] = max(v.get(j['run'], 0), j['ended'])
    for r in RR: r['verdict'] = v.get(r['id']) if r['wf'] == 'check' else r['ended']
    t = adapt.Trace(RR, JJ)
    t.slots_from = adapt.ts('2026-12-23T04:08:00Z')   # mutation jobs share 5 places from here on
    return t
TR = trace()
REAL = measure.from_trace(TR)
def run(a, b, name='now', order=15.0, seed=0, cap=20, slow=1.0, warm=7200, linked=False, extra=(), slots=None, tail=5400):
    """Replay from `warm` seconds before a. Jobs already running then keep their real end as taken slots."""
    a0 = a - warm; g = random.Random(seed)
    old = {r['id'] for r in RR if r['created'] < a0}
    blocks = [(a0 - 1, j['ended'], 1) for j in JJ if j['run'] in old and j['started'] and j['started'] < a0 < j['ended']]
    blocks += [(max(j['started'], a0), j['ended'], 1) for j in JJ if j['run'] in old and j['started'] and j['started'] >= a0]
    keep = TR.slots_from
    if slots: TR.slots_from = None
    runs = [TR.build(r['id'], g, FREE) for r in RR if a0 <= r['created'] < b + tail]
    TR.slots_from = keep
    for r in RR:            # main's full run that already held its group
        if r['wf'] == 'scheduled' and r['event'] == 'push' and r['id'] in old and r['ended'] > a0:
            js = TR.real_jobs(r['id'])
            if any(j['started'] for j in js):    # its length counts from its own start: it may still wait behind an older one
                runs.append(adapt.Run('hold%s' % r['id'], 'full', [adapt.Job('hold', r['ended'] - max(a0, min(j['started'] for j in js if j['started'])), pool='none', cls='held')], at=a0 - .5, group='scheduled-main', mode='pending1', info=dict(r, verdict=r['ended'], sha=r['sha'])))
            else: runs.append(replace(TR.build(r['id'], g, FREE), at=a0 - .4 + 1e-6 * (r['created'] - a0)))
    if slow != 1: runs = [replace(r, jobs=[replace(j, dur=j.dur * slow) for j in r.jobs]) for r in runs]
    if linked: runs = compare.link(runs)
    runs, k = compare.policy(name, runs, CLOSED)
    return Sim(runs, cap=cap, order=order, seed=seed, grace=17, blocks=blocks + list(extra), **k).run()
def real(a, b): return measure.summary(*REAL, a, b)
