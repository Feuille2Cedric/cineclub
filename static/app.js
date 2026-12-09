const $ = s => document.querySelector(s);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state, member, selectedFilm, activeFilm, searchTimer, searchController, searchVersion=0, loading=false;
try {member=Number(localStorage.getItem('cineclub.member'));} catch {}
const name = id => state.members.find(m=>m.id===id)?.name || 'Ancien membre';
const memberTint = id => ['#e3e7d7','#f3d9c9','#d9e2ef','#eadcf0','#f0e2b8','#d7e8e2','#f0d7df','#d9e8ef'][Math.abs(Number(id)||0)%8];
const mine = id => state.ratings.find(r=>r.proposal_id===id && r.member_id===member);
const status = id => mine(id)?.score != null ? 'Noté · '+mine(id).score+'/10' : mine(id)?.seen ? 'Vu · à noter':'À voir';
const picture = film => trustedImage(film.poster) ? `<img src="${esc(film.poster)}" alt="Affiche de ${esc(film.title)}" loading="lazy">`:`<span class="placeholder poster-fallback"><b>${esc(film.title)}</b>${film.year?`<small>${esc(film.year)}</small>`:''}</span>`;
const pretty = value => new Date(value+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;setTimeout(()=>$('#toast').hidden=true,3500);}
const revealed=new Set();
let demoTheme=null;try{demoTheme=sessionStorage.getItem('cineclub.demo');}catch{}
const reviewLikes=(pid,author)=>(state.review_likes||[]).filter(l=>l.proposal_id===pid&&l.author_id===author);
const repliesOf=(pid,author)=>(state.replies||[]).filter(r=>r.proposal_id===pid&&r.author_id===author);
const replyLikes=id=>(state.reply_likes||[]).filter(l=>l.reply_id===id);
const when=t=>t?new Date(t).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
// Spoilers : un avis est flouté tant que tu n'as pas coché « J'ai vu ce film » (sauf les tiens).
const blurred=(pid,author)=>author!==member&&!mine(pid)?.seen&&!revealed.has(pid);
const spoiler=(pid,author,text)=>blurred(pid,author)?`<button type="button" class="spoiler" data-reveal="${pid}" title="Tu n’as pas encore vu ce film"><span>${esc(text)}</span><em>Spoiler ? Afficher</em></button>`:esc(text);
function likeButton(list,attrs,own){
  const on=list.some(l=>l.member_id===member);
  return `<button type="button" class="like${on?' on':''}" ${attrs} data-liked="${on}" aria-pressed="${on}" ${own?'disabled title="Tu ne peux pas liker ton propre message"':''} aria-label="J’aime">${on?'♥':'♡'}<span>${list.length||''}</span></button>`;
}
function replyBlock(r){
  return `<div class="reply"><p class="reply-head"><strong>${esc(name(r.member_id))}</strong> <small>${when(r.created_at)}</small></p><p>${spoiler(r.proposal_id,r.member_id,r.body)}</p><div class="review-actions">${likeButton(replyLikes(r.id),`data-like-reply="${r.id}"`,r.member_id===member)}${r.member_id===member?`<button type="button" class="link" data-reply-delete="${r.id}">Supprimer</button>`:''}</div></div>`;
}
function reviewBlock(v){
  const key=v.proposal_id+':'+v.member_id;
  const thread=v.review?`<div class="review-actions">${likeButton(reviewLikes(v.proposal_id,v.member_id),`data-like-review="${key}"`,v.member_id===member)}<button type="button" class="link" data-reply-open="${key}">Répondre</button></div><div class="replies">${repliesOf(v.proposal_id,v.member_id).map(replyBlock).join('')}</div><form class="reply-form" data-reply-form="${key}" hidden><textarea maxlength="1000" rows="2" required placeholder="Ta réponse à ${esc(name(v.member_id))}…"></textarea><button class="primary">Envoyer</button></form>`:'';
  return `<div class="review"><strong>${esc(name(v.member_id))}</strong> · ${v.score!=null?v.score+'/10':'Sans note'}${v.review_at?` <small>${when(v.review_at)}</small>`:''}${v.review?`<p>${spoiler(v.proposal_id,v.member_id,v.review)}</p>`:''}${thread}</div>`;
}
function renderReviews(id){
  const list=state.ratings.filter(v=>v.proposal_id===id&&(v.score!=null||v.review));
  $('#reviews').innerHTML='<h3>Les avis du club</h3>'+(list.length?list.map(reviewBlock).join(''):'<p class="muted">Pas encore d’avis.</p>');
}
function renderFeed(){
  const items=[...state.ratings.filter(r=>r.review).map(v=>({t:v.review_at,pid:v.proposal_id,v})),...(state.replies||[]).map(r=>({t:r.created_at,pid:r.proposal_id,r}))]
    .sort((a,b)=>(b.t||'').localeCompare(a.t||'')||b.pid-a.pid).slice(0,60);
  $('#feed').innerHTML=items.length?items.map(({v,r,pid})=>{
    const film=state.proposals.find(p=>p.id===pid);if(!film)return '';
    const head=v?`<strong>${esc(name(v.member_id))}</strong> a donné son avis${v.score!=null?' · '+v.score+'/10':''}`:`<strong>${esc(name(r.member_id))}</strong> a répondu à ${esc(name(r.author_id))}`;
    const replies=v?repliesOf(pid,v.member_id).length:0;
    const actions=v?`${likeButton(reviewLikes(pid,v.member_id),`data-like-review="${pid}:${v.member_id}"`,v.member_id===member)}<button type="button" class="link" data-reply-open="${pid}:${v.member_id}">Répondre${replies?' · '+replies+' réponse'+(replies>1?'s':''):''}</button>`
      :`${likeButton(replyLikes(r.id),`data-like-reply="${r.id}"`,r.member_id===member)}<button type="button" class="link" data-reply-open="${pid}:${r.author_id}">Voir la discussion</button>`;
    return `<article class="feed-item"><button class="feed-poster" data-film="${pid}" aria-label="Ouvrir ${esc(film.title)}">${picture(film)}</button><div class="feed-body"><p class="feed-meta">${head} sur <b>${esc(film.title)}</b> <small>${when(v?v.review_at:r.created_at)}</small></p><p class="feed-text">${v?spoiler(pid,v.member_id,v.review):spoiler(pid,r.member_id,r.body)}</p><div class="review-actions">${actions}</div></div></article>`;
  }).join(''):'<p class="empty">Aucun avis pour l’instant. Ouvre un film et donne ton avis !</p>';
}
async function socialAction(path,body){
  try{await api(path,{member_id:member,...body});await refresh();if($('#film-dialog').open&&activeFilm)renderReviews(activeFilm.id);}
  catch(e){toast(e.message);}
}
function sameFilm(a,b){
  const key=f=>f.tmdb_id?'tmdb:'+f.tmdb_id:f.apple_id?'apple:'+f.apple_id:'';
  const title=f=>String(f.title||'').toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}]+/gu,' ').trim()+'|'+(f.year||'');
  return (key(a)&&key(a)===key(b))||title(a)===title(b);
}
// Doublons : film déjà tiré (vu par le club) ou déjà proposé cette semaine par quelqu'un d'autre.
function duplicateOf(film){
  const drawn=new Set([...state.draws,...bonusDraws()].map(d=>d.proposal_id));
  if(state.proposals.some(p=>drawn.has(p.id)&&sameFilm(p,film)))return 'Déjà vu par le club';
  const other=state.proposals.find(p=>p.week===state.week&&p.member_id!==member&&sameFilm(p,film));
  return other?'Déjà proposé par '+name(other.member_id):'';
}
function renderDemo(){
  const on=demoTheme!==null;
  $('#demo-banner').hidden=!on;
  if(on)$('#demo-banner span').innerHTML=`<b>Démo</b> · ${demoTheme?'thème « '+esc(demoTheme)+' »':'semaine sans thème'} · visible seulement sur ton écran`;
}
function setDemo(theme){
  demoTheme=theme;try{theme===null?sessionStorage.removeItem('cineclub.demo'):sessionStorage.setItem('cineclub.demo',theme);}catch{}
  $('#demo-dialog').close();if(location.hash!=='#week')location.hash='week';render();
}
const storeLink = film => trustedStore(film.store_url) ? `<a class="store-link" href="${esc(film.store_url)}" target="_blank" rel="noopener">Voir la fiche</a>` : '';
function card(film){
  const scores=state.ratings.filter(r=>r.proposal_id===film.id && r.score!=null);
  const average=scores.length?(scores.reduce((n,r)=>n+r.score,0)/scores.length).toLocaleString('fr-FR',{maximumFractionDigits:1})+'/10':'Aucune note';
  const myRating=mine(film.id), isOpen=!state.draws.some(d=>d.week===film.week);
  const scoreButtons=Array.from({length:11},(_,n)=>`<button type="button" data-quick-score="${n}" data-film="${film.id}" class="${myRating?.score===n?'selected':''}" aria-pressed="${myRating?.score===n}">${n}</button>`).join('');
  return `<article class="card"><div class="card-top"><span class="proposer"><span class="avatar" style="--tint:${memberTint(film.member_id)};background:${memberTint(film.member_id)}">${esc(name(film.member_id)[0])}</span>${esc(name(film.member_id))}</span><span class="card-number">${esc(film.year)}</span></div><button class="cover" data-film="${film.id}" aria-label="Voir et noter ${esc(film.title)}">${picture(film)}</button><div class="card-body"><div class="album-info"><h2>${esc(film.title)}</h2><p class="artist">${film.director?'Un film de '+esc(film.director):'Réalisateur non renseigné'}</p></div><div class="rating"><div class="rating-heading"><span>${myRating?.seen?'Vu':'À voir'}</span><span class="personal-score">${myRating?.score!=null?'Ma note : '+myRating.score+'/10':'À noter'}</span></div><div class="scores" role="group" aria-label="Ma note pour ${esc(film.title)}">${scoreButtons}</div><label class="seen-toggle"><input type="checkbox" data-seen="${film.id}" ${myRating?.seen?'checked':''}> J’ai vu ce film</label></div><div class="reviews">${state.ratings.filter(r=>r.proposal_id===film.id&&r.review).map(r=>{const likes=reviewLikes(film.id,r.member_id).length,reps=repliesOf(film.id,r.member_id).length;return `<p class="review-chip"><strong>${esc(name(r.member_id))}${r.score!=null?' · '+r.score+'/10':''}</strong>${spoiler(film.id,r.member_id,r.review)}${likes||reps?`<button type="button" class="chip-meta" data-film="${film.id}">${likes?'♥ '+likes:''}${likes&&reps?' · ':''}${reps?reps+' réponse'+(reps>1?'s':''):''}</button>`:''}</p>`;}).join('')}</div></div><div class="rating-footer"><span class="average-label"><b>${average}</b> · ${scores.length} avis</span>${film.member_id===member&&isOpen?`<button class="delete-album" data-remove="${film.id}" aria-label="Retirer ma proposition">Retirer</button>`:''}</div></article>`;
}
function feature(draw,kind){
  const film=state.proposals.find(f=>f.id===draw.proposal_id);
  if(!film)return '';
  const scores=state.ratings.filter(r=>r.proposal_id===film.id&&r.score!=null), average=scores.length?(scores.reduce((n,r)=>n+r.score,0)/scores.length).toLocaleString('fr-FR',{maximumFractionDigits:1}):null;
  return `<article class="feature${kind==='bonus'?' feature-bonus':''}"><div class="feature-poster">${picture(film)}</div><div class="feature-copy"><span class="eyebrow"><i></i> ${kind==='bonus'?'FILM BONUS':'LE CHOIX DE LA SEMAINE'} · ${esc(pretty(draw.week))}${themeOf(draw.week)&&kind!=='bonus'?' · THÈME : '+esc(themeOf(draw.week).toLocaleUpperCase('fr')):''}</span><h2>${esc(film.title)}</h2><p class="feature-director">${film.director?'Un film de '+esc(film.director):'Réalisateur non renseigné'}</p><p class="feature-meta">${esc(film.year)} · Proposé par ${esc(name(film.member_id))}</p>${film.overview?`<p class="feature-overview">${esc(film.overview)}</p>`:''}<div class="feature-rating"><strong>${average===null?'—':average+'/10'}</strong><span>${scores.length} note${scores.length===1?'':'s'} du club</span><span class="seen-count">${state.ratings.filter(r=>r.proposal_id===film.id&&r.seen).length} membre(s) l’ont vu</span></div><button class="primary" data-film="${film.id}">Voir la fiche et noter</button></div></article>`;
}
let wallMember=0;
function renderWall(){
  const filter=$('#filter').value, sort=$('#wall-sort').value, query=$('#wall-search').value.trim().toLocaleLowerCase('fr');
  // Un film déjà tiré (tirage principal ou bonus) quitte les Affiches : il reste dans l'Historique.
  const drawnFilms=[...state.draws,...bonusDraws()].map(d=>state.proposals.find(p=>p.id===d.proposal_id)).filter(Boolean);
  const visible=state.proposals.filter(f=>!drawnFilms.some(d=>sameFilm(d,f)));
  const keyOf=film=>{
    const normalized=film.title.normalize('NFD').replace(/[̀-ͯ]/g,'').toLocaleLowerCase('fr').replace(/[^a-z0-9]+/g,' ').trim();
    // Les anciennes propositions peuvent ne pas avoir de tmdb_id : le titre normalisé suffit à regrouper le même film.
    const posterKey=film.poster?film.poster.replace(/\?.*$/,'').toLocaleLowerCase('fr'):'';
    return film.tmdb_id?`tmdb:${film.tmdb_id}`:`title:${normalized||posterKey}`;
  };
  const allIds=new Map();for(const f of visible){const k=keyOf(f);allIds.set(k,[...(allIds.get(k)||[]),f.id]);}
  const matches=f=>{const r=mine(f.id);return f.title.toLocaleLowerCase('fr').includes(query)&&(filter==='all'||filter==='unseen'&&!r?.seen||filter==='seen'&&r?.seen&&r.score==null||filter==='rated'&&r?.score!=null);};
  const dedupe=list=>{const unique=new Map();for(const film of list){const k=keyOf(film),cur=unique.get(k);if(!cur||film.id>cur.id)unique.set(k,film);}return [...unique.values()];};
  // Boutons « Proposé par » : nombre de films de chacun avec les filtres actuels.
  const base=visible.filter(matches);
  const counts=new Map();for(const f of dedupe(base))counts.set(f.member_id,(counts.get(f.member_id)||0)+1);
  const people=state.members.filter(m=>counts.get(m.id));
  if(wallMember&&!counts.get(wallMember))wallMember=0;
  $('#wall-members').innerHTML=`<button type="button" data-wall-member="0" class="${wallMember?'':'on'}">Tout le monde <b>${dedupe(base).length}</b></button>`+people.map(m=>`<button type="button" data-wall-member="${m.id}" class="${wallMember===m.id?'on':''}"><span class="avatar" style="background:${memberTint(m.id)}">${esc(m.name[0])}</span>${esc(m.name)} <b>${counts.get(m.id)}</b></button>`).join('');
  const films=dedupe(base.filter(f=>!wallMember||f.member_id===wallMember));
  const scoreOf=f=>{const ids=allIds.get(keyOf(f))||[f.id],s=state.ratings.filter(r=>ids.includes(r.proposal_id)&&r.score!=null);return s.length?s.reduce((n,r)=>n+r.score,0)/s.length:null;};
  const byRecent=(a,b)=>b.week.localeCompare(a.week)||b.id-a.id;
  films.sort(sort==='title'?(a,b)=>a.title.localeCompare(b.title,'fr',{sensitivity:'base'}):sort==='score'?(a,b)=>(scoreOf(b)??-1)-(scoreOf(a)??-1)||byRecent(a,b):sort==='member'?(a,b)=>name(a.member_id).localeCompare(name(b.member_id),'fr')||byRecent(a,b):byRecent);
  $('#stats').textContent=films.length+' film'+(films.length>1?'s':'');
  const tile=f=>{
    const r=mine(f.id),avg=scoreOf(f),state_=r?.score!=null?['rated','Ma note · '+r.score+'/10']:r?.seen?['seen','Vu']:['todo','À voir'];
    return `<button class="tile ${r?.seen?'':'unseen'}" data-film="${f.id}"><div class="poster">${trustedImage(f.poster)?picture(f):`<span class="poster-fallback"><b>${esc(f.title)}</b><small>${esc(f.year)}</small></span>`}<span class="badge ${state_[0]}">${state_[1]}</span>${avg!=null?`<span class="club-score" title="Moyenne du club">${avg.toLocaleString('fr-FR',{maximumFractionDigits:1})}<small>/10</small></span>`:''}</div><div class="tile-info"><h3>${esc(f.title)}</h3><small><span class="avatar" style="background:${memberTint(f.member_id)}">${esc(name(f.member_id)[0])}</span>${esc(name(f.member_id))}${f.year?' · '+esc(f.year):''}</small></div></button>`;
  };
  if(!films.length){$('#wall').innerHTML='<p class="empty">Aucun film dans cette sélection.</p>';return;}
  if(sort==='member'&&!wallMember){
    const groups=new Map();for(const f of films)groups.set(f.member_id,[...(groups.get(f.member_id)||[]),f]);
    $('#wall').innerHTML=[...groups].map(([id,list])=>`<section class="wall-group"><h2><span class="avatar" style="background:${memberTint(id)}">${esc(name(id)[0])}</span>${esc(name(id))}<small>${list.length} film${list.length>1?'s':''}</small></h2><div class="wall-grid">${list.map(tile).join('')}</div></section>`).join('');
  } else $('#wall').innerHTML=`<div class="wall-grid">${films.map(tile).join('')}</div>`;
}
function render(){
  const chosen=state.members.find(m=>m.id===member);
  $('#welcome').hidden=!!chosen;$('#club').hidden=!chosen;$('#profile').hidden=!chosen;$('#demo-open').hidden=!chosen;if(!chosen)$('#demo-banner').hidden=true;
  $('#members').innerHTML=state.members.map(m=>`<button data-member="${m.id}"><span class="avatar" style="--tint:${memberTint(m.id)};--member-color:${memberTint(m.id)};background-color:${memberTint(m.id)}">${esc(m.name[0])}</span>${esc(m.name)}</button>`).join('');
  if(!chosen)return;
  $('#profile').textContent=chosen.name+' · changer';
  const route=['week','draw','history','posters','feed'].includes(location.hash.slice(1))?location.hash.slice(1):'week';
  $('#demo-open').hidden=false;renderDemo();
  for(const view of ['week','draw','history','posters','feed'])$(`#${view}-view`).hidden=route!==view;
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
  const chip=m=>`<span class="waiting-chip${m.id===member?' me':''}"><span class="avatar" style="background:${memberTint(m.id)}">${esc(m.name[0])}</span>${esc(m.name)}</span>`;
  $('#proposals').innerHTML=proposals.map(card).join('')+(waiting.length?`<div class="waiting-list"><p>${closed?'N’ont pas proposé de film cette semaine':waiting.some(m=>m.id===member)?'À toi de proposer la prochaine découverte ! En attente de':'Propositions en attente de'}</p><div>${waiting.map(chip).join('')}</div></div>`:'');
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
  renderWall();renderFeed();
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
  const f=activeFilm;
  $('#film-details').innerHTML=`<div class="film-head"><div class="film-poster">${picture(f)}</div><div><h2>${esc(f.title)}</h2><p class="film-meta">${esc(f.year)}${f.director?' · Réalisé par '+esc(f.director):''}</p><p class="film-meta"><span class="avatar" style="background:${memberTint(f.member_id)}">${esc(name(f.member_id)[0])}</span>Proposé par ${esc(name(f.member_id))}</p>${trustedStore(f.store_url)?`<p>${storeLink(f)}</p>`:''}</div></div>${f.overview?`<p class="film-overview clamped">${esc(f.overview)}</p><button type="button" class="link more" data-more>Lire la suite</button>`:''}`;
  form.elements.seen.checked=!!r?.seen;form.elements.score.value=r?.score??'';form.elements.review.value=r?.review||'';form.querySelector('.form-error').textContent='';
  renderReviews(id);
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
  if(b.hasAttribute('data-more')){const o=b.previousElementSibling;o.classList.toggle('clamped');b.textContent=o.classList.contains('clamped')?'Lire la suite':'Réduire';return;}
  if(b.dataset.wallMember!==undefined){wallMember=Number(b.dataset.wallMember);renderWall();return;}
  if(b.dataset.reveal){revealed.add(Number(b.dataset.reveal));render();if($('#film-dialog').open&&activeFilm)renderReviews(activeFilm.id);return;}
  if(b.dataset.likeReview){const [pid,author]=b.dataset.likeReview.split(':').map(Number);b.disabled=true;await socialAction('/api/like',{proposal_id:pid,author_id:author,liked:b.dataset.liked!=='true'});return;}
  if(b.dataset.likeReply){b.disabled=true;await socialAction('/api/like',{reply_id:Number(b.dataset.likeReply),liked:b.dataset.liked!=='true'});return;}
  if(b.dataset.replyDelete){if(confirm('Supprimer ta réponse ?'))await socialAction('/api/reply-delete',{reply_id:Number(b.dataset.replyDelete)});return;}
  if(b.dataset.replyOpen){
    const key=b.dataset.replyOpen,inDialog=!!b.closest('#reviews');
    if(!inDialog)openFilm(Number(key.split(':')[0]));
    const form=$(`#reviews [data-reply-form="${key}"]`);
    if(form){form.hidden=inDialog?!form.hidden:false;if(!form.hidden){form.scrollIntoView({block:'nearest'});form.querySelector('textarea').focus();}}
    return;
  }
  if(b.id==='demo-open'||b.id==='demo-change'){
    const ideas=state.theme_ideas||[];
    $('#demo-list').innerHTML=[...ideas.map(t=>`<button type="button" data-demo="${esc(t)}" class="${demoTheme===t?'on':''}">${esc(t)}</button>`),`<button type="button" data-demo="" class="${demoTheme===''?'on':''}">Semaine sans thème</button>`].join('');
    const dialog=$('#demo-dialog');document.body.append(dialog);dialog.showModal();
  }
  if(b.dataset.demo!==undefined){setDemo(b.dataset.demo);return;}
  if(b.id==='demo-quit'){setDemo(null);return;}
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
   déjà tiré (principal ou bonus) = 1 billet, +1 par session tirée depuis où elle a proposé sans être choisie. */
const START_TICKETS=5, ICONS_SHOWN=10;
const parseOdds=o=>{if(typeof o!=='string')return Array.isArray(o)?o:null;try{const v=JSON.parse(o);return Array.isArray(v)?v:null;}catch{return null;}};
function drawOdds(week){
  const past=[...state.draws].filter(d=>d.week<week).sort((a,b)=>a.week.localeCompare(b.week)).map(d=>({week:d.week,winner:state.proposals.find(p=>p.id===d.proposal_id)?.member_id}));
  const proposed=(memberId,w)=>state.proposals.some(q=>q.week===w&&q.member_id===memberId);
  const wins=[...past,...bonusDraws().filter(d=>d.week<=week).map(d=>({week:d.week,winner:state.proposals.find(p=>p.id===d.proposal_id)?.member_id}))];
  return state.proposals.filter(p=>p.week===week).sort((a,b)=>a.id-b.id).map(p=>{
    const last=wins.filter(x=>x.winner===p.member_id).map(x=>x.week).sort().pop();
    const tickets=(last?1:START_TICKETS)+past.filter(x=>(!last||x.week>last)&&proposed(p.member_id,x.week)).length;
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
const themeOf=week=>demoTheme!==null&&week===state.week?demoTheme:themes().find(t=>t.week===week)?.theme||'';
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
      $('#results').innerHTML=data.results.map((f,i)=>{const dup=duplicateOf(f);return `<button type="button" class="result${dup?' blocked':''}" data-result="${i}" ${dup?'disabled':''}>${f.poster?`<img src="${esc(f.poster)}" alt="">`:''}<span>${esc(f.title)}<small>${esc(f.year)}</small>${dup?`<em class="fit ko">⛔ ${esc(dup)}</em>`:themeBadge(theme,f)}</span></button>`;}).join('');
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
    const dup=duplicateOf(film);if(dup)throw new Error(`« ${film.title} » : ${dup.toLocaleLowerCase('fr')}.`);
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
document.addEventListener('submit',async event=>{
  const form=event.target.closest('[data-reply-form]');if(!form)return;
  event.preventDefault();const [pid,author]=form.dataset.replyForm.split(':').map(Number),text=form.querySelector('textarea').value.trim(),button=form.querySelector('button');
  if(!text)return;button.disabled=true;
  await socialAction('/api/reply',{proposal_id:pid,author_id:author,body:text});button.disabled=false;
});
$('#demo-custom').onsubmit=event=>{event.preventDefault();const t=event.target.querySelector('input').value.trim().slice(0,60);if(t)setDemo(t);};
$('#filter').onchange=renderWall;$('#wall-sort').onchange=renderWall;$('#wall-search').oninput=renderWall;
window.addEventListener('hashchange',()=>{if(state)render();});
window.addEventListener('resize',()=>{if(state)fitProposalColumns();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
setInterval(()=>{if(!document.hidden&&!document.querySelector('dialog[open]'))refresh();},15000);
refresh();

