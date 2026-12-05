#!/usr/bin/env python3
"""يبني صفحة الويب من قالب + أرقام حقيقية وقت البناء (مفيش رقم مكتوب بالإيد).

المصادر:
  - عدد الأوامر: من البوت اللايف نفسه (probe=cmds)
  - عدد ملفات البكالوريا والمواد: من library.json بتاع تطبيق بكالوريا

الاستخدام:
  python3 build-page.py            # يبني index.html + page-worker.js
  python3 build-page.py --deploy   # يبني وينشر على Cloudflare
"""
import json, sys, uuid, urllib.request, urllib.parse

BOT = "https://mohamed-bot.mofarag.workers.dev"
LIB = "https://bakaloria.mofarag.workers.dev/data/library.json"
ACCOUNT = "04412dd3238c05f57f7e758118e600d3"
WORKER = "mofaragbot"

def get_json(url):
    rq = urllib.request.Request(url, headers={"User-Agent": "mofaragbot-build/1.0", "Accept": "application/json"})
    return json.load(urllib.request.urlopen(rq, timeout=30))

def live_counts():
    key = open('/tmp/dbgkey').read().strip()
    d = get_json(f"{BOT}/health?k={urllib.parse.quote(key)}&probe=cmds")
    n = int(d["n"])
    s = int(d.get("surahs") or 0)
    assert n > 50, f"عدد الأوامر مش منطقي: {n}"
    assert s > 0, f"عدد السور مش منطقي: {s}"
    return n, s

def ar_digits(n):
    return "".join(chr(0x0660 + int(c)) if c.isdigit() else c for c in str(n))

def library_stats():
    d = get_json(LIB)
    books = d if isinstance(d, list) else d.get("books", [])
    subs = {b.get("subject") for b in books if b.get("subject")}
    assert len(books) > 0, "المكتبة رجعت فاضية"
    return len(books), len(subs)

def main():
    cmds, surahs = live_counts()
    books, subjects = library_stats()
    html = open("index.template.html", encoding="utf8").read()
    for k, v in (("{{CMDS}}", cmds), ("{{BOOKS}}", books), ("{{SUBJECTS}}", subjects), ("{{SURAHS_AR}}", ar_digits(surahs))):
        assert k in html, f"placeholder ناقص: {k}"
        html = html.replace(k, str(v))
    assert "{{" not in html, "فيه placeholder ماتعوّضش"
    open("index.html", "w", encoding="utf8").write(html)

    # worker الصفحة: نفس الـHTML جوه template literal
    assert "`" not in html and "${" not in html, "الـHTML فيه باكتيك أو ${ بيكسر الـtemplate literal"
    worker = "// صفحة بوت محمد فرج — مولّدة من build-page.py، متعدلهاش بالإيد\n"
    worker += "const PAGE = `" + html + "`;\n\n"
    worker += """export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok", { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (url.pathname !== "/" && url.pathname !== "/index.html") return new Response("404", { status: 404 });
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" } });
  },
};
"""
    open("page-worker.js", "w", encoding="utf8").write(worker)
    print(f"built: cmds={cmds} surahs={surahs} books={books} subjects={subjects}")

    if "--deploy" in sys.argv:
        tok = open('/tmp/cftok').read().strip()
        meta = {"main_module": "page-worker.js", "compatibility_date": "2026-12-01", "compatibility_flags": [],
                "usage_model": "standard",
                "keep_bindings": ["secret_text", "plain_text", "d1", "ai", "json", "kv_namespace", "secret_key", "analytics_engine"]}
        b = uuid.uuid4().hex
        def part(n, fn, ct, data):
            h = f'--{b}\r\nContent-Disposition: form-data; name="{n}"' + (f'; filename="{fn}"' if fn else '') + f'\r\nContent-Type: {ct}\r\n\r\n'
            return h.encode() + data + b'\r\n'
        body = part('metadata', None, 'application/json', json.dumps(meta).encode())
        body += part('page-worker.js', 'page-worker.js', 'application/javascript+module', worker.encode())
        body += f'--{b}--\r\n'.encode()
        rq = urllib.request.Request(f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/workers/scripts/{WORKER}",
                                    data=body, method='PUT',
                                    headers={"Authorization": "Bearer " + tok, "Content-Type": "multipart/form-data; boundary=" + b})
        j = json.load(urllib.request.urlopen(rq))
        print("deploy:", j.get("success"), j.get("errors"))

if __name__ == "__main__":
    main()
