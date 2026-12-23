"""Main's full run from the inside: turbo starts its test tasks in two places on one machine. Replays that order, then
starts the longest task first, by the times of the full run before it. DATA=2026-12-23-evening python3 inner.py"""
import json, os
from window import HERE
import statistics as st
T = json.load(open(os.path.join(HERE, os.environ.get('DATA', '2026-12-23') + '-tasks.json')))
NEEDS = {('@kalfa/git', 'test:integration'): ('@kalfa/git', 'test:integration:reuse')}      # the one pair with an order

def ran(j): return sorted((s, d, (p, t)) for p, t, s, d in j['tasks'] if s is not None)
def gaps(j):
    """The seconds between a place coming free and the next task's first line, and those after the last task."""
    free, end, out = [0, 0], {}, []
    for s, d, k in ran(j):
        out.append(s - max(min(free), end.get(NEEDS.get(k), 0))); free[free.index(min(free))] = end[k] = s + d
    return st.mean(out), j['step'][1] - j['step'][0] - max(free)
def play(order, dur, gap, tail, load=0.0, work=None):
    """Two places. A place that comes free takes the first task in the order that may start. With load, a task beside
    another is that much slower than alone. work: filled with what each task would take alone, from a play of the real order."""
    left, on, over, now, t0 = list(order), {}, set(), 0.0, {}       # on: task -> [seconds to its first line, work left]
    while left or on:
        for k in list(left):
            if len(on) < 2 and NEEDS.get(k) not in left and NEEDS.get(k) not in on: left.remove(k); on[k] = [gap, dur[k]]
        busy = [k for k in on if on[k][0] <= 0]; v = 1 / (1 + load) if len(busy) == 2 else 1.0
        if work is not None: v = 1.0        # the times are real ones: count, do not slow down
        dt = min(on[k][0] if on[k][0] > 0 else on[k][1] / v for k in on)
        for k in list(on):
            if on[k][0] > 0: on[k][0] -= dt; on[k][0] = 0 if on[k][0] < 1e-6 else on[k][0]
            else:
                on[k][1] -= dt * v
                if work is not None: work[k] = work.get(k, 0) + dt / (1 + load if len(busy) == 2 else 1)
                if on[k][1] < 1e-6: del on[k]
        now += dt
    return now + tail
def score(j, before, load=0.0):
    gap, tail = gaps(before); d = {k: d for _, d, k in ran(j)}; real = j['step'][1] - j['step'][0]
    old = {(p, t): x for p, t, _, x in before['tasks'] if x is not None}
    first = lambda k: old.get(k, 1e9) + sum(old.get(b, 0) for b, a in NEEDS.items() if a == k and b in d)      # a task never seen goes first; the first of a pair counts for both
    by = [k for _, _, k in ran(j)]
    w = {}; same = play(by, d, gap, tail, load, w)
    return real, same, play(sorted(by, key=lambda k: -first(k)), w, gap, tail, load), sum(d.values()) / 2, max(d.values())
def shorter(load=0.0):
    """{(run, leg): share of the step's length that is left}"""
    return {(j['run'], j['leg']): (lambda r: r[2] / r[1])(score(j, b, load)) for j, b in pairs()}
def pairs():
    for leg in ('test', 'integration'):
        js = [j for j in T if j['leg'] == leg]
        for b, j in zip(js, js[1:]): yield j, b
if __name__ == '__main__':
    print('minutes      real  replay  error | longest first  saves | floor: half the work, the longest task')
    err, save = [], []
    for j, b in pairs():
        r, p, l, h, m = (x / 60 for x in score(j, b)); err.append(abs(p - r)); save.append(p - l)
        print('%-5s %-12s %5.1f %6.1f %6.1f | %8.1f %11.1f | %5.1f %5.1f' % (j['run'], j['leg'], r, p, p - r, l, p - l, h, m))
    for x in (0, .1, .25, .5): print('a task beside another is %d%% slower than alone: saves' % (x * 100), ' '.join('%.1f' % ((p - l) / 60) for _, p, l, _, _ in (score(j, b, x) for j, b in pairs())))
    print('mean error %.1f, mean saving %.1f' % (st.mean(err), st.mean(save)))
