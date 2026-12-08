"""Aperçu local des semaines à thème.

Lance Cinéclub sur une base de démonstration jetable (jamais la vraie base) et ouvre
http://localhost:3340/apercu : un bouton par thème, la page « Cette semaine » s'affiche à côté.
"""
import json
import os
import tempfile
import threading
import webbrowser
from pathlib import Path
from urllib.parse import urlparse, parse_qs

DEMO = Path(tempfile.gettempdir()) / 'cineclub-apercu-themes.sqlite3'
if DEMO.exists():
    DEMO.unlink()
os.environ['DATABASE_PATH'] = str(DEMO)

import server  # noqa: E402  (après DATABASE_PATH : le serveur lit la base de démo)

PORT = int(os.environ.get('PORT', '3340'))
FILMS = [(1, 'Le Voyage de Chihiro', '2001'), (2, 'In the Mood for Love', '2000'), (3, 'Parasite', '2019'),
         (4, 'Mad Max: Fury Road', '2015'), (5, 'Le Samouraï', '1967'), (6, 'Rocky', '1976')]


def seed():
    server.initialize()
    with server.connect() as db:
        db.executemany('INSERT OR IGNORE INTO members VALUES (?,?)',
                       [(2, 'Alice'), (3, 'Bob'), (4, 'Chloé'), (5, 'David'), (6, 'Emma')])
        week = server.monday(server.now())
        for member, title, year in FILMS[:5]:
            db.execute('INSERT INTO proposals(member_id,week,title,year) VALUES (?,?,?,?)', (member, week, title, year))
        db.execute('INSERT OR REPLACE INTO themes VALUES (?,?)', (week, 'Horreur'))
    return week


WEEK = seed()

PAGE = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aperçu des thèmes · Cinéclub</title><style>
body{margin:0;font:14px/1.4 system-ui,sans-serif;background:#efede6;color:#282a26;display:grid;grid-template-columns:260px 1fr;height:100vh}
aside{padding:20px;overflow:auto;border-right:1px solid #ddd9cc;background:#f8f6f1}
h1{font-size:18px;margin:0 0 4px}p{margin:0 0 16px;color:#7a7a70;font-size:12px}
button{display:block;width:100%;text-align:left;margin:0 0 6px;padding:9px 12px;border:1px solid #ddd9cc;border-radius:8px;background:#fffefa;cursor:pointer;font:inherit}
button:hover{border-color:#282a26}button.on{background:#282a26;color:#fffdf7;border-color:#282a26}
.sizes{display:flex;gap:6px;margin:0 0 16px}.sizes button{text-align:center;margin:0}
h2{font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#7a7a70;margin:18px 0 8px}
form{display:flex;gap:6px}input{flex:1;min-width:0;padding:9px;border:1px solid #ddd9cc;border-radius:8px;font:inherit}form button{width:auto;margin:0}
main{display:grid;place-items:start center;overflow:auto;padding:20px}
iframe{border:0;border-radius:14px;background:#fff;box-shadow:0 20px 60px #0002;width:1280px;height:calc(100vh - 40px);transition:width .3s}
iframe.mobile{width:390px;height:844px}
</style></head><body><aside><h1>Aperçu des thèmes</h1><p>Base de démonstration locale : ta vraie base n’est pas touchée.</p>
<div class="sizes"><button data-size="pc" class="on">PC</button><button data-size="mobile">Mobile</button></div>
<h2>Thèmes de la liste</h2><div id="list"></div><h2>Autres</h2>
<button data-theme="">Semaine normale (sans thème)</button>
<form id="custom"><input id="free" placeholder="Thème libre, ex. Films de Noël"><button>Voir</button></form></aside>
<main><iframe id="view" title="Page Cette semaine"></iframe></main>
<script>
localStorage.setItem('cineclub.member','2');
const ideas=__IDEAS__, view=document.getElementById('view');
document.getElementById('list').innerHTML=ideas.map(t=>`<button data-theme="${t.replace(/"/g,'&quot;')}">${t}</button>`).join('');
async function show(theme){
  await fetch('/apercu/theme?name='+encodeURIComponent(theme));
  document.querySelectorAll('[data-theme]').forEach(b=>b.classList.toggle('on',b.dataset.theme===theme));
  view.src='/?t='+Date.now()+'#week';
}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.theme!==undefined)show(b.dataset.theme);
  if(b.dataset.size){view.classList.toggle('mobile',b.dataset.size==='mobile');document.querySelectorAll('[data-size]').forEach(x=>x.classList.toggle('on',x===b));}});
document.getElementById('custom').onsubmit=e=>{e.preventDefault();const t=document.getElementById('free').value.trim();if(t)show(t);};
show(ideas[0]);
</script></body></html>"""


class Handler(server.Handler):
    def do_GET(self):
        url = urlparse(self.path)
        if url.path == '/apercu':
            body = PAGE.replace('__IDEAS__', json.dumps(server.THEME_IDEAS, ensure_ascii=False)).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if url.path == '/apercu/theme':
            name = parse_qs(url.query).get('name', [''])[0].strip()[:60]
            with server.connect() as db:
                db.execute('DELETE FROM themes WHERE week=?', (WEEK,))
                if name:
                    db.execute('INSERT INTO themes VALUES (?,?)', (WEEK, name))
            return self.reply({'ok': True, 'theme': name})
        return super().do_GET()

    def end_headers(self):
        # Pas de cache pendant l'aperçu : chaque modification du CSS se voit au rechargement.
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    address = 'http://localhost:%s/apercu' % PORT
    print('Aperçu des thèmes : ' + address, flush=True)
    print('Ferme cette fenêtre pour arrêter.', flush=True)
    if not os.environ.get('NO_BROWSER'):
        threading.Timer(1, lambda: webbrowser.open(address)).start()
    server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
