// Recherche TMDB pour le Cinéclub. Le jeton TMDB_TOKEN reste dans Supabase.
// Chaque résultat porte aussi les infos utiles pour vérifier les semaines à thème :
// genres, durée, pays, mots-clés et, si first=1, s'il s'agit du premier film du réalisateur.
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'apikey, authorization, content-type','Content-Type':'application/json'};

type Credit = {job?: string; id?: number; name?: string; release_date?: string};

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, {headers});
  const params = new URL(request.url).searchParams;
  const query = params.get('q')?.trim() || '';
  const wantFirst = params.get('first') === '1';
  if (query.length < 2 || query.length > 160) return new Response(JSON.stringify({error: 'Saisis au moins deux caractères.'}), {status: 400, headers});
  const token = Deno.env.get('TMDB_TOKEN');
  if (!token) return new Response(JSON.stringify({error: 'Le secret TMDB_TOKEN est absent de Supabase.'}), {status: 503, headers});
  const tmdb = (path: string, extra: Record<string, string> = {}) =>
    fetch('https://api.themoviedb.org/3/' + path + '?' + new URLSearchParams({language: 'fr-FR', ...extra}),
      {headers: {Authorization: 'Bearer ' + token, Accept: 'application/json'}}).then(r => r.ok ? r.json() : ({})).catch(() => ({}));
  try {
    const payload = await tmdb('search/movie', {query, include_adult: 'false', page: '1'});
    if (!payload.results) return new Response(JSON.stringify({error: 'TMDB ne répond pas correctement.'}), {status: 502, headers});
    const results = await Promise.all((payload.results || []).filter((r: {id?: number; title?: string}) => r.id && r.title).slice(0, 15)
      .map(async (r: {id: number; title: string; release_date?: string; overview?: string; poster_path?: string}) => {
        const d = await tmdb('movie/' + r.id, {append_to_response: 'credits,keywords'});
        const director = (d.credits?.crew || []).find((c: Credit) => c.job === 'Director') as Credit | undefined;
        let first_film: boolean | null = null;
        if (wantFirst && director?.id) {
          const works = await tmdb('person/' + director.id + '/movie_credits');
          const directed = (works.crew || []).filter((c: Credit) => c.job === 'Director' && c.release_date)
            .sort((a: Credit, b: Credit) => String(a.release_date).localeCompare(String(b.release_date)));
          first_film = directed.length ? directed[0].id === r.id : null;
        }
        return {
          tmdb_id: r.id, title: r.title, year: (r.release_date || '').slice(0, 4), director: director?.name || '',
          overview: (r.overview || '').slice(0, 5000), poster: r.poster_path ? 'https://image.tmdb.org/t/p/w500' + r.poster_path : '',
          genres: (d.genres || []).map((g: {id: number; name: string}) => ({id: g.id, name: g.name})),
          runtime: d.runtime || 0,
          countries: [...new Set([...(d.origin_country || []), ...(d.production_countries || []).map((c: {iso_3166_1: string}) => c.iso_3166_1)])],
          keywords: (d.keywords?.keywords || []).map((k: {name: string}) => k.name.toLowerCase()),
          first_film,
        };
      }));
    return new Response(JSON.stringify({results}), {headers});
  } catch { return new Response(JSON.stringify({error: 'TMDB est momentanément indisponible.'}), {status: 502, headers}); }
});
