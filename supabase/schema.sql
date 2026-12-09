-- Tables indépendantes de club-33. Exécuter dans Supabase > SQL Editor.
begin;
create table if not exists public.cine_members (
 id bigint primary key, name text not null check(length(name) between 1 and 40), active boolean not null default true
);
insert into public.cine_members(id,name) values (1,'Cédric') on conflict(id) do update set name=excluded.name;
create unique index if not exists cine_members_name_unique on public.cine_members(lower(btrim(name)));
create table if not exists public.cine_proposals (
 id bigint generated always as identity primary key,
 member_id bigint not null references public.cine_members(id),
 week date not null check(extract(isodow from week)=1),
 title text not null check(length(btrim(title)) between 1 and 200),
 year text not null default '' check(year='' or year ~ '^[0-9]{4}$'),
 poster text not null default '' check(length(poster)<=500 and (poster='' or poster ~ '^https://image[.]tmdb[.]org/t/p/')),
 overview text not null default '' check(length(overview)<=5000),
 director text not null default '' check(length(director)<=200),
 tmdb_id bigint check(tmdb_id>0), unique(member_id,week)
);
create table if not exists public.cine_draws (
 week date primary key, proposal_id bigint not null references public.cine_proposals(id), drawn_at timestamptz not null default now()
);
-- Migration additive : les propositions et notes existantes sont conservées.
alter table public.cine_proposals add column if not exists apple_id bigint check(apple_id>0);
alter table public.cine_proposals add column if not exists store_url text not null default ''
 check(length(store_url)<=2000 and (store_url='' or store_url ~ '^https://(itunes[.]apple[.]com|tv[.]apple[.]com)/'));
alter table public.cine_draws add column if not exists odds jsonb;
create table if not exists public.cine_bonus_draws (
 week date primary key check(extract(isodow from week)=1),
 proposal_id bigint not null references public.cine_proposals(id),
 drawn_at timestamptz not null default now(), pool_size integer not null check(pool_size>0)
);
create table if not exists public.cine_themes (
 week date primary key check(extract(isodow from week)=1),
 theme text not null check(length(btrim(theme)) between 1 and 60)
);
alter table public.cine_bonus_draws enable row level security;
alter table public.cine_themes enable row level security;
revoke all on public.cine_bonus_draws, public.cine_themes from anon, authenticated;
alter table public.cine_proposals drop constraint if exists cine_proposals_poster_check;
alter table public.cine_proposals add constraint cine_proposals_poster_check
 check(length(poster)<=500 and (poster='' or poster ~ '^https://(image[.]tmdb[.]org|([a-zA-Z0-9-]+[.])*mzstatic[.]com)/'));
create table if not exists public.cine_ratings (
 proposal_id bigint not null references public.cine_proposals(id) on delete cascade,
 member_id bigint not null references public.cine_members(id),
 seen boolean not null default false, score integer check(score between 0 and 10),
 review text not null default '' check(length(review)<=3000),
 check(score is null or seen), primary key(proposal_id,member_id)
);
alter table public.cine_members enable row level security;
alter table public.cine_proposals enable row level security;
alter table public.cine_draws enable row level security;
alter table public.cine_ratings enable row level security;
revoke all on public.cine_members, public.cine_proposals, public.cine_draws, public.cine_ratings from anon, authenticated;
-- Avis : date de l'avis, likes et réponses (un seul niveau).
alter table public.cine_ratings add column if not exists review_at timestamptz;
create table if not exists public.cine_review_likes (
 proposal_id bigint not null, author_id bigint not null,
 member_id bigint not null references public.cine_members(id),
 primary key(proposal_id,author_id,member_id), check(member_id<>author_id),
 foreign key(proposal_id,author_id) references public.cine_ratings(proposal_id,member_id) on delete cascade
);
create table if not exists public.cine_replies (
 id bigint generated always as identity primary key,
 proposal_id bigint not null, author_id bigint not null,
 member_id bigint not null references public.cine_members(id),
 body text not null check(length(btrim(body)) between 1 and 1000),
 created_at timestamptz not null default now(),
 foreign key(proposal_id,author_id) references public.cine_ratings(proposal_id,member_id) on delete cascade
);
create table if not exists public.cine_reply_likes (
 reply_id bigint not null references public.cine_replies(id) on delete cascade,
 member_id bigint not null references public.cine_members(id),
 primary key(reply_id,member_id)
);
alter table public.cine_review_likes enable row level security;
alter table public.cine_replies enable row level security;
alter table public.cine_reply_likes enable row level security;
revoke all on public.cine_review_likes, public.cine_replies, public.cine_reply_likes from anon, authenticated;

create or replace function public.cine_deadline(w date) returns timestamptz
language sql immutable set search_path='' as $$
 select (w + interval '6 days 23 hours 59 minutes') at time zone 'Europe/Paris';
$$;
create or replace function public.cine_week() returns date
language sql volatile set search_path='' as $$
 select date_trunc('week', clock_timestamp() at time zone 'Europe/Paris')::date;
$$;

create or replace function public.cine_draw_due() returns void
language plpgsql security definer set search_path='' as $$
begin
 -- Compatibilité : un ancien cron ne peut plus déclencher de tirage.
 return;
end;
$$;

-- Retire uniquement le cron du cinéclub, si cette extension a été activée.
do $$ declare job bigint; begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
   for job in execute 'select jobid from cron.job where jobname=''cineclub-weekly-draw''' loop
     execute 'select cron.unschedule($1)' using job;
   end loop;
 end if;
end $$;

create or replace function public.cine_theme_ideas() returns text[]
language sql immutable set search_path='' as $$
 select array['Horreur','Science-fiction','Comédie','Film d’animation','Années 80','Thriller','Western',
   'Film noir','Comédie musicale','Film de casse','Cinéma asiatique',
   'Film de moins de 90 minutes','Premier film d’un réalisateur'];
$$;

-- Clé d'un film : identifiant TMDB, Apple, sinon titre normalisé + année.
create or replace function public.cine_title_key(title text, year text) returns text
language sql immutable set search_path='' as $$
 select 'title:'||btrim(regexp_replace(lower(title),'[^[:alnum:]]+',' ','g'))||'|'||coalesce(year,'');
$$;
create or replace function public.cine_key(tmdb bigint, apple bigint, title text, year text) returns text
language sql immutable set search_path='' as $$
 select case when tmdb is not null then 'tmdb:'||tmdb when apple is not null then 'apple:'||apple
             else public.cine_title_key(title,year) end;
$$;
create or replace function public.cine_film_key(p public.cine_proposals) returns text
language sql immutable set search_path='' as $$
 select public.cine_key(p.tmdb_id,p.apple_id,p.title,p.year);
$$;

-- Anciens films proposés jamais tirés (ni au tirage principal ni en bonus), un par film.
-- Même film = même identifiant TMDB/Apple OU même titre + année (recherche ou saisie manuelle).
create or replace function public.cine_bonus_pool(w date) returns setof bigint
language sql stable security definer set search_path='' as $$
 with films as (
   select p.id,public.cine_film_key(p) as k,public.cine_title_key(p.title,p.year) as t,
     p.id in (select proposal_id from public.cine_draws union select proposal_id from public.cine_bonus_draws) as drawn
   from public.cine_proposals p
 ), linked as (
   -- Un film est exclu s'il partage une clé avec un film tiré, ou avec une proposition plus ancienne du même film.
   select f.id from films f
   where not exists(select 1 from films d where d.drawn and (d.k=f.k or d.t=f.t))
     and not exists(select 1 from films o where o.id<f.id and (o.k=f.k or o.t=f.t))
 )
 select l.id from linked l join public.cine_proposals p on p.id=l.id where p.week<w order by l.id;
$$;

-- Une semaine à thème toutes les 3 ou 4 semaines, toujours une planifiée d'avance.
create or replace function public.cine_ensure_themes(w date) returns void
language plpgsql security definer set search_path='' as $$
declare latest date; last_theme text; ideas text[] := public.cine_theme_ideas();
begin
 select week,theme into latest,last_theme from public.cine_themes order by week desc limit 1;
 if not found then
   insert into public.cine_themes values(w+7,ideas[1+floor(random()*array_length(ideas,1))::int]);
   return;
 end if;
 while latest<=w loop
   latest := latest+7*(3+floor(random()*2)::int);
   select t into last_theme from unnest(ideas) t where t<>last_theme order by random() limit 1;
   insert into public.cine_themes values(latest,last_theme);
 end loop;
end;
$$;

create or replace function public.cine_state() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(73350335);
 perform public.cine_ensure_themes(public.cine_week());
 return jsonb_build_object(
   'members',(select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]'::jsonb) from public.cine_members m where active),
   'week',public.cine_week(),'draw_admin_id',1,'server_time',now(),
   'proposals',(select coalesce(jsonb_agg(to_jsonb(p) order by week desc,id),'[]'::jsonb) from public.cine_proposals p),
   'draws',(select coalesce(jsonb_agg(to_jsonb(d) order by week desc),'[]'::jsonb) from public.cine_draws d),
   'ratings',(select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from public.cine_ratings r),
   'bonus_draws',(select coalesce(jsonb_agg(to_jsonb(b) order by week desc),'[]'::jsonb) from public.cine_bonus_draws b),
   'themes',(select coalesce(jsonb_agg(to_jsonb(t) order by week),'[]'::jsonb) from public.cine_themes t),
   'theme_ideas',to_jsonb(public.cine_theme_ideas()),
   'bonus_pool',(select count(*) from public.cine_bonus_pool(public.cine_week())),
   'review_likes',(select coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) from public.cine_review_likes l),
   'replies',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]'::jsonb) from public.cine_replies r),
   'reply_likes',(select coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) from public.cine_reply_likes l));
end;
$$;

create or replace function public.cine_mutate(action text, data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m bigint; w date; s integer; watched boolean; chosen bigint; draw_odds jsonb; total bigint; target bigint;
 k_film text; k_title text; dup record; a bigint;
begin
 perform pg_advisory_xact_lock(73350335);
 if action='/api/member' then
   if jsonb_typeof(data->'name') is distinct from 'string' or length(btrim(data->>'name')) not between 1 and 40 then raise exception 'Prénom invalide.'; end if;
   insert into public.cine_members(id,name)
   select coalesce(max(id),0)+1,btrim(data->>'name') from public.cine_members;
   return jsonb_build_object('ok',true);
 end if;
 if jsonb_typeof(data->'member_id') is distinct from 'number' then raise exception 'Membre invalide.'; end if;
 m := (data->>'member_id')::bigint;
 if not exists(select 1 from public.cine_members where id=m and active) then raise exception 'Choisis un membre du club.'; end if;
 if action='/api/draw' then
   if m<>1 then raise exception 'Seul Cédric peut lancer le tirage.'; end if;
   w := (data->>'week')::date;
   if w is null or w::text<>(data->>'week') or extract(isodow from w)<>1 or w>public.cine_week() then
     raise exception 'Session invalide.';
   end if;
   select d.proposal_id,d.odds into chosen,draw_odds from public.cine_draws d where d.week=w;
   if found then return jsonb_build_object('ok',true,'proposal_id',chosen,'already_drawn',true,'odds',draw_odds); end if;
   -- Billets sans plafond : jamais tiré = 5 billets, +1 par session tirée où le membre a proposé ;
   -- déjà tiré (principal ou bonus) = 1 billet, +1 par session tirée depuis où il a proposé sans être choisi.
   with past as (
     select d.week,p.member_id as winner
     from public.cine_draws d join public.cine_proposals p on p.id=d.proposal_id
     where d.week<w
   ), last_win as (
     -- Un film tiré au bonus compte aussi : son auteur retombe à 1 billet.
     select member_id,max(week) as week from (
       select winner as member_id,week from past
       union all
       select p.member_id,b.week from public.cine_bonus_draws b join public.cine_proposals p on p.id=b.proposal_id where b.week<=w
     ) wins group by member_id
   ), candidates as (
     select p.id,p.member_id,
       (case when l.week is null then 5 else 1 end
        +(select count(*) from past x join public.cine_proposals q
          on q.week=x.week and q.member_id=p.member_id where l.week is null or x.week>l.week))::bigint as tickets
     from public.cine_proposals p left join last_win l on l.member_id=p.member_id
     where p.week=w
   )
   select jsonb_agg(jsonb_build_object('proposal_id',id,'member_id',member_id,'tickets',tickets) order by id)
   into draw_odds from candidates;
   if draw_odds is null then raise exception 'Il faut au moins une proposition pour lancer le tirage.'; end if;
   select sum((e->>'tickets')::bigint) into total from jsonb_array_elements(draw_odds) e;
   -- Hasard cryptographique : 48 bits aléatoires issus de gen_random_uuid().
   target := ('x'||left(replace(gen_random_uuid()::text,'-',''),12))::bit(48)::bigint % total;
   select (s.e->>'proposal_id')::bigint into chosen
   from (select e,sum((e->>'tickets')::bigint) over(order by n) as upper_bound
         from jsonb_array_elements(draw_odds) with ordinality t(e,n)) s
   where s.upper_bound>target order by s.upper_bound limit 1;
   insert into public.cine_draws(week,proposal_id,drawn_at,odds) values(w,chosen,clock_timestamp(),draw_odds);
   return jsonb_build_object('ok',true,'proposal_id',chosen,'already_drawn',false,'odds',draw_odds);
 elsif action='/api/bonus' then
   if m<>1 then raise exception 'Seul Cédric peut lancer le tirage bonus.'; end if;
   w := public.cine_week();
   if (data->>'week') is distinct from w::text then raise exception 'Cette session est fermée. Actualise la page.'; end if;
   select b.proposal_id,b.pool_size into chosen,total from public.cine_bonus_draws b where b.week=w;
   if found then return jsonb_build_object('ok',true,'proposal_id',chosen,'already_drawn',true,'pool_size',total); end if;
   select count(*) into total from public.cine_bonus_pool(w);
   if total=0 then raise exception 'Aucun ancien film à tirer : tous ont déjà été choisis.'; end if;
   target := ('x'||left(replace(gen_random_uuid()::text,'-',''),12))::bit(48)::bigint % total;
   select id into chosen from public.cine_bonus_pool(w) id offset target limit 1;
   insert into public.cine_bonus_draws(week,proposal_id,drawn_at,pool_size) values(w,chosen,clock_timestamp(),total);
   return jsonb_build_object('ok',true,'proposal_id',chosen,'already_drawn',false,'pool_size',total);
 elsif action='/api/theme' then
   if m<>1 then raise exception 'Seul Cédric peut changer le thème.'; end if;
   w := (data->>'week')::date;
   if jsonb_typeof(data->'theme') is distinct from 'string' or length(btrim(data->>'theme')) not between 1 and 60 then raise exception 'Thème invalide.'; end if;
   if w is null or w<public.cine_week() or not exists(select 1 from public.cine_themes where week=w) then raise exception 'Semaine à thème introuvable.'; end if;
   update public.cine_themes set theme=btrim(data->>'theme') where week=w;
 elsif action in ('/api/proposal','/api/remove') then
   w := public.cine_week();
   if (data->>'week') is distinct from w::text then raise exception 'Cette session est fermée. Actualise la page.'; end if;
   if exists(select 1 from public.cine_draws where week=w) then raise exception 'Le tirage a déjà eu lieu.'; end if;
   if action='/api/remove' then
     delete from public.cine_proposals where member_id=m and week=w;
   else
     -- Pas de doublon : film déjà tiré (déjà vu par le club) ou déjà proposé cette semaine par un autre.
     k_film := public.cine_key((data->>'tmdb_id')::bigint,(data->>'apple_id')::bigint,btrim(data->>'title'),coalesce(data->>'year',''));
     k_title := public.cine_title_key(btrim(data->>'title'),coalesce(data->>'year',''));
     select d.week into dup from public.cine_proposals p
       join (select proposal_id,week from public.cine_draws union all select proposal_id,week from public.cine_bonus_draws) d on d.proposal_id=p.id
       where public.cine_film_key(p)=k_film or public.cine_title_key(p.title,p.year)=k_title order by d.week limit 1;
     if found then raise exception '« % » a déjà été tiré au sort (semaine du %) : le club l’a déjà vu.',btrim(data->>'title'),dup.week; end if;
     select mb.name into dup from public.cine_proposals p join public.cine_members mb on mb.id=p.member_id
       where p.week=w and p.member_id<>m and (public.cine_film_key(p)=k_film or public.cine_title_key(p.title,p.year)=k_title) limit 1;
     if found then raise exception '« % » est déjà proposé cette semaine par %.',btrim(data->>'title'),dup.name; end if;
     insert into public.cine_proposals(member_id,week,title,year,poster,overview,director,tmdb_id,apple_id,store_url)
     values(m,w,btrim(data->>'title'),coalesce(data->>'year',''),coalesce(data->>'poster',''),coalesce(data->>'overview',''),coalesce(data->>'director',''),(data->>'tmdb_id')::bigint,(data->>'apple_id')::bigint,coalesce(data->>'store_url',''));
   end if;
 elsif action='/api/rating' then
   if jsonb_typeof(data->'seen') is distinct from 'boolean' then raise exception 'État de visionnage invalide.'; end if;
   watched := (data->>'seen')::boolean;
   if data->>'score' is not null and (jsonb_typeof(data->'score')<>'number' or (data->>'score') !~ '^[0-9]+$') then raise exception 'Note invalide.'; end if;
   s := (data->>'score')::integer;
   insert into public.cine_ratings as r(proposal_id,member_id,seen,score,review,review_at)
   values((data->>'proposal_id')::bigint,m,watched,s,coalesce(data->>'review',''),case when coalesce(data->>'review','')<>'' then clock_timestamp() end)
   on conflict(proposal_id,member_id) do update set seen=excluded.seen,score=excluded.score,review=excluded.review,
     review_at=case when excluded.review='' then null when excluded.review is distinct from r.review then excluded.review_at else r.review_at end;
 elsif action in ('/api/like','/api/reply') then
   if action='/api/like' and jsonb_typeof(data->'liked') is distinct from 'boolean' then raise exception 'Like invalide.'; end if;
   if action='/api/like' and data ? 'reply_id' then
     select r.member_id into a from public.cine_replies r where jsonb_typeof(data->'reply_id')='number' and r.id=(data->>'reply_id')::bigint;
     if not found then raise exception 'Réponse introuvable.'; end if;
     if a=m then raise exception 'Tu ne peux pas liker ta propre réponse.'; end if;
     if (data->>'liked')::boolean then
       insert into public.cine_reply_likes values((data->>'reply_id')::bigint,m) on conflict do nothing;
     else delete from public.cine_reply_likes where reply_id=(data->>'reply_id')::bigint and member_id=m; end if;
   else
     if jsonb_typeof(data->'proposal_id') is distinct from 'number' or jsonb_typeof(data->'author_id') is distinct from 'number'
        or not exists(select 1 from public.cine_ratings where proposal_id=(data->>'proposal_id')::bigint and member_id=(data->>'author_id')::bigint and review<>'') then
       raise exception 'Avis introuvable.';
     end if;
     a := (data->>'author_id')::bigint;
     if action='/api/reply' then
       if jsonb_typeof(data->'body') is distinct from 'string' or length(btrim(data->>'body')) not between 1 and 1000 then raise exception 'Réponse invalide.'; end if;
       insert into public.cine_replies(proposal_id,author_id,member_id,body,created_at)
       values((data->>'proposal_id')::bigint,a,m,btrim(data->>'body'),clock_timestamp()) returning id into chosen;
       return jsonb_build_object('ok',true,'reply_id',chosen);
     end if;
     if a=m then raise exception 'Tu ne peux pas liker ton propre avis.'; end if;
     if (data->>'liked')::boolean then
       insert into public.cine_review_likes values((data->>'proposal_id')::bigint,a,m) on conflict do nothing;
     else delete from public.cine_review_likes where proposal_id=(data->>'proposal_id')::bigint and author_id=a and member_id=m; end if;
   end if;
 elsif action='/api/reply-delete' then
   select r.member_id into a from public.cine_replies r where jsonb_typeof(data->'reply_id')='number' and r.id=(data->>'reply_id')::bigint;
   if not found then raise exception 'Réponse introuvable.'; end if;
   if a<>m then raise exception 'Tu ne peux supprimer que tes propres réponses.'; end if;
   delete from public.cine_replies where id=(data->>'reply_id')::bigint;
 else raise exception 'Action inconnue.';
 end if;
 return jsonb_build_object('ok',true);
exception when unique_violation then
 raise exception 'Tu as déjà proposé un film pour cette session. Retire-le pour en choisir un autre.';
end;
$$;
revoke all on function public.cine_deadline(date),public.cine_week(),public.cine_draw_due(),public.cine_state(),public.cine_mutate(text,jsonb) from public,anon,authenticated;
revoke all on function public.cine_title_key(text,text),public.cine_key(bigint,bigint,text,text) from public,anon,authenticated;
revoke all on function public.cine_theme_ideas(),public.cine_film_key(public.cine_proposals),public.cine_bonus_pool(date),public.cine_ensure_themes(date) from public,anon,authenticated;
grant execute on function public.cine_state(),public.cine_mutate(text,jsonb) to anon,authenticated;
commit;

