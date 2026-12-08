const $ = s => document.querySelector(s);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state, member, selectedFilm, activeFilm, searchTimer, searchController, searchVersion=0, loading=false;
try {member=Number(localStorage.getItem('cineclub.member'));} catch {}
const name = id => state.members.find(m=>m.id===id)?.name || 'Ancien membre';
const memberTint = id => ['#e3e7d7','#f3d9c9','#d9e2ef','#eadcf0','#f0e2b8','#d7e8e2','#f0d7df','#d9e8ef'][Math.abs(Number(id)||0)%8];
const mine = id => state.ratings.find(r=>r.proposal_id===id && r.member_id===member);
const status = id => mine(id)?.score != null ? 'Noté · '+mine(id).score+'/10' : mine(id)?.seen ? 'Vu · à noter':'À voir';
const picture = film => trustedImage(film.poster) ? `<img src="${esc(film.poster)}" alt="Affiche de ${esc(film.title)}" loading="lazy">`:`<span class="placeholder">${esc(film.title)}</span>`;
const pretty = value => new Date(value+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;setTimeout(()=>$('#toast').hidden=true,3500);}
const storeLink = film => trustedStore(film.store_url) ? `<a class="store-link" href="${esc(film.store_url)}" target="_blank" rel="noopener">Voir la fiche</a>` : '';
function card(film){
  const scores=state.ratings.filter(r=>r.proposal_id===film.id && r.score!=null);
  const average=scores.length?(scores.reduce((n,r)=>n+r.score,0)/scores.length).toLocaleString('fr-FR',{maximumFractionDigits:1})+'/10':'Aucune note';
  const myRating=mine(film.id), isOpen=!state.draws.some(d=>d.week===film.week);
  const scoreButtons=Array.from({length:11},(_,n)=>`<button type="button" data-quick-score="${n}" data-film="${film.id}" class="${myRating?.score===n?'selected':''}" aria-pressed="${myRating?.score===n}">${n}</button>`).join('');
  return `<article class="card"><div class="card-top"><span class="proposer"><span class="avatar" style="--tint:${memberTint(film.member_id)};background:${memberTint(film.member_id)}">${esc(name(film.member_id)[0])}</span>${esc(name(film.member_id))}</span><span class="card-number">${esc(film.year)}</span></div><button class="cover" data-film="${film.id}" aria-label="Voir et noter ${esc(film.title)}">${picture(film)}</button><div class="card-body"><div class="album-info"><h2>${esc(film.title)}</h2><p class="artist">${film.director?'Un film de '+esc(film.director):'Réalisateur non renseigné'}</p></div><div class="rating"><div class="rating-heading"><span>${myRating?.seen?'Vu':'À voir'}</span><span class="personal-score">${myRating?.score!=null?'Ma note : '+myRating.score+'/10':'À noter'}</span></div><div class="scores" role="group" aria-label="Ma note pour ${esc(film.title)}">${scoreButtons}</div><label class="seen-toggle"><input type="checkbox" data-seen="${film.id}" ${myRating?.seen?'checked':''}> J’ai vu ce film</label></div><div class="reviews">${state.ratings.filter(r=>r.proposal_id===film.id&&r.review).map(r=>`<p class="review-chip"><strong>${esc(name(r.member_id))}${r.score!=null?' · '+r.score+'/10':''}</strong>${esc(r.review)}</p>`).join('')}</div></div><div class="rating-footer"><span class="average-label"><b>${average}</b> · ${scores.length} avis</span>${film.member_id===member&&isOpen?`<button class="delete-album" data-remove="${film.id}" aria-label="Retirer ma proposition">Retirer</button>`:''}</div></article>`;
}
function feature(draw,kind){
  const film=state.proposals.find(f=>f.id===draw.proposal_id);
  if(!film)return '';
  const scores=state.ratings.filter(r=>r.proposal_id===film.id&&r.score!=null), average=scores.length?(scores.reduce((n,r)=>n+r.score,0)/scores.length).toLocaleString('fr-FR',{maximumFractionDigits:1}):null;
  return `<article class="feature${kind==='bonus'?' feature-bonus':''}"><div class="feature-poster">${picture(film)}</div><div class="feature-copy"><span class="eyebrow"><i></i> ${kind==='bonus'?'FILM BONUS':'LE CHOIX DE LA SEMAINE'} · ${esc(pretty(draw.week))}${themeOf(draw.week)&&kind!=='bonus'?' · THÈME : '+esc(themeOf(draw.week).toLocaleUpperCase('fr')):''}</span><h2>${esc(film.title)}</h2><p class="feature-director">${film.director?'Un film de '+esc(film.director):'Réalisateur non renseigné'}</p><p class="feature-meta">${esc(film.year)} · Proposé par ${esc(name(film.member_id))}</p>${film.overview?`<p class="feature-overview">${esc(film.overview)}</p>`:''}<div class="feature-rating"><strong>${average===null?'—':average+'/10'}</strong><span>${scores.length} note${scores.length===1?'':'s'} du club</span><span class="seen-count">${state.ratings.filter(r=>r.proposal_id===film.id&&r.seen).length} membre(s) l’ont vu</span></div><button class="primary" data-film="${film.id}">Voir la fiche et noter</button></div></article>`;
}
function renderWall(){
  const filter=$('#filter').value, query=$('#wall-search').value.trim().toLocaleLowerCase('fr');
  const filtered=state.proposals.filter(f=>{
  const r=mine(f.id);return f.title.toLocaleLowerCase('fr').includes(query)&&(filter==='all'||filter==='unseen'&&!r?.seen||filter==='seen'&&r?.seen&&r.score==null||filter==='rated'&&r?.score!=null||filter==='selected'&&(state.draws.some(d=>d.proposal_id===f.id)||bonusDraws().some(d=>d.proposal_id===f.id)));
  });
  const unique=new Map();
  for(const film of filtered){
    const normalized=film.title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/[^a-z0-9]+/g,' ').trim();
    // Les anciennes propositions peuvent ne pas avoir de tmdb_id ou avoir une année différente.
    // Dans Affiches, le titre normalisé suffit à regrouper le même film.
    const posterKey=film.poster?film.poster.replace(/\?.*$/,'').toLocaleLowerCase('fr'):'';
    const key=film.tmdb_id?`tmdb:${film.tmdb_id}`:`title:${normalized||posterKey}`;
    const current=unique.get(key);
    if(!current||film.id>current.id)unique.set(key,film);
  }
  const films=[...unique.values()];
  $('#stats').textContent=films.length+' film'+(films.length>1?'s':'');
  $('#wall').innerHTML=films.length?films.map(f=>`<button class="tile ${mine(f.id)?.seen?'':'unseen'}" data-film="${f.id}"><div class="poster">${picture(f)}<span class="badge">${status(f.id)}</span></div><h3>${esc(f.title)}</h3><small>${esc(name(f.member_id))} · ${esc(f.year)}</small></button>`).join(''):'<p class="empty">Aucun film dans cette sélection.</p>';
}
function render(){
  const chosen=state.members.find(m=>m.id===member);
  $('#welcome').hidden=!!chosen;$('#club').hidden=!chosen;$('#profile').hidden=!chosen;
  $('#members').innerHTML=state.members.map(m=>`<button data-member="${m.id}"><span class="avatar" style="--tint:${memberTint(m.id)};--member-color:${memberTint(m.id)};background-color:${memberTint(m.id)}">${esc(m.name[0])}</span>${esc(m.name)}</button>`).join('');
  if(!chosen)return;
  $('#profile').textContent=chosen.name+' · changer';
  const route=['week','draw','history','posters'].includes(location.hash.slice(1))?location.hash.slice(1):'week';
  for(const view of ['week','draw','history','posters'])$(`#${view}-view`).hidden=route!==view;
  document.querySelectorAll('nav a').forEach(a=>{a.removeAttribute('aria-current');if(a.hash==='#'+route)a.setAttribute('aria-current','page');});
  const proposals=state.proposals.filter(p=>p.week===state.week);
  const closed=state.draws.some(d=>d.week===state.week);
  $('#propose').disabled=closed||proposals.some(p=>p.member_id===member);
  $('#propose').textContent=closed?'Les propositions sont closes':$('#propose').disabled?'Ta proposition est enregistrée':'+ Proposer un film';
  $('#deadline').textContent=closed?'Tirage effectué. Les nouvelles propositions ouvriront lundi.':'Semaine du '+pretty(state.week)+' · Tirage lancé par Cédric.';
  $('#draw-controls').hidden=member!==state.draw_admin_id;
  if(route==='draw')$('#draw-page-controls').replaceChildren($('#draw-controls'));
  else $('#week-view').append($('#draw-controls'));
  const pending=[...new Set(state.proposals.map(p=>p.week))].filter(w=>w<=state.week&&!state.draws.some(d=>d.week===w)).sort().reverse();
  const selectedWeek=$('#draw-week').value;
  $('#draw-week').innerHTML=pending.map(w=>`<option value="${w}">Semaine du ${esc(pretty(w))}</option>`).join('');
  if(pending.includes(selectedWeek))$('#draw-week').value=selectedWeek;
  updateDraw();
  $('#progress').textContent=proposals.length+' / '+state.members.length+' propositions';
  $('#member-avatars').innerHTML=state.members.map(m=>`<span class="avatar" style="--tint:${memberTint(m.id)}" title="${esc(m.name)}">${esc(m.name[0])}</span>`).join('');
  const currentDraw=state.draws.find(d=>d.week===state.week);
  $('#winner').innerHTML=currentDraw?feature(currentDraw):'';
  const currentBonus=bonusDraws().find(d=>d.week===state.week);
  $('#bonus-winner').innerHTML=currentBonus?feature(currentBonus,'bonus'):'';
  renderTheme();renderAdmin();
  const waiting=state.members.filter(m=>!proposals.some(p=>p.member_id===m.id));
  $('#proposals').innerHTML=proposals.map(card).join('')+waiting.map(m=>`<article class="empty-card"><span class="waiting-avatar" style="background:${memberTint(m.id)}">${esc(m.name[0])}</span><h2>${esc(m.name)}</h2><p>${m.id===member?'À toi de proposer la prochaine découverte.':'Sa proposition arrive bientôt.'}</p></article>`).join('');
  fitProposalColumns();
  const uniqueDraws=[],seenFilms=new Set();
  for(const draw of [...state.draws].sort((a,b)=>b.week.localeCompare(a.week))){
    const film=state.proposals.find(p=>p.id===draw.proposal_id);if(!film)continue;
    const titleKey=film.title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/[^a-z0-9]+/g,' ').trim();
    const key=film.tmdb_id?`tmdb:${film.tmdb_id}`:`title:${titleKey}:${film.year||''}`;
    if(seenFilms.has(key))continue;seenFilms.add(key);uniqueDraws.push(draw);
  }
  const archive=[...uniqueDraws.map(d=>({d,kind:'main'})),...bonusDraws().map(d=>({d,kind:'bonus'}))].sort((a,b)=>b.d.week.localeCompare(a.d.week)||(a.kind==='main'?-1:1));
  $('#history').innerHTML=archive.length?archive.map(({d,kind})=>`<section class="archive">${feature(d,kind)}${kind==='main'?historyOdds(d):`<p class="bonus-note">Tiré à chances égales parmi ${d.pool_size} ancien${d.pool_size>1?'s':''} film${d.pool_size>1?'s':''} jamais choisi${d.pool_size>1?'s':''}.</p>`}</section>`).join(''):'<div class="empty">Les séances apparaîtront ici après le premier tirage.</div>';
  renderWall();
}
function fitProposalColumns(){
  const grid=$('#proposals'),count=state?.members.length||1,width=grid.clientWidth||window.innerWidth-88,max=Math.max(1,Math.min(count,Math.floor(width/250)));
  let best=1,bestRows=Infinity,bestSpread=Infinity;
  for(let columns=1;columns<=max;columns++){
    const rows=Math.ceil(count/columns),small=Math.floor(count/rows),large=Math.ceil(count/rows),spread=large-small;
    if(rows<bestRows||(rows===bestRows&&spread<bestSpread)){best=columns;bestRows=rows;bestSpread=spread;}
  }
  grid.style.setProperty('--columns',best);
}
async function refresh(){
  if(loading)return;loading=true;
  try{state=await api('/api/state');$('#error').hidden=true;render();}
  catch(e){$('#error').textContent=e.message;$('#error').hidden=false;if(!state)$('#members').innerHTML='<button id="retry">Réessayer</button>';}
  finally{loading=false;}
}
function openFilm(id){
  activeFilm=state.proposals.find(f=>f.id===id);if(!activeFilm)return;
  const r=mine(id),form=$('#rating-form');
  $('#film-details').innerHTML=`<h2>${esc(activeFilm.title)}</h2><p>${esc(activeFilm.year)}${activeFilm.director?' · Réalisé par '+esc(activeFilm.director):''} · Proposé par ${esc(name(activeFilm.member_id))}</p>${activeFilm.overview?`<p>${esc(activeFilm.overview)}</p>`:''}${trustedStore(activeFilm.store_url)?`<p>${storeLink(activeFilm)}</p>`:''}`;
  form.elements.seen.checked=!!r?.seen;form.elements.score.value=r?.score??'';form.elements.review.value=r?.review||'';form.querySelector('.form-error').textContent='';
  $('#reviews').innerHTML='<h3>Les avis du club</h3>'+state.ratings.filter(v=>v.proposal_id===id&&(v.score!=null||v.review)).map(v=>`<div class="review"><strong>${esc(name(v.member_id))}</strong> · ${v.score!=null?v.score+'/10':'Sans note'}<p>${esc(v.review)}</p></div>`).join('');
  if(!$('#film-dialog').open)$('#film-dialog').showModal();
}
document.addEventListener('click',async event=>{
  const b=event.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-close')){b.closest('dialog').close();return;}
  if(b.dataset.member){member=Number(b.dataset.member);try{localStorage.setItem('cineclub.member',member);}catch{}render();}
  if(b.dataset.film&&!b.dataset.quickScore)openFilm(Number(b.dataset.film));
  if(b.dataset.quickScore!==undefined){
    const filmId=Number(b.dataset.film), current=mine(filmId), score=Number(b.dataset.quickScore);
    b.disabled=true;
    try{await api('/api/rating',{member_id:member,proposal_id:filmId,seen:true,score,review:current?.review||''});await refresh();}
    catch(e){toast(e.message);}finally{b.disabled=false;}
  }
  if(b.id==='retry')refresh();
  if(b.dataset.remove){
    b.disabled=true;
    try{await api('/api/remove',{member_id:member,week:state.week});await refresh();toast('Proposition retirée.');}
    catch(e){toast(e.message);}finally{b.disabled=false;}
  }
});
document.addEventListener('change',async event=>{
  const input=event.target.closest('[data-seen]');if(!input)return;
  const filmId=Number(input.dataset.seen),current=mine(filmId);
  try{await api('/api/rating',{member_id:member,proposal_id:filmId,seen:input.checked,score:input.checked?(current?.score??null):null,review:current?.review||''});await refresh();}
  catch(e){input.checked=!input.checked;toast(e.message);}
});
/* Billets sans plafond (même règle que server.py et supabase/schema.sql).
   Jamais tiré = 5 billets, +1 par session tirée où la personne a proposé ;
   déjà tiré = 1 billet, +1 par session tirée depuis où elle a proposé sans être choisie. */
const START_TICKETS=5, ICONS_SHOWN=10;
const parseOdds=o=>{if(typeof o!=='string')return Array.isArray(o)?o:null;try{const v=JSON.parse(o);return Array.isArray(v)?v:null;}catch{return null;}};
function drawOdds(week){
  const past=[...state.draws].filter(d=>d.week<week).sort((a,b)=>a.week.localeCompare(b.week)).map(d=>({week:d.week,winner:state.proposals.find(p=>p.id===d.proposal_id)?.member_id}));
  const proposed=(memberId,w)=>state.proposals.some(q=>q.week===w&&q.member_id===memberId);
  return state.proposals.filter(p=>p.week===week).sort((a,b)=>a.id-b.id).map(p=>{
    const last=past.map(x=>x.winner).lastIndexOf(p.member_id);
    const tickets=(last<0?START_TICKETS:1)+past.slice(last+1).filter(x=>proposed(p.member_id,x.week)).length;
    return {proposal_id:p.id,member_id:p.member_id,tickets};
  });
}
const percent=(n,total)=>total?(n/total*100).toLocaleString('fr-FR',{maximumFractionDigits:1})+' %':'—';
const ticketIcons=n=>'<span class="tickets" aria-hidden="true">'+Array.from({length:Math.min(n,ICONS_SHOWN)},()=>'<i class="on"></i>').join('')+(n>ICONS_SHOWN?`<em>+${n-ICONS_SHOWN}</em>`:'')+'</span>';
function oddsList(odds,winnerId){
  const total=odds.reduce((n,o)=>n+o.tickets,0);
  return '<ol class="odds-list">'+odds.map(o=>{
    const film=state.proposals.find(p=>p.id===o.proposal_id), share=total?o.tickets/total*100:0;
    return `<li class="odds-row${o.proposal_id===winnerId?' won':''}" style="--share:${share.toFixed(1)}%"><span class="odds-thumb">${film?picture(film):''}</span><span class="odds-copy"><strong>${esc(film?.title||'Film retiré')}</strong><small>${esc(name(o.member_id))} · ${o.tickets} billet${o.tickets>1?'s':''}</small>${ticketIcons(o.tickets)}</span><b class="odds-percent">${percent(o.tickets,total)}</b>${o.proposal_id===winnerId?'<em class="odds-badge">Tiré</em>':''}</li>`;
  }).join('')+'</ol>';
}
function historyOdds(draw){
  const odds=parseOdds(draw.odds);
  if(!odds?.length)return '';
  return `<details class="history-odds"><summary>Chances au moment du tirage</summary>${oddsList(odds,draw.proposal_id)}</details>`;
}
function renderDrawStats(week){
  const box=$('#draw-stats'); if(!box)return;
  const odds=week?drawOdds(week):[], total=odds.reduce((n,o)=>n+o.tickets,0);
  box.innerHTML='<button type="button" class="close odds-close" aria-label="Fermer">×</button><div class="draw-stats-head"><span class="eyebrow"><i></i> ÉQUILIBRE DU TIRAGE</span><h2>Les chances de chacun</h2><p>Chacun commence avec '+START_TICKETS+' billets et en gagne un à chaque session où il propose sans être tiré, sans limite. Celui qui est tiré retombe à 1 billet. Personne n’est jamais exclu.</p></div><div class="draw-stats-grid">'+state.members.map(m=>{
    const wins=state.draws.filter(d=>state.proposals.find(p=>p.id===d.proposal_id)?.member_id===m.id).length;
    const entry=odds.find(o=>o.member_id===m.id);
    return `<article class="draw-stat"><span class="avatar" style="background:${memberTint(m.id)}">${esc(m.name[0])}</span><div><strong>${esc(m.name)}</strong><small>${wins} sélection${wins===1?'':'s'} · ${entry?entry.tickets+' billet'+(entry.tickets>1?'s':''):'pas de proposition'}</small></div><b>${entry?percent(entry.tickets,total):'—'}</b></article>`;
  }).join('')+'</div>';
}
function updateDraw(){
  const week=$('#draw-week').value;
  renderDrawStats(week);
  const odds=week?drawOdds(week):[];
  $('#draw').disabled=!week||!odds.length;
  $('#draw-help').textContent=odds.length?odds.length+' proposition'+(odds.length>1?'s':'')+' · +1 billet par session perdue, retour à 1 quand on est tiré.':'Aucune session avec des propositions en attente de tirage.';
  $('#draw-odds').innerHTML=odds.length?'<small>Chances de chaque film</small>'+oddsList(odds):'';
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const bonusDraws=()=>state.bonus_draws||[];
function themeBadge(theme,film){
  const c=theme&&window.themeCheck?.(theme,film);
  if(!c||c.ok===null)return '';
  return c.ok?'<em class="fit ok">✓ Colle au thème</em>':'<em class="fit ko">⚠ Ne semble pas coller au thème</em>';
}
function themeNote(theme,film){
  const c=theme&&window.themeCheck?.(theme,film);
  if(!c||!c.text)return '';
  return `<span class="fit-note ${c.ok===true?'ok':c.ok===false?'ko':'unknown'}">${c.ok===true?'✓ Colle au thème « '+esc(theme)+' ». ':c.ok===false?'⚠ Ne semble pas coller au thème « '+esc(theme)+' ». ':''}${esc(c.text)}</span>`;
}
const themes=()=>state.themes||[];
const themeOf=week=>themes().find(t=>t.week===week)?.theme||'';
const nextTheme=()=>themes().find(t=>t.week>state.week);
function renderTheme(){
  // Semaine à thème : le thème remplace le titre normal. Rien n'est annoncé à l'avance.
  const current=themeOf(state.week), hint=$('#theme-hint');
  $('#week-view').classList.toggle('themed',!!current);
  const tagline=window.applyThemeDecor?.(current)||'PROPOSE UN FILM QUI COLLE AU THÈME';
  $('#week-eyebrow').innerHTML=current?'<i></i> SEMAINE À THÈME · '+esc(tagline):'<i></i> LA SÉLECTION DU CLUB';
  $('#week-title').innerHTML=current?esc(current)+'<span>.</span>':'Cette semaine<span>.</span>';
  hint.hidden=!current;hint.innerHTML=current?`Semaine à thème : <b>${esc(current)}</b>`:'';
}
function renderAdmin(){
  const admin=member===state.draw_admin_id;
  const bonusBox=$('#bonus-admin'), themeBox=$('#theme-admin');
  bonusBox.hidden=!admin||state.bonus_pool===undefined;
  themeBox.hidden=!admin||!themes().length;
  if(!bonusBox.hidden){
    const done=bonusDraws().find(d=>d.week===state.week), film=done&&state.proposals.find(p=>p.id===done.proposal_id);
    $('#bonus-help').textContent=done?`Film bonus de la semaine : ${film?.title||''}.`:state.bonus_pool?`${state.bonus_pool} ancien${state.bonus_pool>1?'s':''} film${state.bonus_pool>1?'s':''} jamais tiré${state.bonus_pool>1?'s':''}, chances égales. Une fois par semaine.`:'Aucun ancien film à tirer : tous ont déjà été choisis.';
    $('#bonus-draw').disabled=!!done||!state.bonus_pool;
  }
  if(!themeBox.hidden){
    const target=themes().find(t=>t.week===state.week)||nextTheme();
    if(!target){themeBox.hidden=true;return;}
    $('#theme-target').textContent=(target.week===state.week?'Cette semaine':'Semaine du '+pretty(target.week))+' · thème actuel : '+target.theme;
    $('#theme-week').value=target.week;
    const ideas=state.theme_ideas||[];
    if($('#theme-choice').dataset.ideas!==ideas.join('|')){
      $('#theme-choice').innerHTML=ideas.map(t=>`<option>${esc(t)}</option>`).join('')+'<option value="">Autre…</option>';
      $('#theme-choice').dataset.ideas=ideas.join('|');
    }
    if(document.activeElement!==$('#theme-choice'))$('#theme-choice').value=ideas.includes(target.theme)?target.theme:'';
    $('#theme-custom').hidden=$('#theme-choice').value!=='';
    if($('#theme-custom').hidden)$('#theme-custom').value='';
  }
}
$('#theme-choice').onchange=()=>{$('#theme-custom').hidden=$('#theme-choice').value!=='';if(!$('#theme-custom').hidden)$('#theme-custom').focus();};
$('#theme-form').onsubmit=async event=>{
  event.preventDefault();
  const theme=($('#theme-choice').value||$('#theme-custom').value).trim();
  if(!theme)return toast('Choisis ou écris un thème.');
  try{await api('/api/theme',{member_id:member,week:$('#theme-week').value,theme});await refresh();toast('Thème enregistré : '+theme);}
  catch(e){toast(e.message);}
};
$('#bonus-draw').onclick=async()=>{
  if(!confirm('Lancer le tirage bonus parmi les anciens films jamais tirés ? Le résultat est définitif pour cette semaine.'))return;
  $('#bonus-draw').disabled=true;
  const picked=new Set([...state.draws,...bonusDraws()].map(d=>d.proposal_id));
  const candidates=state.proposals.filter(p=>p.week<state.week&&!picked.has(p.id)).map(p=>p.id);
  try{
    const result=await api('/api/bonus',{member_id:member,week:state.week});
    await refresh();
    const film=state.proposals.find(p=>p.id===result.proposal_id);
    if(result.already_drawn||!film){toast('Film bonus déjà tiré : '+(film?.title||''));return;}
    const others=(result.pool||candidates).filter(id=>id!==film.id).sort(()=>Math.random()-.5).slice(0,11);
    const shown=[...others,film.id].sort(()=>Math.random()-.5).map(id=>({proposal_id:id,member_id:state.proposals.find(p=>p.id===id)?.member_id,tickets:1}));
    await playDraw(shown,film.id,{bonus:true,poolSize:result.pool_size,eyebrow:'TIRAGE BONUS',spinning:'On fouille dans les anciens films…',title:'Le film bonus'});
  }catch(e){toast(e.message);}finally{renderAdmin();}
};
async function playDraw(odds,winnerId,opts={}){
  const box=$('#draw-reel'); if(!box)return;
  const films=odds.map(o=>({...o,film:state.proposals.find(p=>p.id===o.proposal_id)})).filter(o=>o.film);
  const winner=films.find(o=>o.proposal_id===winnerId); if(!winner)return openFilm(winnerId);
  const total=odds.reduce((n,o)=>n+o.tickets,0);
  box.innerHTML=`<div class="reel-head"><span class="eyebrow"><i></i> ${opts.eyebrow||'TIRAGE AU SORT'}</span><h2 id="reel-title">${opts.spinning||'Les billets tournent…'}</h2></div><div class="reel">${films.map(o=>`<div class="reel-card" data-reel="${o.proposal_id}"><span class="reel-poster">${picture(o.film)}</span><strong>${esc(o.film.title)}</strong>${opts.bonus?'':`<small>${o.tickets} billet${o.tickets>1?'s':''}</small>`}</div>`).join('')}</div><div class="reel-result" aria-live="polite" hidden></div>`;
  if(box.parentElement!==document.body)document.body.append(box);
  if(typeof box.showModal==='function')box.showModal();else box.setAttribute('open','');
  const cards=[...box.querySelectorAll('.reel-card')], target=films.indexOf(winner);
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(!reduce&&cards.length>1){
    const steps=cards.length*Math.max(3,Math.ceil(18/cards.length))+target;
    for(let i=0;i<=steps;i++){
      cards.forEach((c,j)=>c.classList.toggle('lit',j===i%cards.length));
      await wait(55+Math.pow(i/steps,3)*420);
    }
  }
  cards.forEach((c,j)=>{c.classList.remove('lit');c.classList.toggle('won',j===target);c.classList.toggle('lost',j!==target);});
  $('#reel-title').textContent=opts.title||'Le film de la semaine';
  const result=box.querySelector('.reel-result');
  result.innerHTML=`<p><strong>${esc(winner.film.title)}</strong>, proposé par ${esc(name(winner.member_id))}, ${opts.bonus?`tiré à chances égales parmi ${opts.poolSize} ancien${opts.poolSize>1?'s':''} film${opts.poolSize>1?'s':''}`:`tiré avec ${winner.tickets} billet${winner.tickets>1?'s':''} sur ${total} (${percent(winner.tickets,total)})`}.</p><div class="reel-actions"><button type="button" class="secondary reel-close">Fermer</button><button type="button" class="primary reel-open" data-reel-film="${winner.proposal_id}">Voir la fiche et noter</button></div>`;
  result.hidden=false;
  box.querySelector('.reel-open').focus();
}
document.addEventListener('click',e=>{
  const box=$('#draw-reel'); if(!box)return;
  if(e.target.closest('.reel-close'))box.close();
  const open=e.target.closest('.reel-open');if(open){box.close();openFilm(Number(open.dataset.reelFilm));}
});
$('#draw-week').onchange=updateDraw;
$('#odds-help').onclick=()=>{const box=$('#draw-stats'),button=$('#odds-help');if(box.parentElement!==document.body)document.body.append(box);if(typeof box.showModal==='function')box.showModal();else box.setAttribute('open','');button.setAttribute('aria-expanded','true');};
document.addEventListener('click',e=>{if(e.target.matches('.odds-close')){$('#draw-stats').close();$('#odds-help').setAttribute('aria-expanded','false');}});
$('#draw').onclick=async()=>{
  const week=$('#draw-week').value;
  if(!week||!confirm('Lancer le tirage de la session du '+pretty(week)+' ? Les propositions seront closes et le résultat définitif.'))return;
  $('#draw').disabled=true;
  try{
    const before=drawOdds(week);
    const result=await api('/api/draw',{member_id:member,week});
    await refresh();
    const film=state.proposals.find(p=>p.id===result.proposal_id);
    const odds=parseOdds(result.odds)||parseOdds(state.draws.find(d=>d.week===week)?.odds)||before;
    if(result.already_drawn){toast('Film déjà sélectionné : '+(film?.title||''));if(film)openFilm(film.id);}
    else if(film)await playDraw(odds,film.id);
  }catch(e){toast(e.message);}finally{updateDraw();}
};
$('#profile').onclick=()=>{member=null;try{localStorage.removeItem('cineclub.member');}catch{}render();};
$('#add-member').onclick=()=>{$('#member-form').reset();$('#member-form .form-error').textContent='';$('#member-dialog').showModal();$('#member-form [name=name]').focus();};
$('#member-form').onsubmit=async event=>{event.preventDefault();const form=event.target,button=form.querySelector('button.primary');button.disabled=true;try{await api('/api/member',{name:form.elements.name.value.trim()});$('#member-dialog').close();await refresh();toast('Personne ajoutée au club.');}catch(e){form.querySelector('.form-error').textContent=e.message;}finally{button.disabled=false;}};
$('#propose').onclick=()=>{selectedFilm=null;$('#proposal-form').reset();$('#selection').textContent='';$('#results').innerHTML='';$('#proposal-form .form-error').textContent='';$('#search-status').textContent='';$('#proposal-dialog').showModal();$('#search').focus();};
$('#proposal-dialog').addEventListener('close',()=>{searchController?.abort();clearTimeout(searchTimer);searchVersion++;});
$('#search').addEventListener('input',()=>{
  clearTimeout(searchTimer);searchController?.abort();const version=++searchVersion,q=$('#search').value.trim();$('#results').innerHTML='';$('#search-status').textContent='';
  if(q.length<2)return;
  searchTimer=setTimeout(async()=>{
    searchController=new AbortController();$('#search-status').textContent='Recherche en cours…';
    try{
      const theme=themeOf(state.week),data=await api('/api/search?q='+encodeURIComponent(q)+(window.themeKey?.(theme)==='premier'?'&first=1':''),undefined,searchController.signal);if(version!==searchVersion)return;
      $('#search-status').textContent=data.results.length?'Choisis ton film.':'Aucun film trouvé dans TMDB. Essaie un autre titre ou utilise l’ajout manuel.';
      $('#results').innerHTML=data.results.map((f,i)=>`<button type="button" class="result" data-result="${i}">${f.poster?`<img src="${esc(f.poster)}" alt="">`:''}<span>${esc(f.title)}<small>${esc(f.year)}</small>${themeBadge(theme,f)}</span></button>`).join('');
      $('#results').querySelectorAll('button').forEach(b=>b.onclick=()=>{selectedFilm=data.results[Number(b.dataset.result)];$('#selection').innerHTML=esc(selectedFilm.title+' ('+selectedFilm.year+') sélectionné')+themeNote(theme,selectedFilm);$('#results').innerHTML='';$('#manual').open=false;$('#proposal-form').elements.title.value='';});
    }catch(e){if(e.name!=='AbortError'&&version===searchVersion)$('#search-status').textContent=e.message;}
  },500);
});
$('#manual').addEventListener('input',()=>{selectedFilm=null;const theme=themeOf(state.week);$('#selection').innerHTML=theme&&$('#proposal-form').elements.title.value.trim()?themeNote(theme,{}):'';});
$('#proposal-form').onsubmit=async event=>{
  event.preventDefault();const form=event.target,button=form.querySelector('[type=submit]');button.disabled=true;
  try{
    const film=selectedFilm||{title:form.elements.title.value.trim(),year:form.elements.year.value.trim()};
    if(!film.title)throw new Error('Choisis un film dans la recherche ou saisis son titre.');
    const theme=themeOf(state.week),check=window.themeCheck?.(theme,film);
    if(check?.ok===false&&!confirm(`« ${film.title} » ne semble pas coller au thème « ${theme} ».
${check.text}

Le proposer quand même ?`)){button.disabled=false;return;}
    const {genres,runtime,countries,keywords,first_film,...payload}=film;
    await api('/api/proposal',{...payload,member_id:member,week:state.week});$('#proposal-dialog').close();await refresh();toast('Ton film est dans le chapeau.');
  }catch(e){form.querySelector('.form-error').textContent=e.message;}finally{button.disabled=false;}
};
for(let i=0;i<=10;i++)$('#rating-form').elements.score.add(new Option(i+' / 10',i));
$('#rating-form').elements.score.onchange=event=>{if(event.target.value!=='')$('#rating-form').elements.seen.checked=true;};
$('#rating-form').elements.seen.onchange=event=>{if(!event.target.checked)$('#rating-form').elements.score.value='';};
$('#rating-form').onsubmit=async event=>{
  event.preventDefault();const form=event.target,button=form.querySelector('button');button.disabled=true;
  try{await api('/api/rating',{member_id:member,proposal_id:activeFilm.id,seen:form.elements.seen.checked,score:form.elements.score.value===''?null:Number(form.elements.score.value),review:form.elements.review.value});await refresh();$('#film-dialog').close();toast('Ton avis est enregistré.');}
  catch(e){form.querySelector('.form-error').textContent=e.message;}finally{button.disabled=false;}
};
$('#filter').onchange=renderWall;$('#wall-search').oninput=renderWall;
window.addEventListener('hashchange',()=>{if(state)render();});
window.addEventListener('resize',()=>{if(state)fitProposalColumns();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
setInterval(()=>{if(!document.hidden&&!document.querySelector('dialog[open]'))refresh();},15000);
refresh();

