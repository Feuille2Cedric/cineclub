import json
import os
import re
import secrets
import sqlite3
from datetime import datetime, date, time, timedelta
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, urlencode
from urllib.request import Request, urlopen
from urllib.error import URLError
import pytz
from members import MEMBERS

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get('DATABASE_PATH', str(ROOT / 'cineclub.sqlite3')))
PARIS = pytz.timezone('Europe/Paris')


def now():
    return datetime.now(PARIS)


def monday(moment):
    day = moment.astimezone(PARIS).date()
    return (day - timedelta(days=day.weekday())).isoformat()


def deadline(week):
    return PARIS.localize(datetime.combine(date.fromisoformat(week) + timedelta(days=6), time(23, 59)))


def connect():
    db = sqlite3.connect(str(DB), timeout=20)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    return db


def initialize():
    DB.parent.mkdir(parents=True, exist_ok=True)
    with connect() as db:
        db.executescript('''
        CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS proposals(
          id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id),
          week TEXT NOT NULL, title TEXT NOT NULL, year TEXT NOT NULL DEFAULT '',
          poster TEXT NOT NULL DEFAULT '', overview TEXT NOT NULL DEFAULT '', tmdb_id INTEGER,
          UNIQUE(member_id, week));
        CREATE TABLE IF NOT EXISTS draws(
          week TEXT PRIMARY KEY, proposal_id INTEGER REFERENCES proposals(id), drawn_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS ratings(
          proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
          member_id INTEGER NOT NULL REFERENCES members(id), seen INTEGER NOT NULL DEFAULT 0,
          score INTEGER CHECK(score BETWEEN 0 AND 10), review TEXT NOT NULL DEFAULT '',
          PRIMARY KEY(proposal_id,member_id));
        ''')
        columns = {r['name'] for r in db.execute('PRAGMA table_info(proposals)')}
        if 'apple_id' not in columns:
            db.execute('ALTER TABLE proposals ADD COLUMN apple_id INTEGER')
        if 'store_url' not in columns:
            db.execute("ALTER TABLE proposals ADD COLUMN store_url TEXT NOT NULL DEFAULT ''")
        if 'odds' not in {r['name'] for r in db.execute('PRAGMA table_info(draws)')}:
            db.execute('ALTER TABLE draws ADD COLUMN odds TEXT')
        db.executescript('''
        CREATE TABLE IF NOT EXISTS bonus_draws(
          week TEXT PRIMARY KEY, proposal_id INTEGER NOT NULL REFERENCES proposals(id),
          drawn_at TEXT NOT NULL, pool_size INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS themes(week TEXT PRIMARY KEY, theme TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS review_likes(
          proposal_id INTEGER NOT NULL, author_id INTEGER NOT NULL, member_id INTEGER NOT NULL REFERENCES members(id),
          PRIMARY KEY(proposal_id, author_id, member_id),
          FOREIGN KEY(proposal_id, author_id) REFERENCES ratings(proposal_id, member_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS replies(
          id INTEGER PRIMARY KEY, proposal_id INTEGER NOT NULL, author_id INTEGER NOT NULL,
          member_id INTEGER NOT NULL REFERENCES members(id), body TEXT NOT NULL, created_at TEXT NOT NULL,
          FOREIGN KEY(proposal_id, author_id) REFERENCES ratings(proposal_id, member_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS reply_likes(
          reply_id INTEGER NOT NULL REFERENCES replies(id) ON DELETE CASCADE,
          member_id INTEGER NOT NULL REFERENCES members(id), PRIMARY KEY(reply_id, member_id));
        ''')
        if 'review_at' not in {r['name'] for r in db.execute('PRAGMA table_info(ratings)')}:
            db.execute('ALTER TABLE ratings ADD COLUMN review_at TEXT')
        db.executemany('INSERT INTO members VALUES (?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name', MEMBERS)


START_TICKETS = 5
THEME_IDEAS = ['Horreur', 'Science-fiction', 'Comédie', 'Film d’animation', 'Années 80', 'Thriller',
               'Western', 'Film noir', 'Comédie musicale', 'Film de casse', 'Cinéma asiatique',
               'Film de moins de 90 minutes', 'Premier film d’un réalisateur']


def draw_odds(db, week):
    """Billets de chaque proposition de la session, sans plafond.

    Jamais tiré : 5 billets, +1 par session tirée où le membre a proposé.
    Déjà tiré (tirage principal OU bonus) : 1 billet, +1 par session tirée depuis où il a proposé sans être choisi.
    """
    past = db.execute('SELECT d.week, p.member_id AS winner FROM draws d JOIN proposals p ON p.id=d.proposal_id '
                      'WHERE d.week<? ORDER BY d.week', (week,)).fetchall()
    bonus = db.execute('SELECT b.week, p.member_id AS winner FROM bonus_draws b JOIN proposals p ON p.id=b.proposal_id '
                       'WHERE b.week<=?', (week,)).fetchall()
    last_win = {}
    for row in [*past, *bonus]:
        last_win[row['winner']] = max(last_win.get(row['winner'], ''), row['week'])
    proposers = {}
    for row in db.execute('SELECT week, member_id FROM proposals WHERE week<?', (week,)):
        proposers.setdefault(row['week'], set()).add(row['member_id'])
    odds = []
    for choice in db.execute('SELECT id, member_id FROM proposals WHERE week=? ORDER BY id', (week,)).fetchall():
        member = choice['member_id']
        last = last_win.get(member)
        base = 1 if last else START_TICKETS
        tickets = base + sum(1 for row in past if (not last or row['week'] > last) and member in proposers.get(row['week'], ()))
        odds.append({'proposal_id': choice['id'], 'member_id': member, 'tickets': tickets})
    return odds


def film_key(film):
    if film['tmdb_id']:
        return 'tmdb:%s' % film['tmdb_id']
    if film['apple_id']:
        return 'apple:%s' % film['apple_id']
    return title_key(film)


def title_key(film):
    return 'title:%s|%s' % (re.sub(r'[\W_]+', ' ', film['title'].lower()).strip(), film['year'] or '')


def same_film(a, b):
    return film_key(a) == film_key(b) or title_key(a) == title_key(b)


def duplicate_error(db, film, member, week):
    """Refuse un film déjà tiré (donc vu par le club) ou déjà proposé cette semaine par quelqu'un d'autre."""
    for row in db.execute('SELECT p.*, d.week AS drawn_week FROM proposals p JOIN '
                          '(SELECT proposal_id, week FROM draws UNION ALL SELECT proposal_id, week FROM bonus_draws) d '
                          'ON d.proposal_id=p.id ORDER BY d.week'):
        if same_film(row, film):
            return '« %s » a déjà été tiré au sort (semaine du %s) : le club l’a déjà vu.' % (film['title'], row['drawn_week'])
    for row in db.execute('SELECT p.*, m.name FROM proposals p JOIN members m ON m.id=p.member_id '
                          'WHERE p.week=? AND p.member_id<>?', (week, member)):
        if same_film(row, film):
            return '« %s » est déjà proposé cette semaine par %s.' % (film['title'], row['name'])
    return None


def bonus_pool(db, week):
    """Anciens films proposés, jamais tirés (ni au tirage principal ni en bonus), un par film.

    Un film compte comme « le même » s'il a le même identifiant TMDB/Apple OU le même titre + année
    (ex. une fois choisi dans la recherche, une fois saisi à la main).
    """
    drawn = db.execute('SELECT p.* FROM proposals p WHERE p.id IN (SELECT proposal_id FROM draws UNION SELECT proposal_id FROM bonus_draws)').fetchall()
    seen = {film_key(r) for r in drawn} | {title_key(r) for r in drawn}
    pool = []
    for film in db.execute('SELECT * FROM proposals WHERE week<? ORDER BY id', (week,)):
        keys = {film_key(film), title_key(film)}
        if not keys & seen:
            pool.append(film['id'])
        seen |= keys
    return pool


def plus_weeks(week, n):
    return (date.fromisoformat(week) + timedelta(weeks=n)).isoformat()


def ensure_themes(db, week):
    """Planifie une semaine à thème toutes les 3 ou 4 semaines, toujours une d'avance."""
    rows = db.execute('SELECT week, theme FROM themes ORDER BY week').fetchall()
    if not rows:
        db.execute('INSERT INTO themes VALUES (?,?)', (plus_weeks(week, 1), secrets.choice(THEME_IDEAS)))
        return
    latest, theme = rows[-1]['week'], rows[-1]['theme']
    while latest <= week:
        latest = plus_weeks(latest, secrets.choice((3, 4)))
        theme = secrets.choice([t for t in THEME_IDEAS if t != theme])
        db.execute('INSERT INTO themes VALUES (?,?)', (latest, theme))


def pick(odds):
    target = secrets.randbelow(sum(o['tickets'] for o in odds))
    for entry in odds:
        target -= entry['tickets']
        if target < 0:
            return entry['proposal_id']


def draw_row(row):
    item = dict(row)
    item['odds'] = json.loads(item['odds']) if item.get('odds') else None
    return item


def snapshot():
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        moment = now()
        week = monday(moment)
        ensure_themes(db, week)
        return dict(members=[dict(r) for r in db.execute('SELECT id,name FROM members ORDER BY id')], week=week,
                    draw_admin_id=1, server_time=moment.isoformat(),
                    proposals=[dict(r) for r in db.execute('SELECT * FROM proposals ORDER BY week DESC,id')],
                    draws=[draw_row(r) for r in db.execute('SELECT * FROM draws ORDER BY week DESC')],
                    ratings=[dict(r) for r in db.execute('SELECT * FROM ratings')],
                    bonus_draws=[dict(r) for r in db.execute('SELECT * FROM bonus_draws ORDER BY week DESC')],
                    themes=[dict(r) for r in db.execute('SELECT * FROM themes ORDER BY week')],
                    review_likes=[dict(r) for r in db.execute('SELECT * FROM review_likes')],
                    replies=[dict(r) for r in db.execute('SELECT * FROM replies ORDER BY id')],
                    reply_likes=[dict(r) for r in db.execute('SELECT * FROM reply_likes')],
                    theme_ideas=THEME_IDEAS, bonus_pool=len(bonus_pool(db, week)),
                    search_available=True)


def text_field(data, key, limit, required=False):
    value = data.get(key, '')
    if not isinstance(value, str) or len(value.strip()) > limit or (required and not value.strip()):
        raise ValueError('Champ invalide : ' + key)
    return value.strip()


def mutate(path, data, moment=None):
    if path == '/api/member':
        name = text_field(data, 'name', 40, True)
        with connect() as db:
            if db.execute('SELECT 1 FROM members WHERE lower(trim(name))=lower(trim(?))', (name,)).fetchone():
                raise ValueError('Ce prénom existe déjà.')
            cursor = db.execute('INSERT INTO members(name) VALUES (?)', (name,))
            return {'ok': True, 'member': {'id': cursor.lastrowid, 'name': name}}
    member = data.get('member_id')
    if type(member) is not int or member not in {i for i,n in MEMBERS}:
        raise ValueError('Choisis un membre du club.')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        moment = moment or now()
        if path == '/api/draw':
            if member != 1:
                raise ValueError('Seul Cédric peut lancer le tirage.')
            week = text_field(data, 'week', 10, True)
            parsed = date.fromisoformat(week)
            if parsed.isoformat() != week or parsed.weekday() != 0 or week > monday(moment):
                raise ValueError('Session invalide.')
            existing = db.execute('SELECT * FROM draws WHERE week=?', (week,)).fetchone()
            if existing:
                return {'ok': True, 'proposal_id': existing['proposal_id'], 'already_drawn': True, 'odds': draw_row(existing)['odds']}
            odds = draw_odds(db, week)
            if not odds:
                raise ValueError('Il faut au moins une proposition pour lancer le tirage.')
            chosen = pick(odds)
            db.execute('INSERT INTO draws(week, proposal_id, drawn_at, odds) VALUES (?,?,?,?)',
                       (week, chosen, moment.isoformat(), json.dumps(odds)))
            return {'ok': True, 'proposal_id': chosen, 'already_drawn': False, 'odds': odds}
        elif path == '/api/bonus':
            if member != 1:
                raise ValueError('Seul Cédric peut lancer le tirage bonus.')
            week = monday(moment)
            if data.get('week') != week:
                raise ValueError('Cette session est fermée. Actualise la page.')
            existing = db.execute('SELECT * FROM bonus_draws WHERE week=?', (week,)).fetchone()
            if existing:
                return {'ok': True, 'proposal_id': existing['proposal_id'], 'already_drawn': True, 'pool_size': existing['pool_size']}
            pool = bonus_pool(db, week)
            if not pool:
                raise ValueError('Aucun ancien film à tirer : tous ont déjà été choisis.')
            chosen = secrets.choice(pool)
            db.execute('INSERT INTO bonus_draws VALUES (?,?,?,?)', (week, chosen, moment.isoformat(), len(pool)))
            return {'ok': True, 'proposal_id': chosen, 'already_drawn': False, 'pool_size': len(pool), 'pool': pool}
        elif path == '/api/theme':
            if member != 1:
                raise ValueError('Seul Cédric peut changer le thème.')
            week = text_field(data, 'week', 10, True)
            theme = text_field(data, 'theme', 60, True)
            if week < monday(moment) or not db.execute('SELECT 1 FROM themes WHERE week=?', (week,)).fetchone():
                raise ValueError('Semaine à thème introuvable.')
            db.execute('UPDATE themes SET theme=? WHERE week=?', (theme, week))
        elif path in ('/api/proposal', '/api/remove'):
            week = monday(moment)
            if data.get('week') != week:
                raise ValueError('Cette session est fermée. Actualise la page.')
            if db.execute('SELECT 1 FROM draws WHERE week=?', (week,)).fetchone():
                raise ValueError('Le tirage a déjà eu lieu. Les propositions sont closes pour cette semaine.')
            if path == '/api/remove':
                db.execute('DELETE FROM proposals WHERE member_id=? AND week=?', (member, week))
            else:
                title = text_field(data, 'title', 200, True)
                year = text_field(data, 'year', 4)
                if year and (len(year) != 4 or not year.isdigit()):
                    raise ValueError('Année invalide.')
                poster = text_field(data, 'poster', 500)
                if poster and not trusted_image(poster):
                    raise ValueError('Affiche invalide.')
                overview = text_field(data, 'overview', 5000)
                tmdb_id = data.get('tmdb_id')
                if tmdb_id is not None and (type(tmdb_id) is not int or tmdb_id <= 0):
                    raise ValueError('Film invalide.')
                apple_id = data.get('apple_id')
                if apple_id is not None and (type(apple_id) is not int or apple_id <= 0):
                    raise ValueError('Film Apple invalide.')
                store_url = text_field(data, 'store_url', 2000)
                if store_url and not trusted_store(store_url):
                    raise ValueError('Lien Apple invalide.')
                problem = duplicate_error(db, dict(title=title, year=year, tmdb_id=tmdb_id, apple_id=apple_id), member, week)
                if problem:
                    raise ValueError(problem)
                db.execute('INSERT INTO proposals(member_id,week,title,year,poster,overview,tmdb_id,apple_id,store_url) VALUES (?,?,?,?,?,?,?,?,?)',
                           (member,week,title,year,poster,overview,tmdb_id,apple_id,store_url))
        elif path == '/api/rating':
            proposal = data.get('proposal_id')
            if type(proposal) is not int or not db.execute('SELECT 1 FROM proposals WHERE id=?', (proposal,)).fetchone():
                raise ValueError('Film introuvable.')
            score = data.get('score')
            seen = data.get('seen')
            if score is not None and (type(score) is not int or not 0 <= score <= 10):
                raise ValueError('Choisis une note entre 0 et 10.')
            if type(seen) is not bool or (score is not None and not seen):
                raise ValueError('Un film noté doit être marqué vu.')
            review = text_field(data, 'review', 3000)
            db.execute('INSERT INTO ratings(proposal_id,member_id,seen,score,review,review_at) VALUES (?,?,?,?,?,?) '
                       'ON CONFLICT(proposal_id,member_id) DO UPDATE SET seen=excluded.seen,score=excluded.score,review=excluded.review,'
                       "review_at=CASE WHEN excluded.review='' THEN NULL WHEN excluded.review<>ratings.review THEN excluded.review_at ELSE ratings.review_at END",
                       (proposal,member,int(seen),score,review,moment.isoformat() if review else None))
        elif path == '/api/like':
            liked = data.get('liked')
            if type(liked) is not bool:
                raise ValueError('Like invalide.')
            if 'reply_id' in data:
                reply = data.get('reply_id')
                row = db.execute('SELECT member_id FROM replies WHERE id=?', (reply,)).fetchone() if type(reply) is int else None
                if not row:
                    raise ValueError('Réponse introuvable.')
                if row['member_id'] == member:
                    raise ValueError('Tu ne peux pas liker ta propre réponse.')
                if liked:
                    db.execute('INSERT OR IGNORE INTO reply_likes VALUES (?,?)', (reply, member))
                else:
                    db.execute('DELETE FROM reply_likes WHERE reply_id=? AND member_id=?', (reply, member))
            else:
                proposal, author = review_target(db, data)
                if author == member:
                    raise ValueError('Tu ne peux pas liker ton propre avis.')
                if liked:
                    db.execute('INSERT OR IGNORE INTO review_likes VALUES (?,?,?)', (proposal, author, member))
                else:
                    db.execute('DELETE FROM review_likes WHERE proposal_id=? AND author_id=? AND member_id=?', (proposal, author, member))
        elif path == '/api/reply':
            proposal, author = review_target(db, data)
            body = text_field(data, 'body', 1000, True)
            cursor = db.execute('INSERT INTO replies(proposal_id,author_id,member_id,body,created_at) VALUES (?,?,?,?,?)',
                                (proposal, author, member, body, moment.isoformat()))
            return {'ok': True, 'reply_id': cursor.lastrowid}
        elif path == '/api/reply-delete':
            reply = data.get('reply_id')
            row = db.execute('SELECT member_id FROM replies WHERE id=?', (reply,)).fetchone() if type(reply) is int else None
            if not row:
                raise ValueError('Réponse introuvable.')
            if row['member_id'] != member:
                raise ValueError('Tu ne peux supprimer que tes propres réponses.')
            db.execute('DELETE FROM replies WHERE id=?', (reply,))
        else:
            raise ValueError('Action inconnue.')
    return {'ok': True}


def review_target(db, data):
    proposal, author = data.get('proposal_id'), data.get('author_id')
    if type(proposal) is not int or type(author) is not int or not db.execute(
            "SELECT 1 FROM ratings WHERE proposal_id=? AND member_id=? AND review<>''", (proposal, author)).fetchone():
        raise ValueError('Avis introuvable.')
    return proposal, author


def trusted_image(value):
    u = urlparse(value)
    return u.scheme == 'https' and (u.hostname == 'image.tmdb.org' or (u.hostname or '').endswith('.mzstatic.com') or u.hostname == 'mzstatic.com')


def trusted_store(value):
    u = urlparse(value)
    return u.scheme == 'https' and u.hostname in ('itunes.apple.com', 'tv.apple.com')


def search(query, want_first=False):
    token = os.environ.get('TMDB_TOKEN','').strip()
    if not token: raise ValueError('TMDB_TOKEN n’est pas configuré sur le serveur local.')

    def tmdb(path, **extra):
        url = 'https://api.themoviedb.org/3/' + path + '?' + urlencode(dict(language='fr-FR', **extra))
        try:
            with urlopen(Request(url, headers={'Authorization':'Bearer '+token,'Accept':'application/json'}), timeout=15) as response:
                return json.load(response)
        except (URLError, OSError, ValueError):
            return {}

    payload = tmdb('search/movie', query=query, include_adult='false', page=1)
    results = []
    for r in [r for r in payload.get('results', []) if r.get('id') and r.get('title')][:15]:
        d = tmdb('movie/%s' % r['id'], append_to_response='credits,keywords')
        director = next((c for c in d.get('credits', {}).get('crew', []) if c.get('job') == 'Director'), {})
        first_film = None
        if want_first and director.get('id'):
            directed = sorted((c for c in tmdb('person/%s/movie_credits' % director['id']).get('crew', [])
                               if c.get('job') == 'Director' and c.get('release_date')), key=lambda c: c['release_date'])
            first_film = directed[0]['id'] == r['id'] if directed else None
        results.append(dict(tmdb_id=r['id'], title=r.get('title',''), year=r.get('release_date','')[:4],
                            director=director.get('name',''), overview=(r.get('overview') or '')[:5000],
                            poster='https://image.tmdb.org/t/p/w500'+r['poster_path'] if r.get('poster_path') else '',
                            genres=[dict(id=g['id'], name=g['name']) for g in d.get('genres', [])],
                            runtime=d.get('runtime') or 0,
                            countries=sorted(set(d.get('origin_country', [])) | {c['iso_3166_1'] for c in d.get('production_countries', [])}),
                            keywords=[k['name'].lower() for k in d.get('keywords', {}).get('keywords', [])],
                            first_film=first_film))
    return {'results': results}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / 'static'), **kwargs)

    def reply(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        try:
            if parsed.path == '/api/state':
                return self.reply(snapshot())
            if parsed.path == '/api/search':
                query = parse_qs(parsed.query).get('q', [''])[0].strip()
                if not 2 <= len(query) <= 160:
                    raise ValueError('Saisis au moins deux caractères.')
                return self.reply(search(query, parse_qs(parsed.query).get('first', [''])[0] == '1'))
            if parsed.path.startswith('/api/'):
                return self.reply({'error':'Route inconnue.'},404)
            return super().do_GET()
        except ValueError as error:
            self.reply({'error': str(error)},400)
        except (URLError, OSError):
            self.reply({'error':'Le catalogue est indisponible. Réessaie ou ajoute le film manuellement.'},502)

    def do_POST(self):
        try:
            origin = self.headers.get('Origin')
            if origin and urlparse(origin).netloc != self.headers.get('Host'):
                return self.reply({'error':'Origine refusée.'},403)
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= 20000:
                raise ValueError('Requête invalide.')
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('Requête invalide.')
            self.reply(mutate(urlparse(self.path).path, data))
        except (ValueError, UnicodeError) as error:
            self.reply({'error':str(error)},400)
        except sqlite3.IntegrityError:
            self.reply({'error':'Tu as déjà proposé un film pour cette session. Retire-le pour en choisir un autre.'},409)


if __name__ == '__main__':
    initialize()
    port = int(os.environ.get('PORT','3335'))
    print('Cinéclub : http://localhost:%s' % port, flush=True)
    ThreadingHTTPServer((os.environ.get('HOST','127.0.0.1'), port), Handler).serve_forever()
