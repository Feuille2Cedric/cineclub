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
   'Film noir','Comédie musicale','Road movie','Film de casse','Cinéma asiatique',
   'Film de moins de 90 minutes','Premier film d’un réalisateur'];
$$;

-- Clé d'un film : identifiant TMDB, Apple, sinon titre normalisé + année.
create or replace function public.cine_film_key(p public.cine_proposals) returns text
language sql immutable set search_path='' as $$
 select case when p.tmdb_id is not null then 'tmdb:'||p.tmdb_id
             when p.apple_id is not null then 'apple:'||p.apple_id
             else 'title:'||btrim(regexp_replace(lower(p.title),'[^[:alnum:]]+',' ','g'))||'|'||p.year end;
$$;

-- Anciens films proposés jamais tirés (ni au tirage principal ni en bonus), un par film.
create or replace function public.cine_bonus_pool(w date) returns setof bigint
language sql stable security definer set search_path='' as $$
 with picked as (
   select public.cine_film_key(p) as k from public.cine_proposals p
   where p.id in (select proposal_id from public.cine_draws union select proposal_id from public.cine_bonus_draws)
 ), candidates as (
   select public.cine_film_key(p) as k,min(p.id) as id from public.cine_proposals p where p.week<w group by 1
 )
 select c.id from candidates c where c.k not in (select k from picked) order by c.id;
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
   'bonus_pool',(select count(*) from public.cine_bonus_pool(public.cine_week())));
end;
$$;

create or replace function public.cine_mutate(action text, data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m bigint; w date; s integer; watched boolean; chosen bigint; draw_odds jsonb; total bigint; target bigint;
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
   -- déjà tiré = 1 billet, +1 par session tirée depuis où il a proposé sans être choisi.
   with past as (
     select d.week,p.member_id as winner
     from public.cine_draws d join public.cine_proposals p on p.id=d.proposal_id
     where d.week<w
   ), last_win as (
     select winner as member_id,max(week) as week from past group by winner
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
     insert into public.cine_proposals(member_id,week,title,year,poster,overview,director,tmdb_id,apple_id,store_url)
     values(m,w,btrim(data->>'title'),coalesce(data->>'year',''),coalesce(data->>'poster',''),coalesce(data->>'overview',''),coalesce(data->>'director',''),(data->>'tmdb_id')::bigint,(data->>'apple_id')::bigint,coalesce(data->>'store_url',''));
   end if;
 elsif action='/api/rating' then
   if jsonb_typeof(data->'seen') is distinct from 'boolean' then raise exception 'État de visionnage invalide.'; end if;
   watched := (data->>'seen')::boolean;
   if data->>'score' is not null and (jsonb_typeof(data->'score')<>'number' or (data->>'score') !~ '^[0-9]+$') then raise exception 'Note invalide.'; end if;
   s := (data->>'score')::integer;
   insert into public.cine_ratings(proposal_id,member_id,seen,score,review)
   values((data->>'proposal_id')::bigint,m,watched,s,coalesce(data->>'review',''))
   on conflict(proposal_id,member_id) do update set seen=excluded.seen,score=excluded.score,review=excluded.review;
 else raise exception 'Action inconnue.';
 end if;
 return jsonb_build_object('ok',true);
exception when unique_violation then
 raise exception 'Tu as déjà proposé un film pour cette session. Retire-le pour en choisir un autre.';
end;
$$;
revoke all on function public.cine_deadline(date),public.cine_week(),public.cine_draw_due(),public.cine_state(),public.cine_mutate(text,jsonb) from public,anon,authenticated;
revoke all on function public.cine_theme_ideas(),public.cine_film_key(public.cine_proposals),public.cine_bonus_pool(date),public.cine_ensure_themes(date) from public,anon,authenticated;
grant execute on function public.cine_state(),public.cine_mutate(text,jsonb) to anon,authenticated;
commit;

