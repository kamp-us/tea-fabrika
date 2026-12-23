"""The scoring that was locked on the ticket before these hours were read.

DATA=2026-12-23-evening python3 score.py 20:30 22:00 40"""
import statistics as st, sys
from window import *
from policies import judge

WHAT = {'first answer': -1, 'queue build': -1, 'full run': -1, 'merges/h': 1, 'main age': -1, 'machine min': -1, 'mutation done': 1, 'commits checked': 1}

def numbers(J, R, a, b, a0):
    s = judge(J, R, a, b, a0)
    full = [(r['end'] - r['arrive']) / 60 for r in R.values() if r['lane'] == 'full' and r['state'] == 'done' and r['end'] and a <= r['arrive'] < b]
    wait = lambda l: s['jobs'][l][2]
    return {'first answer': st.mean(s['commit']), 'queue build': s['mean']['queue'], 'full run': st.mean(full) if full else None,
            'merges/h': s['merges/h'], 'main age': s['age finished'][0], 'machine min': s['minutes'], 'mutation done': s['mutdone'], 'commits checked': len(s['commit']),
            'wait p95 pr': wait('pr'), 'wait p95 queue': wait('queue'), 'pr check': s['mean']['pr'], 'peak': s['occ']['peak'], 'busy': s['occ']['mean']}

def draws(a, b, name, n, **k):
    return [numbers(*measure.from_sim(run(a, b, name=name, seed=i, linked=True, **k)), a, b, a - 7200) for i in range(n)]

mean = lambda v: st.mean(v) if v else float('nan')
if __name__ == '__main__':
    a, b, n = Z(sys.argv[1]), Z(sys.argv[2]), int(sys.argv[3])
    real_ = numbers(*REAL, a, b, a - 7200); now = draws(a, b, 'now', n); err = {}
    print('%-16s%9s%9s%9s   middle 95%% of draws' % ('', 'real', 'replay', 'error'))
    for k in now[0]:
        v = [d[k] for d in now if d[k] is not None]
        if not v or real_[k] is None: print('%-16s no number' % k); continue
        err[k] = abs(mean(v) - real_[k]); print('%-16s%9.2f%9.2f%9.2f   %.2f to %.2f' % (k, real_[k], mean(v), err[k], measure.pct(v, .025), measure.pct(v, .975)))
    print('\nchange against today\'s rules, paired draws: mean [middle 95%]; * better by more than the error, ! worse by more than chance')
    for name in sys.argv[4:] or ['obsolete', 'noready', 'mut3', 'mut2', 'bg8', 'longrun', 'longall', 'queuefirst', 'inner']:
        o = draws(a, b, name, n); out = []
        for k, sign in WHAT.items():
            d = [x[k] - y[k] for x, y in zip(o, now) if x[k] is not None and y[k] is not None]
            if not d: out.append('%s -' % k); continue
            lo, hi = measure.pct(d, .025), measure.pct(d, .975); m = mean(d)
            flag = '*' if m * sign > err.get(k, 1e9) else '!' if (hi if sign > 0 else -lo) < 0 else ''
            out.append('%s %+.2f [%+.2f, %+.2f]%s' % (k, m, lo, hi, flag))
        print('%-11s' % name, ' | '.join(out))
