# count.py <snapshot out> <now> <1h from> <6h from> <24h from>
# The open tickets that each root waits for, and every move in and out of that set, for each window.
# GitHub's own history says which link and which ticket was there at any moment, so each window's opening is real.
# splits.json, beside this file, holds what a person or agent decided by reading both tickets. See RULES below.
import json,os,re,sys
from collections import defaultdict
from datetime import datetime,timedelta
from concurrent.futures import ThreadPoolExecutor
from ghc import api,n
R='repos/kamp-us/tea-fabrika'; ROOTS=(4208,3859); F='%Y-%m-%dT%H:%M:%SZ'
SPEC=3798  # the spec that every ticket is "part of": naming it is no sign of a split
# Net of a window = work completed - reopened - newly found. Moves by a split or a link are shown, never netted.
# splits.json, "children": {ticket: {what, from, criterion, evidence, found}}
#   transfer  a criterion that an earlier ticket (`from`) already had. No discovery.
#   new       counts once, in the window it was first found: `found`, or the time of filing when `found` is not there.
#   unclear   shown and not counted, like "review me": a ticket with no entry whose text looks like a split.
# splits.json, "closed": {ticket: {what, evidence}}, needed for a closed ticket that some criterion was moved out of
#   done      it did real work of its own, one completion.    moved  it closed only because its work moved, none.
SPLIT=re.compile(r'\b(?:split|splits|moved|taken|cut|carved|broken|left|part|rest|remainder|child|parent)\b[^\n]{0,80}?(?<!\d)#?(\d{4})(?!\d)',re.I)

class History:
    """Tickets and links, read backward from today. tickets: {k: {created, state, reason, events: [(time, 'closed'|'reopened', reason)]}}.
    links: the pairs (waits, for) of today. moves: [(time, 'added'|'removed', waits, for)]."""
    def __init__(s,tickets,links,moves):
        s.t=tickets; s.links=set(links); s.gaps=[]; s.moves=sorted(set(moves))
        s.seen=defaultdict(list)
        for m in s.moves: s.seen[m[2:]].append(m[:2])
        for l,v in s.seen.items():
            if (v[-1][1]=='added')!=(l in s.links): s.gaps.append(f'the link {l[0]} waits for {l[1]} is {"there" if l in s.links else "gone"} today, but its last event says {v[-1][1]} at {v[-1][0]}')
    def open(s,k,at):
        i=s.t.get(k)
        if not i or i['created']>at: return False
        after=[e for e in i['events'] if e[0]>at]
        return after[0][1]=='closed' if after else i['state']=='open'
    def linked(s,l,at):
        after=[e for e in s.seen.get(l,[]) if e[0]>at]
        return after[0][1]=='removed' if after else l in s.links
    def tree(s,root,at):
        """The open tickets that root waited for at that moment, itself left out."""
        waits=defaultdict(list)
        for l in s.links|set(s.seen):
            if s.linked(l,at) and s.open(l[1],at): waits[l[0]].append(l[1])
        got=set(); st=[root]
        while st:
            for b in waits[st.pop()]:
                if b not in got and b!=root: got.add(b); st.append(b)
        return got
    def times(s,a,b):
        e={m[0] for m in s.moves}|{x[0] for i in s.t.values() for x in i['events']}|{i['created'] for i in s.t.values()}
        return sorted(x for x in e if a<x<=b)

def looks_split(ticket):
    text=re.sub(r'\[[^\]]*\]\([^)]*?/(?:issues|pull)/(\d+)[^)]*\)',r'#\1',ticket.get('text') or '')
    return any(int(x)!=SPEC for x in SPLIT.findall(text))

def shift(t,minutes): return (datetime.strptime(t,F)+timedelta(minutes=minutes)).strftime(F)

def window(h,root,a,b,splits,trees=None):
    """Every move between a and b, one ticket at most once in and once out, so that opening + in - out = closing."""
    trees={} if trees is None else trees; asked=a
    def tree(at):
        if (root,at) not in trees: trees[root,at]=h.tree(root,at)
        return trees[root,at]
    # A root filed inside the window has no opening before that. It opens with the links it got in its first minutes.
    if h.t.get(root,{}).get('created','')>a: a=min(shift(h.t[root]['created'],5),b)
    times=h.times(a,b); first,last=tree(a),tree(b); ever=set(first).union(*map(tree,times))
    kids={int(k):v for k,v in splits.get('children',{}).items()}; shut={int(k):v for k,v in splits.get('closed',{}).items()}
    gave={v.get('from') for v in kids.values() if v['what']=='transfer'}
    ins=defaultdict(list); outs=defaultdict(list)
    def found(k): return kids.get(k,{}).get('found') or h.t[k]['created']
    def joined(k): return next(x for x in times if k in tree(x))
    def is_new(k): return kids[k]['what']=='new' if k in kids else not looks_split(h.t[k])
    def enter(k):
        what=kids.get(k,{}).get('what')
        if h.t[k]['created']<=a and not h.open(k,a): return 'reopened'
        if what=='transfer': return 'moved out of a ticket here' if kids[k].get('from') in ever else 'moved out of a ticket that is not here'
        if found(k)<=a: return 'joined, found earlier'
        if what=='unclear': return 'unclear'
        return 'newly found' if is_new(k) else 'review me'
    def leave(k):
        e=[x for x in h.t[k]['events'] if x[0]<=b and x[1]=='closed']
        # A blocker may close after the ticket it held up. It still counts, as long as nobody took its link away.
        if h.open(k,b) or not e or not any(h.linked((p,k),e[-1][0]) for p in ever|{root}): return 'left, no longer waited for'
        if e[-1][2]!='completed': return 'closed, not done'
        if k in shut: return {'moved':'closed, its work moved','done':'completed'}.get(shut[k]['what'],'closed, review me')
        return 'closed, review me' if k in gave else 'completed'
    for k in sorted(ever):
        again=any(a<x[0]<=b and x[1]=='reopened' for x in h.t[k]['events'])
        if k not in first: ins[enter(k)].append(k)
        elif k in last and again: ins['reopened'].append(k); outs['closed, then reopened'].append(k)
        if k not in last: outs[leave(k)].append(k)
    new=ins.get('newly found',[]); after=set().union(tree(b),*map(tree,h.times(b,'9999')))
    w=dict(root=root,asked=asked,start=a,end=b,opening=len(first),closing=len(last),ins=dict(ins),outs=dict(outs))
    w['adds_up']=len(first)+sum(map(len,ins.values()))-sum(map(len,outs.values()))==len(last)
    w['linked_late']=[k for k in new if joined(k)>shift(h.t[k]['created'],30)]
    # Found in this window, but in the tree only after it. It counts here, once, though the raw count moved later.
    w['later']=sorted(k for k in after-ever if a<found(k)<=b and is_new(k))
    w['completed']=len(outs.get('completed',[])); w['reopened']=len(ins.get('reopened',[])); w['found']=len(new)+len(w['later'])
    w['net']=w['completed']-w['reopened']-w['found']; return w

def show(w):
    f=lambda v:' '.join(map(str,v))
    L=[f'  from {w["asked"]}: net {w["net"]:+d} = {w["completed"]} completed - {w["reopened"]} reopened - {w["found"]} newly found']
    if w['start']!=w['asked']: L.append(f'    PARTIAL: the root was filed inside this window, so it opens at {w["start"]}')
    L.append(f'    opening {w["opening"]}')
    for sign,part in (('+',w['ins']),('-',w['outs'])):
        for name,v in part.items(): L.append(f'    {sign}{len(v)} {name}: {f(v)}')
    L.append(f'    closing {w["closing"]}'+('' if w['adds_up'] else '  DOES NOT ADD UP'))
    if w['linked_late']: L.append(f'    of the newly found, linked more than 30 minutes after filing: {f(w["linked_late"])}')
    if w['later']: L.append(f'    newly found here, in the tree only later: {f(w["later"])}')
    return '\n'.join(L)

def load(first):
    """Reads GitHub. Gives the tickets of the milestone, the history, and what could not be read."""
    pool=ThreadPoolExecutor(8); iss={}; bad=[]
    def get(p):
        d=api(p)
        if d is None: bad.append('no answer for '+p.replace(R+'/',''))
        return d
    def pages(q,most=8):
        o=[]
        for p in range(1,most+1):
            d=get(f'{R}/{q}{"&" if "?" in q else "?"}per_page=100&page={p}') or []; o+=d
            if len(d)<100: return o
        bad.append(f'more than {most} pages for {q}'); return o
    for q in ('issues?milestone=1&state=open',f'issues?state=closed&since={first}'):
        for i in pages(q):
            if 'pull_request' not in i: iss[i['number']]=i
    links=set(); moves=set(); events={}; seen=set(); todo={k for k,i in iss.items() if i['state']=='open'}|set(ROOTS)|{3877}
    def read(k):
        i=iss.get(k) or get(f'{R}/issues/{k}')
        if not i: return k,None,[],[]
        s=i.get('issue_dependencies_summary') or {}
        waits=get(f'{R}/issues/{k}/dependencies/blocked_by?per_page=100') or [] if s.get('total_blocked_by',1) else []
        return k,i,waits,[]
    def past(k): return k,pages(f'issues/{k}/timeline',10) if iss[k]['updated_at']>=first else []
    intree=set(ROOTS)
    while todo:
        for k,i,waits,_ in pool.map(read,sorted(todo)):
            seen.add(k)
            if not i: continue
            iss[k]=i
            for x in waits: iss.setdefault(x['number'],x); links.add((k,x['number']))
        # History is needed only for tickets that are or were below a root.
        grown=True; new=set()
        while grown:
            grown=False
            for k in sorted(intree):
                for a,b in links|{m[2:] for m in moves}:
                    if a==k and b not in intree and (b not in iss or iss[b]['state']=='open' or (iss[b]['closed_at'] or '9')>=first): intree.add(b); grown=True
        ask=[k for k in sorted(intree) if k in iss and k not in events]
        for k,ev in pool.map(past,ask):
            events[k]=[]
            for x in ev:
                e,t=x.get('event'),x.get('created_at') or ''
                if t<first: continue
                if e in ('closed','reopened'): events[k].append((t,e,x.get('state_reason') or (iss[k].get('state_reason') if e=='closed' else None)))
                m=re.match(r'(blocked_by|blocking)_(added|removed)$',e or '')
                if m:
                    o=x.get(m[1])
                    if not o: bad.append(f'{k}: a link event at {t} does not say which ticket'); continue
                    moves.add((t,m[2],k,o['number']) if m[1]=='blocked_by' else (t,m[2],o['number'],k))
        more={b for a,b in links|{m[2:] for m in moves} if a in intree}|intree
        todo={k for k in more if k not in seen and (k not in iss or iss[k]['state']=='open' or (iss[k]['closed_at'] or '9')>=first)}
    # Tickets outside the tree were not read, so their links are not judged.
    moves={m for m in moves if m[2] in seen}
    # The same link event is written on both tickets, sometimes a second apart. Keep one.
    keep=[]
    for m in sorted(moves,key=lambda m:(m[2:],m[0])):
        if not (keep and keep[-1][1:]==m[1:]): keep.append(m)
    t={k:dict(created=i['created_at'],state=i['state'],events=sorted(events.get(k,[])),title=i['title'],text=i['title']+'\n'+(i.get('body') or '')) for k,i in iss.items()}
    h=History(t,links,keep); h.gaps=bad+h.gaps; return iss,h

def main(out,now,*starts):
    here=os.path.dirname(os.path.abspath(__file__)); splits=json.load(open(os.path.join(here,'splits.json')))
    iss,h=load(min(starts)); edges=defaultdict(list); live='9999'
    for k,i in iss.items():
        if i['state']=='open': edges[k]=[]
    for a,b in sorted(h.links):
        if a in edges and iss[b]['state']=='open': edges[a].append(b)
    def longest(r,memo={}):
        if r not in memo: memo[r]=[r]+max((longest(b) for b in edges.get(r,[])),key=len,default=[])
        return memo[r]
    trees={}; review=set()
    for r in ROOTS:
        print(f'#{r}: open {len(h.tree(r,now))}; longest today',' <- '.join(map(str,longest(r))))
        for a in starts:
            w=window(h,r,a,now,splits,trees); print(show(w))
            review|={(k,x) for p in (w['ins'],w['outs']) for x in p if 'review' in x or x=='unclear' for k in p[x]}
    print('REVIEW (read both tickets, then write splits.json):',[(k,x,h.t[k]['title'][:60]) for k,x in sorted(review)])
    print('links since',starts[0],[(t,f'{a} waits for {b}',e) for t,e,a,b in sorted(h.moves) if starts[0]<t<=now])
    print('GAPS in the evidence:',h.gaps or 'none')
    print('ready p0, nobody:',[(k,i['title'][:60]) for k,i in iss.items() if i['state']=='open' and any(l['name']=='p0' for l in i['labels']) and not edges.get(k) and not i['assignees']])
    json.dump({'edges':edges},open(out,'w')); print('requests that count',n['paid'],'free',n['free'])
    return iss,h
if __name__=='__main__': main(*sys.argv[1:])
