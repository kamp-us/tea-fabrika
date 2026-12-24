# ghc.py: `gh api` with a saved answer for each path. An unchanged answer (HTTP 304) does not count against the rate limit.
import json,subprocess,hashlib,os,sys
D=os.path.join(os.path.dirname(os.path.abspath(__file__)),'cache'); n={'paid':0,'free':0}
def api(p):
    f=os.path.join(D,hashlib.sha1(p.encode()).hexdigest()); old=json.load(open(f)) if os.path.exists(f) else None
    c=['gh','api','-i',p]+(['-H','If-None-Match: '+old['etag']] if old else [])
    o=subprocess.run(c,capture_output=True,text=True).stdout.replace('\r','')
    h,_,b=o.partition('\n\n'); s=h.split('\n')[0]
    if ' 304' in s and old: n['free']+=1; return old['body']
    n['paid']+=1
    if ' 200' not in s: return None
    d=json.loads(b); e=[l.split(': ',1)[1] for l in h.split('\n') if l.lower().startswith('etag:')]
    if e: json.dump({'etag':e[0],'body':d},open(f,'w'))
    return d
