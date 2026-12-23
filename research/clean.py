"""raw/ (what fetch.sh saved) -> data/<day>.json, without run ids, commits, branch names or pull request numbers.

python3 clean.py raw data/2026-12-23.json <commits on main, one per line>"""
import collections, glob, json, re, sys
from adapt import ts

def rows(raw):
    by = collections.defaultdict(list)
    for f in glob.glob(raw + '/jobs/*.json'):
        for j in json.load(open(f))['jobs']:
            if j['name'] != 'Continuous Releases': by[j['run_id'], j['run_attempt']].append(j)
    idx = {}
    for f in sorted(glob.glob(raw + '/runs-*.json')):
        for r in json.load(open(f))['workflow_runs']: idx[r['id']] = r
    P = [p for f in sorted(glob.glob(raw + '/pr-*.json')) for p in json.load(open(f))]
    ref = collections.defaultdict(list)
    for p in P: ref[p['ref']].append(p)
    RR, JJ = [], []
    for rid, r in idx.items():
        if r['conclusion'] == 'skipped' and r['name'] != 'mutation': continue
        t = ts(r['created_at']); pr = None
        if r['event'] == 'pull_request':     # a branch name can be used again: the pull request open at that time
            c = ref[r['head_branch']]
            ok = [p for p in c if ts(p['created_at']) <= t + 60 and (not p['closed_at'] or ts(p['closed_at']) >= t - 60)]
            pr = (ok or sorted(c, key=lambda p: abs(ts(p['created_at']) - t)))[0]['number']
        if r['event'] == 'merge_group': pr = int(re.search(r'/pr-(\d+)-', r['head_branch'])[1])
        RR.append(dict(id=rid, wf=r['name'], event=r['event'], sha=r['head_sha'], branch=r['head_branch'], pr=pr, created=t,
                       ended=ts(r['updated_at']), result=r['conclusion'] or 'open', att=1))
    read = max(ts(j['completed_at']) or 0 for v in by.values() for j in v)     # a job still running when it was read ends there, as 'open'
    base = {r['id']: r for r in RR}
    for (rid, att), v in by.items():
        if rid not in base: continue
        real = [j for j in v if j['conclusion'] != 'skipped']; key = rid
        T = lambda j, k: ts(j[k])
        if att > 1:                          # a repeat by hand is its own run; jobs copied from the first try start before they were made
            real = [j for j in real if T(j, 'started_at') is None or T(j, 'started_at') >= T(j, 'created_at')]
            if not real: continue
            key = '%s#%s' % (rid, att)
            RR.append(dict(base[rid], id=key, created=min(T(j, 'created_at') for j in real), ended=max(T(j, 'completed_at') or 0 for j in real), att=att))
        for j in real:
            c, s = T(j, 'created_at'), T(j, 'started_at')
            if att == 1 and s is not None and s < c: c = s
            JJ.append(dict(run=key, name=j['name'], created=c, started=s if j['runner_id'] else None, ended=T(j, 'completed_at') or read, result=j['conclusion'] or 'open'))
    for r in RR:                             # the first try's own end and result
        if r['att'] == 1 and any((r['id'], a) in by for a in (2, 3)):
            v = by.get((r['id'], 1), [])
            if v:
                c = [j['conclusion'] for j in v]; r['ended'] = max(ts(j['completed_at']) or 0 for j in v)
                r['result'] = 'cancelled' if 'cancelled' in c else 'failure' if 'failure' in c else 'success'
    return RR, JJ, {p['number']: ts(p['closed_at']) for p in P if p['closed_at']}

def clean(RR, JJ, closed, main):
    """New names, given in the order of first use. A pull request keeps its number modulo 30, since the mutation slots go by it."""
    run, sha, pr = {}, {}, {}
    new = lambda d, k, f: d.setdefault(k, f(len(d) + 1))
    P = lambda n: None if n is None else new(pr, n, lambda i: 30 * i + n % 30)
    where = lambda b: 'main' if b == 'main' else 'queue' if str(b).startswith('gh-readonly-queue/') else 'kalfa-ci/x' if str(b).startswith('kalfa-ci/') else 'branch'
    R2 = [dict(r, id=new(run, r['id'], lambda i: 'r%d' % i), on_main=r['sha'] in main, sha=new(sha, r['sha'], lambda i: 'c%d' % i), branch=where(r['branch']), pr=P(r['pr'])) for r in RR]
    J2 = [dict(j, run=run[j['run']]) for j in JJ]
    return R2, J2, {pr[n]: t for n, t in closed.items() if n in pr}

if __name__ == '__main__':
    raw, out, main = sys.argv[1:4]
    R, J, C = clean(*rows(raw), {l.split()[0] for l in open(main) if l.strip()})
    RC = ['id', 'wf', 'event', 'sha', 'on_main', 'branch', 'pr', 'att', 'created', 'ended', 'result']; JC = ['run', 'name', 'created', 'started', 'ended', 'result']
    line = lambda c, x: json.dumps([int(x[k]) if isinstance(x[k], float) else x[k] for k in c], separators=(',', ':'))
    with open(out, 'w') as f:
        f.write('{"run_columns":%s,\n"job_columns":%s,\n"closed":%s,\n"runs":[\n%s\n],\n"jobs":[\n%s\n]}\n' % (json.dumps(RC), json.dumps(JC),
                json.dumps({k: int(t) for k, t in C.items()}, separators=(',', ':')), ',\n'.join(line(RC, r) for r in R), ',\n'.join(line(JC, j) for j in J)))
    print(len(R), 'runs,', len(J), 'jobs')
