import json,urllib.request,sys,uuid
A="04412dd3238c05f57f7e758118e600d3"; NAME="mofaragbot"
tok=open('/tmp/cftok').read().strip()
src=open(sys.argv[1] if len(sys.argv)>1 else 'page-worker.js','rb').read()
meta={"main_module":"page-worker.js","compatibility_date":"2026-12-01","compatibility_flags":[],"usage_model":"standard",
 "keep_bindings":["secret_text","plain_text","d1","ai","json","kv_namespace","secret_key","analytics_engine"]}
b=uuid.uuid4().hex
def part(n,fn,ct,data):
    h=f'--{b}\r\nContent-Disposition: form-data; name="{n}"'+(f'; filename="{fn}"' if fn else '')+f'\r\nContent-Type: {ct}\r\n\r\n'
    return h.encode()+data+b'\r\n'
body=part('metadata',None,'application/json',json.dumps(meta).encode())+part('page-worker.js','page-worker.js','application/javascript+module',src)+f'--{b}--\r\n'.encode()
req=urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{A}/workers/scripts/{NAME}",data=body,method='PUT',headers={"Authorization":"Bearer "+tok,"Content-Type":"multipart/form-data; boundary="+b})
try:
    r=urllib.request.urlopen(req); j=json.load(r); print("deploy ok:", j.get('success'), j.get('errors'))
except urllib.error.HTTPError as e: print('ERR',e.code,e.read()[:600])
