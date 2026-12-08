begin;
-- No data survives this test transaction.
do $$ begin
 if has_table_privilege('anon','public.cine_proposals','INSERT') then raise exception 'Direct write exposed'; end if;
 if has_function_privilege('anon','public.cine_draw_due()','EXECUTE') then raise exception 'Private draw exposed'; end if;
end $$;
set local role anon;
select public.cine_mutate('/api/proposal',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week','title','Test film','apple_id',123,'poster','https://is1-ssl.mzstatic.com/image/test.jpg','store_url','https://itunes.apple.com/fr/movie/id123'));
do $$ begin
 if (public.cine_state()->'proposals'->0->>'apple_id')::bigint<>123 then raise exception 'Apple ID lost'; end if;
end $$;
do $$ begin
 begin
   perform public.cine_mutate('/api/proposal',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week','title','Duplicate'));
   raise exception 'Duplicate accepted';
 exception when raise_exception then
   if SQLERRM='Duplicate accepted' then raise; end if;
 end;
end $$;
select public.cine_mutate('/api/rating',jsonb_build_object('member_id',1,'proposal_id',(public.cine_state()->'proposals'->0->>'id')::bigint,'seen',true,'score',0,'review','Persisted review'));
do $$ begin
 if (public.cine_state()->'ratings'->0->>'score')::int<>0 then raise exception 'Zero rating lost'; end if;
end $$;
reset role;
insert into public.cine_proposals(member_id,week,title) values (1,'2020-01-06','Past film');
-- The old cron entry point is deliberately inert.
select public.cine_draw_due();
select public.cine_state();
do $$ begin
 if exists(select 1 from public.cine_draws) then raise exception 'Unexpected automatic draw'; end if;
end $$;
insert into public.cine_members(id,name) values(2,'Test');
set local role anon;
do $$ begin
 begin
   perform public.cine_mutate('/api/draw','{"member_id":2,"week":"2020-01-06"}'::jsonb);
   raise exception 'Unauthorized draw accepted';
 exception when raise_exception then
   if SQLERRM='Unauthorized draw accepted' then raise; end if;
 end;
end $$;
select public.cine_mutate('/api/draw','{"member_id":1,"week":"2020-01-06"}'::jsonb);
select public.cine_mutate('/api/draw','{"member_id":1,"week":"2020-01-06"}'::jsonb);
select public.cine_mutate('/api/draw',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week'));
do $$ begin
 begin
   perform public.cine_mutate('/api/remove',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week'));
   raise exception 'Removal after draw accepted';
 exception when raise_exception then
   if SQLERRM='Removal after draw accepted' then raise; end if;
 end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.cine_draws where week='2020-01-06')<>1 then raise exception 'Draw not idempotent'; end if;
 -- Jamais tiré : 5 billets ; tiré la session précédente : 1 billet.
 if (select (odds->0->>'tickets')::int from public.cine_draws where week='2020-01-06')<>5 then raise exception 'Fresh member should have 5 tickets'; end if;
 if (select (odds->0->>'tickets')::int from public.cine_draws where week=public.cine_week())<>1 then raise exception 'Last winner should have 1 ticket'; end if;
 if (public.cine_state()->'draws'->0->'odds') is null then raise exception 'Odds missing from state'; end if;
 if public.cine_deadline('2026-03-23')<>timestamptz '2026-03-29 21:59:00+00' then raise exception 'Summer timezone invalid'; end if;
 if public.cine_deadline('2026-10-19')<>timestamptz '2026-10-25 22:59:00+00' then raise exception 'Winter timezone invalid'; end if;
end $$;
-- Thèmes : cine_state planifie toujours une semaine à thème d'avance.
do $$ begin
 if (select max(week) from public.cine_themes)<=public.cine_week() then raise exception 'No upcoming theme'; end if;
 if jsonb_array_length(public.cine_state()->'theme_ideas')<5 then raise exception 'Theme ideas missing'; end if;
end $$;
set local role anon;
select public.cine_mutate('/api/theme',jsonb_build_object('member_id',1,'week',public.cine_state()->'themes'->-1->>'week','theme','Horreur'));
do $$ begin
 begin
   perform public.cine_mutate('/api/theme',jsonb_build_object('member_id',2,'week',public.cine_state()->'themes'->-1->>'week','theme','Western'));
   raise exception 'Unauthorized theme accepted';
 exception when raise_exception then
   if SQLERRM='Unauthorized theme accepted' then raise; end if;
 end;
 -- Tirage bonus : seul ancien film déjà tiré -> rien à tirer.
 begin
   perform public.cine_mutate('/api/bonus',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week'));
   raise exception 'Empty bonus accepted';
 exception when raise_exception then
   if SQLERRM='Empty bonus accepted' then raise; end if;
 end;
end $$;
reset role;
do $$ begin
 if (select theme from public.cine_themes order by week desc limit 1)<>'Horreur' then raise exception 'Theme not updated'; end if;
end $$;
insert into public.cine_proposals(member_id,week,title,year) values (2,'2020-01-13','Old film','1999'),(1,'2020-01-20','old  FILM','1999');
set local role anon;
select public.cine_mutate('/api/bonus',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week'));
select public.cine_mutate('/api/bonus',jsonb_build_object('member_id',1,'week',public.cine_state()->>'week'));
reset role;
do $$ begin
 if (select pool_size from public.cine_bonus_draws)<>1 then raise exception 'Duplicate film counted twice in bonus pool'; end if;
 if (select count(*) from public.cine_bonus_draws)<>1 then raise exception 'Bonus not idempotent'; end if;
 if jsonb_array_length(public.cine_state()->'bonus_draws')<>1 then raise exception 'Bonus missing from state'; end if;
 if (public.cine_state()->>'bonus_pool')::int<>0 then raise exception 'Bonus film still in pool'; end if;
end $$;
rollback;
