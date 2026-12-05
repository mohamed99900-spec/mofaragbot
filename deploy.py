import json,urllib.request,sys,uuid
A="04412dd3238c05f57f7e758118e600d3"; NAME="mohamed-bot"
tok=open('/tmp/cftok').read().strip()
src=open(sys.argv[1] if len(sys.argv)>1 else 'worker.js','rb').read()
meta={"main_module":"worker.js","compatibility_date":"2026-12-01","compatibility_flags":[],"usage_model":"standard",
 "keep_bindings":["secret_text","plain_text","d1","ai","json","kv_namespace","secret_key","analytics_engine"],
 "bindings":[]}
b=uuid.uuid4().hex
def part(n,fn,ct,data):
    h=f'--{b}\r\nContent-Disposition: form-data; name="{n}"'+(f'; filename="{fn}"' if fn else '')+f'\r\nContent-Type: {ct}\r\n\r\n'
    return h.encode()+data+b'\r\n'
body=part('metadata',None,'application/json',json.dumps(meta).encode())+part('worker.js','worker.js','application/javascript+module',src)+f'--{b}--\r\n'.encode()
req=urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{A}/workers/scripts/{NAME}",data=body,method='PUT',headers={"Authorization":"Bearer "+tok,"Content-Type":"multipart/form-data; boundary="+b})
try:
    r=urllib.request.urlopen(req); j=json.load(r); print(j.get('success'),j.get('errors'),[ (x['name'],x['type']) for x in (j.get('result',{}).get('bindings') or [])] if False else '')
except urllib.error.HTTPError as e: print('ERR',e.code,e.read()[:600])
