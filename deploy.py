import json,urllib.request,sys,uuid
A="04412dd3238c05f57f7e758118e600d3"; NAME="mohamed-bot"
tok=open('/tmp/cftok').read().strip()
src=open(sys.argv[1] if len(sys.argv)>1 else 'worker.js','rb').read()
# bake the Bakaloria library manifest (worker->worker fetch on the same workers.dev zone is blocked: CF 1042)
try:
    import urllib.request as _u
    _rq=_u.Request('https://bakaloria.mofarag.workers.dev/data/library.json',headers={'User-Agent':'Mozilla/5.0 (compatible; mohamed-bot/1.0)','Accept':'application/json'})
    _m=_u.urlopen(_rq,timeout=20).read()
    _j=json.loads(_m)
    _b=_j if isinstance(_j,list) else _j.get('books',[])
    if _b:
        _lit=json.dumps({'books':_b},ensure_ascii=False).encode()
        assert b'const BK_BAKED = null; /*__BK_BAKED__*/' in src
        src=src.replace(b'const BK_BAKED = null; /*__BK_BAKED__*/', b'const BK_BAKED = '+_lit+b'; /*__BK_BAKED__*/')
        print('baked books:',len(_b))
except Exception as e:
    print('bake skipped:',str(e)[:120])
meta={"main_module":"worker.js","compatibility_date":"2026-12-01","compatibility_flags":[],"usage_model":"standard",
 "keep_bindings":["secret_text","plain_text","d1","ai","json","kv_namespace","secret_key","analytics_engine"],
 "bindings":[{"type":"service","name":"BAK","service":"bakaloria"}]}
b=uuid.uuid4().hex
def part(n,fn,ct,data):
    h=f'--{b}\r\nContent-Disposition: form-data; name="{n}"'+(f'; filename="{fn}"' if fn else '')+f'\r\nContent-Type: {ct}\r\n\r\n'
    return h.encode()+data+b'\r\n'
body=part('metadata',None,'application/json',json.dumps(meta).encode())+part('worker.js','worker.js','application/javascript+module',src)+f'--{b}--\r\n'.encode()
req=urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{A}/workers/scripts/{NAME}",data=body,method='PUT',headers={"Authorization":"Bearer "+tok,"Content-Type":"multipart/form-data; boundary="+b})
try:
    r=urllib.request.urlopen(req); j=json.load(r); print(j.get('success'),j.get('errors'),[ (x['name'],x['type']) for x in (j.get('result',{}).get('bindings') or [])] if False else '')
except urllib.error.HTTPError as e: print('ERR',e.code,e.read()[:600])
