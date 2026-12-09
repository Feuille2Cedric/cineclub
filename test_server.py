import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
import server


class CineTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous = server.DB
        server.DB = Path(self.tmp.name) / 'test.sqlite3'
        server.initialize()
        self.week = '2026-10-05'
        self.close = server.deadline(self.week)

    def tearDown(self):
        server.DB = self.previous
        self.tmp.cleanup()

    def propose(self):
        return server.mutate('/api/proposal',dict(member_id=1,week=self.week,title='Le Voyage',year='2026'),self.close-timedelta(seconds=1))

    def test_one_proposal_and_closed_session(self):
        self.propose()
        with self.assertRaises(server.sqlite3.IntegrityError):self.propose()
        server.mutate('/api/draw',dict(member_id=1,week=self.week),self.close)
        with self.assertRaises(ValueError):
            server.mutate('/api/proposal',dict(member_id=1,week=self.week,title='Trop tard'),self.close)
        with self.assertRaises(ValueError):
            server.mutate('/api/remove',dict(member_id=1,week=self.week),self.close)

    def seed(self, weeks):
        """weeks: liste de (semaine, [membres qui proposent], membre gagnant ou None)."""
        with server.connect() as db:
            db.executemany('INSERT OR IGNORE INTO members VALUES (?,?)', [(2,'Alice'),(3,'Bob')])
            for week, members, winner in weeks:
                for m in members:
                    db.execute('INSERT INTO proposals(member_id,week,title) VALUES (?,?,?)', (m, week, f'Film {m} {week}'))
                if winner:
                    pid = db.execute('SELECT id FROM proposals WHERE week=? AND member_id=?', (week, winner)).fetchone()[0]
                    db.execute('INSERT INTO draws(week,proposal_id,drawn_at) VALUES (?,?,?)', (week, pid, week))

    def tickets(self, week):
        with server.connect() as db:
            return {o['member_id']: o['tickets'] for o in server.draw_odds(db, week)}

    def test_fading_penalty_tickets(self):
        self.seed([('2026-09-07',[1,2,3],1), ('2026-09-14',[1,2,3],2), ('2026-09-21',[2,3],3), ('2026-09-28',[1,2,3],None)])
        # 1 tiré le 07/09 puis a proposé le 14/09 seulement (pas le 21/09) -> 2 billets
        # 2 tiré le 14/09 puis a proposé le 21/09 -> 2 billets ; 3 vient d'être tiré -> 1 billet
        self.assertEqual(self.tickets('2026-09-28'), {1: 2, 2: 2, 3: 1})

    def test_tickets_keep_rising_without_cap(self):
        weeks = [(f'2026-0{m}-{d:02d}', [1, 2], 1) for m, d in [(6,1),(6,8)]]
        weeks += [(w, [1, 2, 3], 3) for w in ['2026-06-15','2026-06-22','2026-06-29','2026-07-06','2026-07-13','2026-07-20','2026-07-27']]
        weeks.append(('2026-08-03', [1, 2, 3], None))
        self.seed(weeks)
        # 1 : tiré le 08/06 puis 7 sessions perdues -> 8 ; 2 : jamais tiré, 9 sessions perdues -> 5+9 = 14
        self.assertEqual(self.tickets('2026-08-03'), {1: 8, 2: 14, 3: 1})

    def test_draw_stores_odds_and_respects_weights(self):
        self.seed([('2026-09-28',[1,2],1), ('2026-10-05',[1,2],None)])
        with patch('server.secrets.randbelow', return_value=0) as rb:
            result = server.mutate('/api/draw', dict(member_id=1, week=self.week), self.close)
        rb.assert_called_once_with(7)
        self.assertEqual([o['tickets'] for o in result['odds']], [1, 6])
        draw = [d for d in server.snapshot()['draws'] if d['week'] == self.week][0]
        self.assertEqual(draw['odds'], result['odds'])
        again = server.mutate('/api/draw', dict(member_id=1, week=self.week), self.close)
        self.assertTrue(again['already_drawn'])
        self.assertEqual(again['odds'], result['odds'])

    def test_bonus_draw_from_old_never_drawn_films(self):
        self.seed([('2026-09-21',[1,2,3],1), ('2026-09-28',[1,2,3],2), ('2026-10-05',[1],None)])
        with server.connect() as db:
            # Doublon : même film proposé deux fois -> une seule chance
            db.execute("UPDATE proposals SET title='Film 3 2026-09-21' WHERE week='2026-09-28' AND member_id=3")
            pool = server.bonus_pool(db, self.week)
            titles = sorted(r[0] for r in db.execute('SELECT title FROM proposals WHERE id IN (%s)' % ','.join('?' * len(pool)), pool))
        self.assertEqual(titles, ['Film 1 2026-09-28', 'Film 2 2026-09-21', 'Film 3 2026-09-21'])
        result = server.mutate('/api/bonus', dict(member_id=1, week=self.week), self.close - timedelta(days=1))
        self.assertEqual(result['pool_size'], 3)
        again = server.mutate('/api/bonus', dict(member_id=1, week=self.week), self.close - timedelta(days=1))
        self.assertTrue(again['already_drawn'])
        self.assertEqual(again['proposal_id'], result['proposal_id'])
        with server.connect() as db:
            self.assertEqual(len(server.bonus_pool(db, '2026-10-12')), 3)
        with patch.object(server, 'MEMBERS', [(1, 'Cédric'), (2, 'Alice')]):
            with self.assertRaises(ValueError):
                server.mutate('/api/bonus', dict(member_id=2, week='2026-10-12'), self.close + timedelta(days=1))

    def test_bonus_draw_empty_pool(self):
        with self.assertRaises(ValueError):
            server.mutate('/api/bonus', dict(member_id=1, week=self.week), self.close - timedelta(days=1))

    def test_theme_every_three_or_four_weeks(self):
        with server.connect() as db:
            server.ensure_themes(db, '2026-10-05')
            first = db.execute('SELECT week FROM themes').fetchall()
            self.assertEqual([r[0] for r in first], ['2026-10-12'])
            for week in ['2026-10-12', '2026-10-19', '2026-11-09', '2026-12-28']:
                server.ensure_themes(db, week)
            rows = db.execute('SELECT week, theme FROM themes ORDER BY week').fetchall()
        weeks = [server.date.fromisoformat(r[0]) for r in rows]
        self.assertTrue(all((b - a).days in (21, 28) for a, b in zip(weeks, weeks[1:])))
        self.assertGreater(rows[-1][0], '2026-12-28')
        self.assertTrue(all(a[1] != b[1] for a, b in zip(rows, rows[1:])))

    def test_only_cedric_changes_upcoming_theme(self):
        snap = server.snapshot()
        week = snap['themes'][-1]['week']
        server.mutate('/api/theme', dict(member_id=1, week=week, theme='Horreur'))
        self.assertEqual(server.snapshot()['themes'][-1]['theme'], 'Horreur')
        with self.assertRaises(ValueError):
            server.mutate('/api/theme', dict(member_id=1, week='2020-01-06', theme='Western'))

    def test_draw_once_even_concurrently(self):
        self.propose()
        with ThreadPoolExecutor(max_workers=6) as pool:
            results=list(pool.map(lambda _:server.mutate('/api/draw',dict(member_id=1,week=self.week),self.close),range(12)))
        self.assertEqual(sum(not r['already_drawn'] for r in results),1)
        with server.connect() as db:
            rows=db.execute('select * from draws').fetchall()
            self.assertEqual(len(rows),1)
            self.assertEqual(rows[0]['proposal_id'],1)

    def test_no_automatic_draw_and_delayed_manual_draw(self):
        self.propose()
        with patch.object(server,'now',return_value=self.close+timedelta(days=15)):
            self.assertEqual(server.snapshot()['draws'],[])
        server.mutate('/api/draw',dict(member_id=1,week=self.week),self.close+timedelta(days=15))
        with server.connect() as db:self.assertEqual(db.execute('select count(*) from draws').fetchone()[0],1)

    def test_only_cedric_can_draw(self):
        self.propose()
        with patch.object(server,'MEMBERS',[(1,'Cédric'),(2,'Test')]):
            server.initialize()
            with self.assertRaisesRegex(ValueError,'Seul Cédric'):
                server.mutate('/api/draw',dict(member_id=2,week=self.week),self.close)

    def test_empty_and_future_draw_rejected(self):
        for week in [self.week,'2026-10-12']:
            with self.assertRaises(ValueError):server.mutate('/api/draw',dict(member_id=1,week=week),self.close)

    def test_paris_dst(self):
        self.assertEqual(server.deadline('2026-03-16').utcoffset(),timedelta(hours=1))
        self.assertEqual(server.deadline('2026-03-23').utcoffset(),timedelta(hours=2))
        self.assertEqual(server.deadline('2026-10-19').utcoffset(),timedelta(hours=1))

    def test_zero_score_seen_and_review_persist(self):
        self.propose()
        data=dict(member_id=1,proposal_id=1,seen=True,score=0,review='Pas convaincu.')
        server.mutate('/api/rating',data,self.close)
        with server.connect() as db:
            row=db.execute('select * from ratings').fetchone()
            self.assertEqual(row['score'],0)
            self.assertEqual(row['review'],'Pas convaincu.')
        data.update(seen=False,score=None)
        server.mutate('/api/rating',data,self.close)
        with server.connect() as db:self.assertIsNone(db.execute('select score from ratings').fetchone()[0])

    def test_invalid_member_score_and_poster(self):
        self.propose()
        for score in (-1,11,True,1.5):
            with self.assertRaises(ValueError):server.mutate('/api/rating',dict(member_id=1,proposal_id=1,seen=True,score=score),self.close)
        with self.assertRaises(ValueError):server.mutate('/api/rating',dict(member_id=2,proposal_id=1,seen=True,score=8),self.close)
        with self.assertRaises(ValueError):server.mutate('/api/rating',dict(member_id=1,proposal_id=1,seen=False,score=8),self.close)

    def test_no_sunday_deadline(self):
        with patch.object(server,'now',return_value=self.close):
            self.assertEqual(server.snapshot()['week'],self.week)
        server.mutate('/api/proposal',dict(member_id=1,week=self.week,title='Encore possible'),self.close+timedelta(seconds=30))

    def test_tmdb_mapping(self):
        from io import BytesIO
        with patch.dict(server.os.environ,{'TMDB_TOKEN':'test'}), patch.object(server,'urlopen',return_value=BytesIO(b'{"results":[{"id":12,"title":"Film","poster_path":"/poster.jpg","release_date":"2001-04-12","overview":"Resume"}]}')):
            film=server.search('Film')['results'][0]
            self.assertEqual(film['year'],'2001')
            self.assertEqual(film['tmdb_id'],12)
            server.mutate('/api/proposal',dict(film,member_id=1,week=self.week),self.close-timedelta(seconds=1))
            with server.connect() as db:
                row=db.execute('select * from proposals').fetchone()
                self.assertEqual(row['tmdb_id'],12)

    def club(self):
        with server.connect() as db:
            db.executemany('INSERT OR IGNORE INTO members VALUES (?,?)', [(2,'Alice'),(3,'Bob')])
        return patch.object(server, 'MEMBERS', [(1,'Cédric'),(2,'Alice'),(3,'Bob')])

    def test_same_film_blocked_this_week(self):
        t = self.close - timedelta(seconds=1)
        with self.club():
            server.mutate('/api/proposal', dict(member_id=2, week=self.week, title='Alien', year='1979', tmdb_id=348), t)
            with self.assertRaisesRegex(ValueError, 'déjà proposé cette semaine par Alice'):
                server.mutate('/api/proposal', dict(member_id=3, week=self.week, title='Alien', year='1979', tmdb_id=348), t)
            # Même film saisi à la main (titre + année) : bloqué aussi.
            with self.assertRaisesRegex(ValueError, 'déjà proposé'):
                server.mutate('/api/proposal', dict(member_id=3, week=self.week, title='ALIEN !', year='1979'), t)
            server.mutate('/api/proposal', dict(member_id=3, week=self.week, title='Aliens', year='1986', tmdb_id=679), t)

    def test_drawn_film_blocked_but_undrawn_can_come_back(self):
        self.seed([('2026-09-28', [2, 3], 2)])
        t = self.close - timedelta(seconds=1)
        with self.club():
            with self.assertRaisesRegex(ValueError, 'déjà été tiré'):
                server.mutate('/api/proposal', dict(member_id=3, week=self.week, title='Film 2 2026-09-28'), t)
            server.mutate('/api/proposal', dict(member_id=3, week=self.week, title='Film 3 2026-09-28'), t)

    def test_likes_and_replies(self):
        self.propose()
        t = self.close
        with self.club():
            with self.assertRaisesRegex(ValueError, 'Avis introuvable'):
                server.mutate('/api/reply', dict(member_id=2, proposal_id=1, author_id=1, body='Hein ?'), t)
            server.mutate('/api/rating', dict(member_id=1, proposal_id=1, seen=True, score=9, review='Superbe'), t)
            with self.assertRaises(ValueError):
                server.mutate('/api/like', dict(member_id=1, proposal_id=1, author_id=1, liked=True), t)
            for _ in range(2):
                server.mutate('/api/like', dict(member_id=2, proposal_id=1, author_id=1, liked=True), t)
            reply = server.mutate('/api/reply', dict(member_id=2, proposal_id=1, author_id=1, body='Pas d’accord'), t)['reply_id']
            server.mutate('/api/like', dict(member_id=3, reply_id=reply, liked=True), t)
            with self.assertRaises(ValueError):
                server.mutate('/api/reply', dict(member_id=2, proposal_id=1, author_id=1, body='   '), t)
            with self.assertRaisesRegex(ValueError, 'propres réponses'):
                server.mutate('/api/reply-delete', dict(member_id=3, reply_id=reply), t)
            with patch.object(server, 'now', return_value=t):
                state = server.snapshot()
            self.assertEqual(len(state['review_likes']), 1)
            self.assertEqual(state['replies'][0]['body'], 'Pas d’accord')
            self.assertEqual(len(state['reply_likes']), 1)
            self.assertTrue(state['ratings'][0]['review_at'])
            server.mutate('/api/like', dict(member_id=2, proposal_id=1, author_id=1, liked=False), t)
            server.mutate('/api/reply-delete', dict(member_id=2, reply_id=reply), t)
            with server.connect() as db:
                self.assertEqual([db.execute(f'SELECT count(*) FROM {x}').fetchone()[0] for x in ('review_likes', 'replies', 'reply_likes')], [0, 0, 0])

    def test_bonus_never_redraws_a_drawn_film(self):
        """Film tiré via TMDB, puis reproposé plusieurs semaines (dont une fois saisi à la main) : jamais en bonus."""
        with server.connect() as db:
            db.executemany('INSERT OR IGNORE INTO members VALUES (?,?)', [(2,'Alice'),(3,'Bob')])
            rows = [(2,'2026-09-07','Alien','1979',348),(2,'2026-09-14','alien','1979',None),(3,'2026-09-21','Alien','1979',348),
                    (3,'2026-09-07','Heat','1995',949),(2,'2026-09-21','HEAT','1995',None)]
            for m, w, t, y, tm in rows:
                db.execute('INSERT INTO proposals(member_id,week,title,year,tmdb_id) VALUES (?,?,?,?,?)', (m, w, t, y, tm))
            db.execute("INSERT INTO draws(week,proposal_id,drawn_at) VALUES ('2026-09-28',3,'x')")
            pool = server.bonus_pool(db, self.week)
            titles = [db.execute('SELECT title FROM proposals WHERE id=?', (i,)).fetchone()[0] for i in pool]
        self.assertEqual(titles, ['Heat'])

    def test_bonus_win_resets_tickets(self):
        self.seed([('2026-09-07',[1,2,3],1), ('2026-09-14',[1,2,3],1), ('2026-09-21',[1,2,3],None)])
        self.assertEqual(self.tickets('2026-09-21'), {1: 1, 2: 7, 3: 7})
        with server.connect() as db:  # Bonus de la semaine du 21/09 : le film de Bob (proposé le 07/09)
            pid = db.execute("SELECT id FROM proposals WHERE member_id=3 AND week='2026-09-07'").fetchone()[0]
            db.execute("INSERT INTO bonus_draws VALUES ('2026-09-21',?,'x',4)", (pid,))
        self.assertEqual(self.tickets('2026-09-21'), {1: 1, 2: 7, 3: 1})

    def test_external_urls_are_validated(self):
        self.assertFalse(server.trusted_image('https://mzstatic.com.evil.test/a'))
        self.assertFalse(server.trusted_store('javascript:alert(1)'))
        self.assertFalse(server.trusted_store('https://itunes.apple.com.evil.test/a'))
        self.assertTrue(server.trusted_image('https://is1-ssl.mzstatic.com/image/a.jpg'))

if __name__=='__main__':unittest.main()
