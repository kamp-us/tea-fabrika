"""One set of measures for what really happened and for what the simulator says."""
import math
from adapt import lane, cls, needs

def pct(v, p):
    v = sorted(v)
    if not v: return None
    k = (len(v) - 1) * p; f = math.floor(k); c = math.ceil(k)
    return v[f] + (v[c] - v[f]) * (k - f)

def from_trace(tr):
    J, R = [], {}
    for rid, r in tr.runs.items():
        js = tr.real_jobs(rid)
        started = [j for j in js if j['started'] and j['ended'] and (j['result'] != 'cancelled' or j['ended'] - j['started'] > 0)]
        ends = {j['name']: j['ended'] for j in js}
        v = [ends[n] for n in ('ci-required', 'gitleaks') if ends.get(n)] if r['wf'] == 'check' else [r['ended']]
        R[rid] = dict(lane=lane(r), arrive=r['created'], end=r['ended'], verdict=max(v) if v else r['ended'],
                      state='done' if r['result'] in ('success', 'failure') else 'cancelled' if started else 'superseded', info=r,
                      red=min((j['ended'] for j in js if j['result'] == 'failure' and j['name'] not in ('ci-required', 'broken-main')), default=None))
        for j in started:
            J.append(dict(run=rid, lane=lane(r), cls=cls(r['wf'], r['event'], j['name']), name=j['name'], ready=j['created'],
                          start=j['started'], end=j['ended'], cancelled=j['result'] == 'cancelled'))
    return J, R

def from_sim(s):
    J, R = [], {}
    for (rid, jid), x in s.st.items():
        if x['start'] is None or x['end'] is None: continue
        j = s.job(rid, jid)
        J.append(dict(run=rid, lane=s.runs[rid].lane, cls=j.cls, name=jid, ready=x['deps'] if s.runs[rid].lane == 'mutation' else x['ready'], start=x['start'] + j.start, end=x['end'],
                      deps=x.get('deps'), cancelled=x['state'] == 'cancelled'))
    for rid, q in s.rs.items():
        if q['arrive'] is None: continue
        r = s.runs[rid]
        red = min((s.st[rid, j.id]['end'] for j in r.jobs if j.failed and j.id not in ('ci-required', 'broken-main') and (rid, j.id) in s.st and s.st[rid, j.id]['state'] == 'done'), default=None)
        R[rid] = dict(lane=r.lane, arrive=q['arrive'], end=q['end'], verdict=s.verdict(rid), state=q['state'], info=r.info, red=red)
    return J, R

def occupancy(J, a, b, step=30):
    ev = []
    for j in J:
        if j['end'] > a and j['start'] < b: ev += [(max(j['start'], a), 1), (min(j['end'], b), -1)]
    ev.sort(key=lambda e: (e[0], e[1])); n = peak = 0; area = 0; full = 0; last = a
    for t, d in ev:
        area += n * (t - last); full += (t - last) * (n >= 19); last = t; n += d; peak = max(peak, n)
    return dict(peak=peak, mean=area / (b - a), at19=full / (b - a))

def summary(J, R, a, b, main=()):
    """main: [(merge time, sha)] ascending. Times in minutes unless named."""
    o = {'jobs': {}, 'verdict': {}, 'red': {}}
    J1 = [j for j in J if a <= j['ready'] < b]; R1 = {k: r for k, r in R.items() if a <= r['arrive'] < b}
    for l in ('pr', 'queue', 'main-check', 'full', 'mutation'):
        w = [(j['start'] - j['ready']) / 60 for j in J1 if j['lane'] == l]
        o['jobs'][l] = (len(w), pct(w, .5), pct(w, .95))
        v = [(r['verdict'] - r['arrive']) / 60 for r in R1.values() if r['lane'] == l and r['state'] == 'done' and r['verdict'] and r['end'] > r['arrive'] + 1 and r['info'].get('result') != 'skipped']
        o['verdict'][l] = (len(v), pct(v, .5), pct(v, .95))
        f = [(r['red'] - r['arrive']) / 60 for r in R1.values() if r['lane'] == l and r['state'] == 'done' and r['red']]
        o['red'][l] = (len(f), pct(f, .5), pct(f, .95))
    o['occ'] = occupancy(J, a, b)
    clip = lambda j: max(0, min(j['end'], b) - max(j['start'], a)) / 60
    o['minutes'] = sum(map(clip, J))
    o['waste'] = {l: sum(clip(j) for j in J if j['lane'] == l and R.get(j['run'], {}).get('state') == 'cancelled') for l in ('pr', 'queue', 'full', 'mutation')}
    o['by'] = {l: sum(clip(j) for j in J if j['lane'] == l) for l in ('pr', 'queue', 'main-check', 'full', 'mutation', 'other')}
    if main:
        at = {sha: t for t, sha in main}
        for key, ok in (('age finished', lambda r: r['state'] == 'done'), ('age green', lambda r: r['state'] == 'done' and r['info'].get('result') == 'success')):
            fin = sorted((r['end'], at[r['info']['sha']]) for r in R.values() if r['lane'] == 'full' and r['end'] and ok(r) and r['info'].get('sha') in at)
            ages, unc = [], []
            t = a
            while t < b:
                got = [m for e, m in fin if e <= t]
                newest = max(got) if got else None
                if newest is not None:
                    left = [m for m, _ in main if newest < m <= t]
                    unc.append((t - min(left)) / 60 if left else 0); ages.append((t - newest) / 60)
                t += 60
            o[key] = (pct(ages, .5), pct(ages, .95)); o[key + ', oldest uncovered merge'] = (pct(unc, .5), pct(unc, .95))
    return o
