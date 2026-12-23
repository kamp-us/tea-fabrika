"""Two things that went wrong once, or could: an older full run still waiting when the replay starts, and the order inside one machine."""
import os; os.environ['DATA'] = '2026-12-23-evening'
from window import *
import inner
J, R = measure.from_sim(run(Z('20:30'), Z('22:00'), linked=True))
for k, r in R.items():
    if str(k).startswith('hold'):
        late = r['end'] - REAL[1][k[4:]]['end']; assert abs(late) < 10, (k, late)       # a job's start-up is about 7 s
assert measure.occupancy(J, Z('20:30'), Z('22:00'))['peak'] <= 20
d = dict(a=10, b=10, c=30)
assert inner.play('abc', d, 0, 0) == 40 and inner.play('cab', d, 0, 0) == 30        # by hand
assert inner.play('abc', d, 1, 2) == 44
assert abs(inner.play('ab', d, 0, 0, .5) - 15) < 1e-6                               # both beside each other, 50% slower
print('ok')
