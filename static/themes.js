/* Ambiances des semaines à thème sur la page « Cette semaine ».
   applyThemeDecor(theme) pose une classe theme-<clé> sur #week-view, charge la police du titre
   et ajoute un calque décoratif (aria-hidden, sans clic). Renvoie une accroche pour le sur-titre. */
(function () {
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const rand = (a, b) => a + Math.random() * (b - a);
  const many = (n, f) => Array.from({length: n}, (_, i) => f(i)).join('');

  const cobweb = cls => `<svg class="${cls}" viewBox="0 0 200 200"><g fill="none" stroke="currentColor" stroke-width="1.2">
    <path d="M0 0L200 200M0 0L200 90M0 0L90 200M0 0L200 30M0 0L30 200"/>
    <path d="M38 0Q34 18 38 38Q20 34 0 38"/><path d="M78 0Q70 40 80 80Q40 70 0 78"/>
    <path d="M122 0Q110 60 124 124Q60 110 0 122"/><path d="M170 0Q152 84 172 172Q84 152 0 170"/></g></svg>`;
  const spider = `<div class="spider"><span class="thread"></span><svg viewBox="0 0 60 60"><g stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round">
    <path d="M22 26L6 14M22 30L4 30M22 34L6 46M24 38L12 56M38 26L54 14M38 30L56 30M38 34L54 46M36 38L48 56"/></g>
    <ellipse cx="30" cy="33" rx="10" ry="12" fill="currentColor"/><circle cx="30" cy="19" r="7" fill="currentColor"/>
    <circle cx="27" cy="18" r="1.6" fill="#ff3b3b"/><circle cx="33" cy="18" r="1.6" fill="#ff3b3b"/></svg></div>`;

  const THEMES = [
    {key: 'horreur', match: /horreur|horror|epouvante|zombie|vampire|halloween|slasher/, font: 'Creepster', tag: 'FRISSONS GARANTIS',
     html: () => cobweb('web web-left') + cobweb('web web-right') + spider + '<div class="fog"></div>' +
       many(5, i => `<span class="drip" style="left:${12 + i * 19}%;animation-delay:${rand(0, 4).toFixed(1)}s"></span>`)},
    {key: 'sf', match: /science|sci-?fi|espace|futur|robot|alien/, font: 'Orbitron', tag: 'DIRECTION LES ÉTOILES',
     html: () => many(46, () => `<i class="star" style="left:${rand(0, 100).toFixed(1)}%;top:${rand(0, 100).toFixed(1)}%;animation-delay:${rand(0, 4).toFixed(1)}s;--s:${rand(1, 3).toFixed(1)}px"></i>`) +
       `<svg class="planet" viewBox="0 0 160 160"><defs><linearGradient id="pl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8be9fd"/><stop offset="1" stop-color="#6c5ce7"/></linearGradient></defs>
        <circle cx="80" cy="80" r="42" fill="url(#pl)"/><ellipse cx="80" cy="80" rx="74" ry="16" fill="none" stroke="#c7f5ff" stroke-width="3" transform="rotate(-18 80 80)"/></svg>
        <svg class="ufo" viewBox="0 0 90 50"><ellipse cx="45" cy="22" rx="16" ry="13" fill="#b9f3ff" opacity=".85"/><ellipse cx="45" cy="30" rx="42" ry="10" fill="#3d4a5c"/><circle cx="22" cy="31" r="2.5" fill="#ffe66d"/><circle cx="45" cy="34" r="2.5" fill="#ffe66d"/><circle cx="68" cy="31" r="2.5" fill="#ffe66d"/></svg>`},
    {key: 'comedie', match: /comedie(?! musicale)|comique|rire|humour/, font: 'Bangers', tag: 'ON VEUT RIRE',
     html: () => many(34, () => `<i class="confetti" style="left:${rand(0, 100).toFixed(1)}%;--c:${['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#c77dff'][Math.floor(rand(0, 5))]};animation-duration:${rand(6, 11).toFixed(1)}s;animation-delay:-${rand(0, 11).toFixed(1)}s;--r:${rand(-1, 1).toFixed(2)}"></i>`) +
       '<div class="laugh">HA<span>HA</span><b>HA</b></div>'},
    {key: 'animation', match: /anim|dessin|cartoon|pixar|ghibli/, font: 'Baloo 2', tag: 'IMAGE PAR IMAGE',
     html: () => '<div class="ball-lane"><span class="ball"></span><span class="ball-shadow"></span></div>' +
       '<svg class="doodle d1" viewBox="0 0 100 100"><path d="M10 60 Q30 10 50 50 T90 40" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>' +
       '<svg class="doodle d2" viewBox="0 0 100 100"><path d="M50 8l11 28 30 2-23 19 8 29-26-16-26 16 8-29L9 38l30-2z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>' +
       '<div class="flipbook">' + many(4, i => `<span style="animation-delay:${i * 0.15}s"></span>`) + '</div>'},
    {key: 'annees80', match: /80|eighties|synth|retro|vhs/, font: 'Monoton', tag: 'REMBOBINE LA CASSETTE',
     html: () => '<div class="sunset"></div><div class="grid80"></div><div class="vhs">▶ PLAY&nbsp;&nbsp;SP&nbsp;&nbsp;0:00:00</div>'},
    {key: 'thriller', match: /thriller|polar|enquete|crime|suspense|policier/, font: 'Special Elite', tag: 'PERSONNE N’EST INNOCENT',
     html: () => '<div class="tape t1"><span>' + 'SCÈNE DE CRIME · NE PAS FRANCHIR · '.repeat(6) + '</span></div><div class="tape t2"><span>' + 'SCÈNE DE CRIME · NE PAS FRANCHIR · '.repeat(6) + '</span></div>' +
       '<svg class="loupe" viewBox="0 0 80 80"><circle cx="32" cy="32" r="20" fill="rgba(255,255,255,.25)" stroke="currentColor" stroke-width="5"/><path d="M47 47L72 72" stroke="currentColor" stroke-width="8" stroke-linecap="round"/></svg>' +
       '<svg class="print" viewBox="0 0 60 80"><g fill="none" stroke="currentColor" stroke-width="1.6">' + many(7, i => `<ellipse cx="30" cy="42" rx="${6 + i * 3.4}" ry="${8 + i * 4.2}"/>`) + '</g></svg>'},
    {key: 'western', match: /western|cowboy|far.?west|desert/, font: 'Rye', tag: 'LA VILLE EST TROP PETITE POUR NOUS DEUX',
     html: () => '<div class="sun"></div><div class="horizon"></div>' +
       '<svg class="cactus c1" viewBox="0 0 60 100"><path d="M24 100V20a6 6 0 0112 0v80M24 56H12a6 6 0 01-6-6V36a6 6 0 0112 0v8h6M36 46h12V30a6 6 0 0112 0v16a6 6 0 01-6 6H36" fill="currentColor"/></svg>' +
       '<svg class="cactus c2" viewBox="0 0 60 100"><path d="M24 100V20a6 6 0 0112 0v80M24 56H12a6 6 0 01-6-6V36a6 6 0 0112 0v8h6M36 46h12V30a6 6 0 0112 0v16a6 6 0 01-6 6H36" fill="currentColor"/></svg>' +
       '<svg class="tumbleweed" viewBox="0 0 60 60"><g fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="30" cy="30" r="24"/><path d="M8 24Q30 6 52 26M10 40Q32 56 50 36M20 8Q40 30 22 54M40 8Q20 30 40 54M6 30Q30 20 54 30"/></g></svg>'},
    {key: 'noir', match: /noir|detective|gangster|mafia/, font: 'Playfair Display', tag: 'IL PLEUVAIT SUR LA VILLE',
     html: () => '<div class="blinds"></div>' + many(40, () => `<i class="rain" style="left:${rand(0, 100).toFixed(1)}%;animation-duration:${rand(0.6, 1.2).toFixed(2)}s;animation-delay:-${rand(0, 2).toFixed(2)}s"></i>`) + '<div class="smoke"></div>'},
    {key: 'musicale', match: /musical|chant|danse|opera/, font: 'Limelight', tag: 'ET UN, DEUX, TROIS',
     html: () => '<div class="spot s1"></div><div class="spot s2"></div>' +
       many(14, () => `<span class="note" style="left:${rand(2, 96).toFixed(1)}%;animation-duration:${rand(7, 12).toFixed(1)}s;animation-delay:-${rand(0, 12).toFixed(1)}s;font-size:${rand(16, 34).toFixed(0)}px">${['♪', '♫', '♩', '♬'][Math.floor(rand(0, 4))]}</span>`)},
    {key: 'road', match: /road|route|voyage|voiture/, font: 'Bebas Neue', tag: 'ON PREND LA ROUTE',
     html: () => '<div class="road"><span class="lane"></span></div><div class="sign"><b>N7</b><small>Tout droit</small></div>' +
       '<svg class="car" viewBox="0 0 120 50"><path d="M8 36V26l14-4 14-14h36l18 14h18a8 8 0 018 8v6z" fill="#de795e"/><path d="M42 12h14v12H30zM60 12h12l14 12H60z" fill="#cfe8ff"/><circle cx="30" cy="38" r="9" fill="#282a26"/><circle cx="92" cy="38" r="9" fill="#282a26"/></svg>'},
    {key: 'casse', match: /casse|braquage|heist|cambriol/, font: 'Share Tech Mono', tag: 'LE PLAN EST PARFAIT',
     html: () => many(5, i => `<span class="laser" style="top:${18 + i * 16}%;animation-delay:-${(i * 1.3).toFixed(1)}s;--a:${i % 2 ? 8 : -8}deg"></span>`) +
       '<svg class="vault" viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" fill="#dfe3e8" stroke="#8a929c" stroke-width="6"/><g class="dial"><circle cx="60" cy="60" r="30" fill="#b9c0c8" stroke="#6b737c" stroke-width="3"/>' +
       many(12, i => `<path d="M60 31v7" stroke="#3d434a" stroke-width="2" transform="rotate(${i * 30} 60 60)"/>`) + '<path d="M60 60V36" stroke="#c0392b" stroke-width="4" stroke-linecap="round"/></g></svg>'},
    {key: 'asie', match: /asi|japon|coree|chin|hong.?kong|kung|samoura/, font: 'Zen Old Mincho', tag: '映画 · LE CINÉMA VIENT D’ASIE',
     html: () => '<svg class="enso" viewBox="0 0 200 200"><path d="M150 46A70 70 0 1 0 168 110" fill="none" stroke="currentColor" stroke-width="14" stroke-linecap="round" opacity=".9"/></svg>' +
       '<svg class="branch" viewBox="0 0 300 120"><path d="M0 20Q90 30 150 60T300 70" fill="none" stroke="#5b4636" stroke-width="5" stroke-linecap="round"/>' +
       many(9, i => `<circle cx="${30 + i * 30}" cy="${28 + Math.sin(i) * 14 + i * 4}" r="7" fill="#ffb7c5"/>`) + '</svg>' +
       many(22, () => `<i class="petal" style="left:${rand(0, 100).toFixed(1)}%;animation-duration:${rand(8, 14).toFixed(1)}s;animation-delay:-${rand(0, 14).toFixed(1)}s"></i>`)},
    {key: 'court', match: /90|court|minute/, font: 'Share Tech Mono', tag: 'CHRONO EN MAIN',
     html: () => '<div class="countdown"><span class="clock">90:00</span><span class="bar"><i></i></span></div>'},
    {key: 'premier', match: /premier|debut|realisat/, font: 'Abril Fatface', tag: 'SILENCE, ON TOURNE !',
     html: () => '<svg class="clap" viewBox="0 0 140 120"><g class="clap-top"><path d="M10 34L126 10l4 18L14 52z" fill="#282a26"/><path d="M28 30l12 18M52 25l12 18M76 20l12 18M100 15l12 18" stroke="#fff" stroke-width="7"/></g>' +
       '<rect x="12" y="50" width="120" height="64" rx="4" fill="#282a26"/><text x="24" y="78" fill="#fff" font-size="13" font-family="monospace">SCÈNE 1</text><text x="24" y="100" fill="#fff" font-size="13" font-family="monospace">PRISE 1</text></svg>' +
       many(10, () => `<i class="sparkle" style="left:${rand(40, 98).toFixed(1)}%;top:${rand(4, 70).toFixed(1)}%;animation-delay:${rand(0, 3).toFixed(1)}s"></i>`)}
  ];
  const FALLBACK = {key: 'libre', font: 'Abril Fatface', tag: 'PROPOSE UN FILM QUI COLLE AU THÈME',
    html: () => '<div class="strip"><span></span></div><div class="beam"></div>'};

  const loaded = new Set();
  function loadFont(font) {
    if (!font || loaded.has(font)) return;
    loaded.add(font);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=' + font.replace(/ /g, '+') + '&display=swap';
    document.head.append(link);
  }

  function startCountdown(layer) {
    const clock = layer.querySelector('.clock');
    if (!clock || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let left = 90 * 60;
    layer._timer = setInterval(() => {
      left = left > 0 ? left - 1 : 90 * 60;
      clock.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
    }, 1000);
  }

  /* Vérification d'un film TMDB pour le thème : {ok: true|false|null, text}. null = non vérifiable. */
  const ASIA = new Set(['JP', 'KR', 'KP', 'CN', 'HK', 'TW', 'MO', 'IN', 'TH', 'VN', 'ID', 'PH', 'MY', 'SG', 'KH', 'LA', 'MM', 'BD', 'PK', 'LK', 'NP', 'MN', 'BT']);
  const RULES = {
    horreur: {genres: [27]}, sf: {genres: [878]}, comedie: {genres: [35]}, animation: {genres: [16]},
    thriller: {genres: [53, 80, 9648]}, western: {genres: [37]},
    musicale: {genres: [10402], keywords: ['musical', 'comédie musicale']},
    noir: {keywords: ['film noir', 'neo-noir', 'néo-noir']},
    casse: {keywords: ['heist', 'bank robbery', 'robbery', 'braquage', 'casse', 'cambriolage']},
  };
  window.themeKey = theme => theme ? (THEMES.find(x => x.match.test(norm(theme))) || FALLBACK).key : '';
  window.themeCheck = function (theme, film) {
    const key = window.themeKey(theme);
    if (!key || !film) return {ok: null, text: ''};
    if (!film.tmdb_id) return {ok: null, text: 'Film ajouté à la main : impossible de vérifier le thème.'};
    const genres = film.genres || [], names = genres.map(g => g.name).join(', ') || 'aucun genre';
    const keywords = film.keywords || [];
    if (key === 'annees80') {
      const y = Number(film.year);
      if (!y) return {ok: null, text: 'Année inconnue sur TMDB.'};
      return y >= 1980 && y <= 1989 ? {ok: true, text: 'Sorti en ' + y + '.'} : {ok: false, text: 'Sorti en ' + y + ', pas dans les années 80.'};
    }
    if (key === 'court') {
      if (!film.runtime) return {ok: null, text: 'Durée inconnue sur TMDB.'};
      return film.runtime <= 90 ? {ok: true, text: 'Durée : ' + film.runtime + ' min.'} : {ok: false, text: 'Durée : ' + film.runtime + ' min.'};
    }
    if (key === 'asie') {
      const c = film.countries || [];
      if (!c.length) return {ok: null, text: 'Pays inconnu sur TMDB.'};
      const names = c.map(code => { try { return new Intl.DisplayNames(['fr'], {type: 'region'}).of(code); } catch { return code; } }).join(', ');
      return c.some(code => ASIA.has(code)) ? {ok: true, text: 'Pays : ' + names + '.'} : {ok: false, text: 'Pays : ' + names + '.'};
    }
    if (key === 'premier') {
      if (film.first_film === true) return {ok: true, text: 'Premier film de ' + (film.director || 'son réalisateur') + '.'};
      if (film.first_film === false) return {ok: false, text: 'Ce n’est pas le premier film de ' + (film.director || 'son réalisateur') + '.'};
      return {ok: null, text: 'Filmographie du réalisateur introuvable sur TMDB.'};
    }
    const rule = RULES[key];
    if (!rule) return {ok: null, text: 'Thème libre : à toi de juger.'};
    if (film.genres === undefined) return {ok: null, text: 'Infos TMDB indisponibles.'};
    const byGenre = (rule.genres || []).some(id => genres.some(g => g.id === id));
    const byKeyword = (rule.keywords || []).some(k => keywords.includes(k));
    if (byGenre || byKeyword) return {ok: true, text: byGenre ? 'Genres : ' + names + '.' : 'Mot-clé TMDB trouvé.'};
    return {ok: false, text: rule.genres ? 'Genres : ' + names + '.' : 'Aucun mot-clé correspondant sur TMDB (genres : ' + names + ').'};
  };

  window.applyThemeDecor = function (theme) {
    const view = document.getElementById('week-view');
    if (!view) return '';
    [...view.classList].filter(c => c.startsWith('theme-')).forEach(c => view.classList.remove(c));
    let layer = document.getElementById('theme-decor');
    if (!theme) {
      if (layer) { clearInterval(layer._timer); layer.remove(); }
      view.style.removeProperty('--theme-font');
      return '';
    }
    const t = THEMES.find(x => x.match.test(norm(theme))) || FALLBACK;
    view.classList.add('theme-' + t.key);
    view.style.setProperty('--theme-font', `'${t.font}'`);
    loadFont(t.font);
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'theme-decor';
      layer.className = 'theme-decor';
      layer.setAttribute('aria-hidden', 'true');
      view.prepend(layer);
    }
    if (layer.dataset.key !== t.key) {
      clearInterval(layer._timer);
      layer.innerHTML = t.html();
      layer.dataset.key = t.key;
      startCountdown(layer);
    }
    return t.tag;
  };
})();
