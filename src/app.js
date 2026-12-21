/* ---------- storage ---------- */
const KEY = 'kidlingo.v1';
let OFFLINE = {done:0, total:0, on:false};   // offline-copy progress (set by the service worker)
const DEF_SET = {kana:true, rate:0.85, sfx:true, speed:1, family:true, hint:'en', train:'local'};
const fresh = () => ({hana:0, days:[], words:{}, kana:{}, themes:{}, stickers:{}, stars:{}, settings:{...DEF_SET}});
function load(){ try{ const r = JSON.parse(localStorage.getItem(KEY)); if(r){ const st = Object.assign({...DEF_SET}, r.settings||{}); if(st.slow){ st.speed = 0; delete st.slow; } return Object.assign(fresh(), r, {settings:st}); } }catch(e){} return fresh(); }
let S = load();
let syncSoon = () => {};   // set by the sync section below
function save(){ try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){} syncSoon(); }

const fmt = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function markDay(){ const t = fmt(new Date()); if(!S.days.includes(t)){ S.days.push(t); save(); updateBar(); } }
function streak(){ const set = new Set(S.days); const d = new Date(); if(!set.has(fmt(d))){ d.setDate(d.getDate()-1); if(!set.has(fmt(d))) return 0; } let n=0; while(set.has(fmt(d))){ n++; d.setDate(d.getDate()-1); } return n; }
const dayN = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);   // today, as a day count
function rec(k, ok){ const w = S.words[k] || (S.words[k] = {ok:0, miss:0, streak:0}); if(ok){ w.ok++; w.streak++; } else { w.miss++; w.streak = 0; } w.d = dayN(); save(); }
const mastered = k => { const w = S.words[k]; return !!w && w.ok >= 3 && w.streak >= 2; };
const doneIn = list => list.filter(k => S.kana[k]).length;
const kanaDone = () => doneIn(KANA);
const kataDone = () => doneIn(KATA);

/* ---------- speech + sound ---------- */
let jaVoice = null, voicesN = 0, lastErr = '', unlocked = false;
const keep = [];
function pickVoice(){
  try{
    const vs = speechSynthesis.getVoices(); voicesN = vs.length;
    const ja = vs.filter(v => /^ja/i.test(v.lang) || /japan/i.test(v.name));
    const pref = /Kyoko|O-ren|Otoya|Nanami|Haruka|Ayumi|Sayaka|Ichiro/i;
    jaVoice = ja.find(v => v.localService && pref.test(v.name)) || ja.find(v => v.localService && !/Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley/.test(v.name)) || ja.find(v => v.localService) || ja[0] || null;
    if(voicesN && !ja.length) soundIssue('no-japanese-voice');
  }catch(e){}
}
const hasTTS = 'speechSynthesis' in window;
if(hasTTS){ pickVoice(); try{ speechSynthesis.addEventListener('voiceschanged', pickVoice); }catch(e){ speechSynthesis.onvoiceschanged = pickVoice; } }
/* first touch anywhere unlocks speech + sound (needed on iPhone/iPad and some desktop apps) */
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
function unlock(){
  if(unlocked) return; unlocked = true;
  /* iPhone/iPad: the audio element may play by itself later only if it played once inside a tap */
  try{ if(player.paused){ player.src = SILENT; player.play().catch(() => {}); } }catch(e){}
  try{ ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume && ac.resume(); }catch(e){}
  if(hasTTS){ try{ const u = new SpeechSynthesisUtterance(' '); u.volume = 0; keep.push(u); speechSynthesis.speak(u); }catch(e){} if(!jaVoice) pickVoice(); }
}
document.addEventListener('pointerdown', unlock, {capture:true});
document.addEventListener('keydown', unlock, {capture:true});

function makeUtt(t, rate, withVoice){
  const u = new SpeechSynthesisUtterance(t); u.lang = 'ja-JP';
  if(withVoice && jaVoice) u.voice = jaVoice;
  u.rate = rate || S.settings.rate; u.pitch = 1.05; u.volume = 1;
  return u;
}
/* recorded clips (Open JTalk, Mei voice) are the main audio; device speech is only a fallback */
let CLIPS = {};
try{ CLIPS = JSON.parse(document.getElementById('kl-audio').textContent); }catch(e){}
const player = new Audio(); player.preload = 'auto';
let qTok = 0;
/* Speed bar 🐢 ━━●━━ 🐇 (S.settings.speed 0 / 1 / 2): slow plays the real slow take of each word and phrase ("slow:"
   clips, recorded slowly with longer pauses), normal the normal take, fast the normal take a little quicker.
   Never slow a clip down in the browser: stretching it sounds robotic (speeding up a little is clean). */
const rateFor = () => S.settings.speed === 2 ? 1.15 : 1;
const clipKey = t => S.settings.speed === 0 && CLIPS['slow:' + t] ? 'slow:' + t : t;
let lastSaid = null;
const srcOf = t => (famOn() && FAM[t]) || CLIPS[clipKey(t)];
/* a quiz question as one natural sentence (word first); the two-part version if that clip is missing (family phrases) */
const ask = (q, parts) => { const a = srcOf(q) ? [q] : parts, pre = L && L.intro; if(L) L.intro = null; say(pre ? [pre, ...a] : a.length === 1 ? a[0] : a); };
function say(text, rate){
  const parts = [].concat(text), r = rate || S.settings.rate;
  lastSaid = parts[parts.length - 1];
  if(parts.every(p => srcOf(p))) return playClips(parts.map(srcOf), r);
  return ttsSay(parts, r);
}
/* Audio that starts by itself waits a moment after the screen appears (LEAD), and there is a short pause between
   parts (GAP), so a child hears "さわって きいてね" … "いぬ", not one run-on sound. A tap later plays at once. */
const LEAD = 450, GAP = 380; let shownAt = 0;
/* Warm-up: ask for clips before they are needed, so a clip that is not on the device yet is already downloading (the
   service worker saves it and serves these requests before its background download of every clip). Clip files
   only; data: and blob: URLs are already in memory. */
const warmed = new Set();
function warmUrls(urls){
  if(!/^https?:$/.test(location.protocol)) return;
  for(const u of urls){ if(!u || warmed.has(u) || /^(data|blob):/.test(u)) continue; warmed.add(u); fetch(u).catch(() => warmed.delete(u)); }
}
/* every clip a lesson or kana screen can say: its words (both speeds), and the questions that start with them */
function warmTexts(texts){
  const ts = [...new Set(texts.filter(t => typeof t === 'string' && t))], keys = Object.keys(CLIPS), urls = [];
  for(const k of keys){ const b = k.startsWith('slow:') ? k.slice(5) : k; if(ts.some(t => b === t || b.startsWith(t + 'は') || b.startsWith(t + '、'))) urls.push(CLIPS[k]); }
  warmUrls(urls);
}
function playClips(parts, r){
  warmUrls(parts);
  const tok = ++qTok; let i = 0;
  try{ player.pause(); }catch(e){}
  try{ if(hasTTS && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel(); }catch(e){}
  const step = () => {
    if(tok !== qTok || i >= parts.length) return;
    const t = parts[i++];
    player.src = t;               // a clip file, a data: URL (single-file copy) or a family recording (blob:)
    player.defaultPlaybackRate = player.playbackRate = rateFor(r);
    player.muted = false; player.volume = 1;
    player.onended = () => setTimeout(step, GAP);
    const p = player.play();
    if(p && p.then) p.then(clearSoundIssue).catch(err => { lastErr = 'audio-element: ' + (err && err.name || err); webAudioClips(parts.slice(i-1), r, tok); });
  };
  const wait = LEAD - (performance.now() - shownAt);
  if(wait > 0) setTimeout(step, wait); else step();
}
function webAudioClips(parts, r, tok){
  try{
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if(ac.state === 'suspended') ac.resume();
    let i = 0;
    const step = () => {
      if(tok !== qTok || i >= parts.length) return;
      fetch(parts[i++]).then(r => r.arrayBuffer()).then(buf => ac.decodeAudioData(buf, ab => {
        const src = ac.createBufferSource(); src.buffer = ab; src.playbackRate.value = rateFor(r);
        src.connect(ac.destination); src.onended = () => setTimeout(step, GAP); src.start(); clearSoundIssue();
      }, e => soundIssue('decode: ' + (e && e.message || e)))).catch(e => soundIssue('fetch: ' + (e && e.message || e)));
    };
    step();
  }catch(e){ soundIssue('webaudio: ' + (e && e.message || e)); }
}
function ttsSay(parts, rate){
  if(!hasTTS){ soundIssue('no-speech-support'); return; }
  const ss = speechSynthesis;
  const run = () => {
    try{ ss.resume(); }catch(e){}
    parts.forEach((t, i) => {
      const u = makeUtt(t, rate, true); let started = false;
      u.onstart = () => { started = true; lastErr = ''; clearSoundIssue(); };
      u.onerror = e => {
        if(e.error === 'interrupted' || e.error === 'canceled') return;
        lastErr = e.error || 'unknown';
        if(u.voice){ const u2 = makeUtt(t, rate, false); u2.onerror = e2 => soundIssue(e2.error || 'unknown'); u2.onstart = () => clearSoundIssue(); keep.push(u2); ss.speak(u2); }
        else soundIssue(lastErr);
      };
      keep.push(u); if(keep.length > 30) keep.splice(0, keep.length - 30);
      ss.speak(u);
      if(i === 0) setTimeout(() => { if(!started && !ss.speaking) soundIssue(lastErr || 'did-not-start'); }, 2500);
    });
  };
  try{
    if(ss.speaking || ss.pending){ ss.cancel(); setTimeout(run, 70); } else run();
  }catch(e){ soundIssue(String(e && e.message || e)); }
}
function soundIssue(code){
  lastErr = code;
  const b = document.getElementById('soundWarn'); if(b) b.hidden = false;
}
function clearSoundIssue(){ const b = document.getElementById('soundWarn'); if(b) b.hidden = true; }
function soundHelp(){
  const o = modal(`<h2>Sound isn’t playing</h2>
    <p>Kidlingo plays recorded Japanese audio.</p>
    <ol class="help">
      <li>Check the device isn’t muted and the volume is up. On iPhone/iPad, also turn off the silent switch.</li>
      <li>Tap <b>Try again</b> below.</li>
      <li>If it still fails, open this page in Safari or Chrome instead of inside another app.</li>
      <li>No Japanese voice? Add one in the device’s text-to-speech or Spoken Content settings, then reload.</li>
    </ol>
    <p class="diag">Details for Claude: clips ${Object.keys(CLIPS).length} · ${hasTTS ? 'speech on' : 'no speech support'} · voices ${voicesN} · voice ${jaVoice ? jaVoice.name : 'none'} · last error ${lastErr || 'none'}</p>
    <div class="row"><button class="btn" id="shClose">Close</button><button class="btn primary" id="shTry">Try again</button></div>`);
  o.querySelector('#shClose').onclick = () => o.remove();
  o.querySelector('#shTry').onclick = () => { pickVoice(); say('こんにちは'); };
}
let ac;
function tone(freqs, type='sine', dur=.14, gap=.09, vol=.14){
  if(!S.settings.sfx) return;
  try{
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if(ac.state === 'suspended') ac.resume();
    const t0 = ac.currentTime;
    freqs.forEach((f,i) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = f; const s = t0 + i*gap;
      g.gain.setValueAtTime(.0001, s); g.gain.exponentialRampToValueAtTime(vol, s+.01); g.gain.exponentialRampToValueAtTime(.0001, s+dur);
      o.connect(g).connect(ac.destination); o.start(s); o.stop(s+dur+.02); });
  }catch(e){}
}
const sfx = { ok:()=>tone([880,1318.5],'sine',.2,.09), no:()=>tone([240,190],'triangle',.18,.1,.12), win:()=>tone([659,784,988,1318.5],'sine',.26,.1), tap:()=>tone([700],'sine',.05,0,.05) };

/* ---------- graphics ---------- */
const HM = (() => { let d='', s=''; const R=44;
  for(let i=0;i<=200;i++){ const th=i/200*Math.PI*2; const r=R*(.8+.2*Math.abs(Math.sin(4*th))); d+=(i?'L':'M')+(50+r*Math.cos(th)).toFixed(1)+' '+(50+r*Math.sin(th)).toFixed(1); }
  for(let i=0;i<=120;i++){ const t=i/120; const th=-Math.PI/2+t*Math.PI*4.5; const r=3+26*t; s+=(i?'L':'M')+(50+r*Math.cos(th)).toFixed(1)+' '+(50+r*Math.sin(th)).toFixed(1); }
  return {d,s}; })();
const hanamaru = (px) => `<svg class="hm" width="${px}" height="${px}" viewBox="0 0 100 100" aria-hidden="true"><path d="${HM.d}" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linejoin="round"/><path d="${HM.s}" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/></svg>`;
const hanko = () => `<svg class="hanko" viewBox="0 0 140 140" role="img" aria-label="よく できました"><circle cx="70" cy="70" r="62" fill="none" stroke="currentColor" stroke-width="7"/><circle cx="70" cy="70" r="52" fill="none" stroke="currentColor" stroke-width="2.5"/><text x="70" y="64" text-anchor="middle" font-size="31" font-weight="900" fill="currentColor">よく</text><text x="70" y="97" text-anchor="middle" font-size="21" font-weight="900" fill="currentColor">できました</text></svg>`;
const SPK = `<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M3.5 9h4l5-4v14l-5-4h-4z" fill="currentColor"/><path d="M15.5 8.5a4.5 4.5 0 0 1 0 7M18 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const spk = (id, cls='') => `<button class="spk ${cls}" id="${id}" aria-label="きく">${SPK}</button>`;
/* A phrase scene: people and things left to right; the one who says the phrase has the speech bubble.
   sc = {s:[slots], sp:speaker index, t:time-of-day emoji, sub:{i, e} a small bubble for someone who already spoke}. */
function scene(sc, size){
  return `<span class="scn ${size}" aria-hidden="true">${sc.t ? `<span class="scn-t">${sc.t}</span>` : ''}${sc.s.map((e,i) =>
    `<span class="scn-s${/^(➡️|⬅️)$/.test(e) ? ' arr' : ''}${i === sc.sp ? ' sp' : ''}">${i === sc.sp ? '<span class="bub"><i></i><i></i><i></i></span>' : ''}${sc.sub && sc.sub.i === i ? `<span class="bub sub">${sc.sub.e}</span>` : ''}<span class="emo">${e}</span></span>`).join('')}</span>`; }
/* Phrases have a drawn picture (src/art.js); family phrases keep their emoji. */
const artKey = w => w.n || (w.p && w.p.a ? 'a:' + w.p.a : null);
const hasArt = w => { const k = artKey(w); return !!(k && typeof KART !== 'undefined' && KART.has(k)); };
function pic(w, size){ const p = w.p;
  if(hasArt(w)) return `<span class="art ${size}" aria-hidden="true">${KART.scene(artKey(w))}</span>`;
  if(w.sc) return scene(w.sc, size);
  if(typeof p === 'string') return `<span class="emo ${size}" aria-hidden="true">${p}</span>`;
  if(p.c) return `<span class="swatch ${size}" style="--sw:${p.c}" aria-hidden="true"></span>`;
  return `<span class="dots ${size}" style="--cols:${Math.min(p.n,5)}" aria-hidden="true">${'<i></i>'.repeat(p.n)}</span>`; }

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
/* start a picture's movements (a bow, a wave: art.js ANIM) once, a moment after it appears or when it is tapped */
function playArt(el){
  if(reduce || !el) return;
  el.querySelectorAll('.kanim').forEach(a => { try{ a.beginElement(); }catch(e){} });   // at once: no bowed-then-upright jump
}
const bump = el => !reduce && el.animate([{transform:'scale(1)'},{transform:'scale(1.05)'},{transform:'scale(1)'}],{duration:240});
const shake = el => !reduce && el.animate([{transform:'translateX(0)'},{transform:'translateX(-10px)'},{transform:'translateX(10px)'},{transform:'translateX(-6px)'},{transform:'translateX(0)'}],{duration:340});
function confetti(){
  if(reduce) return;
  const c = document.getElementById('fx'), x = c.getContext('2d'), dpr = devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  c.width = W*dpr; c.height = H*dpr; x.setTransform(dpr,0,0,dpr,0,0);
  const cols = ['#E0452B','#F2B233','#2E9E64','#3B82D6','#8A57C9','#F59AB5'];
  const P = Array.from({length:70}, () => ({x:W/2, y:H*.42, vx:(Math.random()-.5)*13, vy:-Math.random()*11-4, r:Math.random()*7+5, a:Math.random()*6, va:(Math.random()-.5)*.3, c:cols[Math.floor(Math.random()*cols.length)]}));
  let t = 0;
  (function f(){ t++; x.clearRect(0,0,W,H);
    P.forEach(p => { p.vy += .33; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va; x.save(); x.translate(p.x,p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r/2,-p.r/4,p.r,p.r/2); x.restore(); });
    if(t < 120) requestAnimationFrame(f); else x.clearRect(0,0,W,H); })();
}
function toast(html){ const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = html; document.body.appendChild(t); setTimeout(() => t.classList.add('out'), 2400); setTimeout(() => t.remove(), 2900); }

/* ---------- rewards ---------- */
const STICKERS = [
  ...ALL.map(t => ({id:'t_'+t.id, e:t.icon, label:t.name, test:() => (S.themes[t.id]||0) > 0})),
  ...JOURNEY.map(g => ({id:'r_'+g.icon, e:g.icon, label:g.name, test:() => g.stops.every(stopDone)})),
  {id:'k5', e:'🌱', label:'ひらがな 5', test:() => kanaDone() >= 5},
  {id:'k20', e:'🌷', label:'ひらがな 20', test:() => kanaDone() >= 20},
  {id:'k46', e:'🌸', label:'ひらがな ぜんぶ', test:() => kanaDone() >= 46},
  {id:'kk10', e:'🍀', label:'カタカナ 10', test:() => kataDone() >= 10},
  {id:'kk46', e:'🌻', label:'カタカナ ぜんぶ', test:() => kataDone() >= 46},
  {id:'h30', e:'🎈', label:'はなまる 30', test:() => S.hana >= 30},
  {id:'h100', e:'🚀', label:'はなまる 100', test:() => S.hana >= 100},
  {id:'h250', e:'👑', label:'はなまる 250', test:() => S.hana >= 250},
  {id:'s3', e:'🍡', label:'3 にち つづけて', test:() => streak() >= 3},
  {id:'s7', e:'🎏', label:'7 にち つづけて', test:() => streak() >= 7}
];
function checkStickers(){
  const got = STICKERS.filter(s => !S.stickers[s.id] && s.test());
  if(!got.length) return;
  got.forEach(s => S.stickers[s.id] = fmt(new Date())); save();
  toast(`<span class="emo">${got[0].e}</span><span>シールを もらいました！</span>`); sfx.win();
}
let L = null;
function addHana(n){ S.hana += n; if(S.sync){ S.hanaDev = S.hanaDev || {}; S.hanaDev[DEV] = (S.hanaDev[DEV] || 0) + n; } if(L) L.earned += n; markDay(); save(); updateBar(); checkStickers(); }
function updateBar(){ document.getElementById('hanaN').textContent = S.hana; document.getElementById('streakN').textContent = streak(); }

/* ---------- helpers ---------- */
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const $ = s => document.querySelector(s);
const view = $('#view');
const shuffle = a => { a = a.slice(); for(let i=a.length-1;i>0;i--){ const j = Math.floor(Math.random()*(i+1)); [a[i],a[j]] = [a[j],a[i]]; } return a; };

/* trains (home e-sugoroku journey) */
/* Doctor Yellow has no emoji: a small drawing of the yellow shinkansen (nose on the left, like 🚄) */
const DY_ART = `<svg class="dy" viewBox="0 0 64 40" aria-hidden="true"><path d="M4 30C6 18 16 12 30 12h28q3 0 3 3v15q0 2-2 2H6q-3 0-2-2z" fill="#FFD21F" stroke="#B8890A" stroke-width="1.5"/><rect x="8" y="24" width="53" height="3" fill="#2F6FD6"/><path d="M13 21c3-4 7-6 12-6v5z" fill="#1E2A45"/>${[30,38,46,54].map(x => `<rect x="${x}" y="16" width="5" height="4" rx="1" fill="#1E2A45"/>`).join('')}${[14,24,46,54].map(x => `<circle cx="${x}" cy="33" r="3" fill="#4A5568"/>`).join('')}</svg>`;
const TRAINS = [
  {id:'local', name:'ふつう でんしゃ', emo:'🚃', sound:'bell', desc:'local train'},
  {id:'shinkansen', name:'しんかんせん', emo:'🚄', sound:'chime', left:1, desc:'bullet train'},
  {id:'sl', name:'きかんしゃ SL', emo:'🚂', sound:'whistle', left:1, desc:'steam train'},
  {id:'doctor', name:'ドクターイエロー', emo:'🚄', art:DY_ART, sound:'fast', left:1, desc:'Doctor Yellow, the yellow inspection shinkansen'},
  {id:'monorail', name:'ゆいレール', emo:'🚝', sound:'bell', left:1, desc:'Okinawa monorail'}
];
const curTrain = () => TRAINS.find(t => t.id === S.settings.train) || TRAINS[0];
const trainIcon = t => t.art || t.emo;   /* left: the picture faces left, so the lesson bar mirrors it to drive right */
function trainHorn(type){
  if(!S.settings.sfx) return;
  try{
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if(ac.state === 'suspended') ac.resume();
    const t0 = ac.currentTime;
    if(type === 'whistle'){
      [440, 554.37].forEach(f => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(.001, t0); g.gain.linearRampToValueAtTime(.18, t0 + .08);
        g.gain.exponentialRampToValueAtTime(.001, t0 + .7);
        o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + .72);
      });
    } else if(type === 'chime'){
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f; const s = t0 + i * .14;
        g.gain.setValueAtTime(.001, s); g.gain.exponentialRampToValueAtTime(.16, s + .01);
        g.gain.exponentialRampToValueAtTime(.001, s + .32);
        o.connect(g).connect(ac.destination); o.start(s); o.stop(s + .34);
      });
    } else if(type === 'fast'){
      [784, 988, 1175, 1568].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f; const s = t0 + i * .09;
        g.gain.setValueAtTime(.001, s); g.gain.exponentialRampToValueAtTime(.14, s + .01);
        g.gain.exponentialRampToValueAtTime(.001, s + .22);
        o.connect(g).connect(ac.destination); o.start(s); o.stop(s + .24);
      });
    } else {
      [659.25, 523.25].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f; const s = t0 + i * .22;
        g.gain.setValueAtTime(.001, s); g.gain.exponentialRampToValueAtTime(.16, s + .01);
        g.gain.exponentialRampToValueAtTime(.001, s + .45);
        o.connect(g).connect(ac.destination); o.start(s); o.stop(s + .48);
      });
    }
  }catch(e){}
}
function openTrainPicker(){
  const o = modal(`<h2>どのでんしゃに のる？</h2>
    <div class="train-grid">${TRAINS.map(t => `
      <button class="train-opt ${t.id === curTrain().id ? 'on' : ''}" data-tid="${t.id}" aria-label="${t.name}">
        <span class="emo">${trainIcon(t)}</span><span class="tname kana">${t.name}</span>
      </button>`).join('')}</div>
    <div class="row" style="margin-top:16px"><button class="btn" id="tpClose">とじる</button></div>`);
  o.querySelector('#tpClose').onclick = () => o.remove();
  o.querySelectorAll('.train-opt').forEach(b => b.onclick = () => {
    const tid = b.dataset.tid, tr = TRAINS.find(x => x.id === tid);
    if(tr){
      S.settings.train = tr.id; save(); trainHorn(tr.sound);
      const tEl = $('#train'); if(tEl){ tEl.innerHTML = trainIcon(tr); tEl.setAttribute('aria-label', tr.name); }
      const ttEl = $('#toTrain .emo'); if(ttEl) ttEl.innerHTML = trainIcon(tr);
    }
    o.remove();
  });
}

/* ---------- region backgrounds (2026-12-14) ----------
   Lessons and kana writing take the colour of the journey region they belong to (or the train's region), with soft
   hills, and on wide screens a landmark at the left edge and a motif at the right, in the empty margins only.
   Nothing moves and nothing sits behind the lesson. Drawn here (no images), viewBox 300×600 for each side. */
const LN2 = '#3B2F2C';
const flw = (x, y, r, c = '#F7A9BC', m = '#F2B233') => Array.from({length:5}, (_, i) => { const a = (i * 72 - 90) * Math.PI / 180;
  return `<circle cx="${(x + r * Math.cos(a)).toFixed(1)}" cy="${(y + r * Math.sin(a)).toFixed(1)}" r="${(r * .78).toFixed(1)}" fill="${c}"/>`; }).join('') + `<circle cx="${x}" cy="${y}" r="${(r * .42).toFixed(1)}" fill="${m}"/>`;
const flake = (x, y, r) => `<g stroke="#8DB8E6" stroke-width="${r / 6}" stroke-linecap="round">${[0, 60, 120].map(a => `<path transform="rotate(${a} ${x} ${y})" d="M${x} ${y - r} V${y + r} M${x - r * .35} ${y - r * .7} L${x} ${y - r * .4} L${x + r * .35} ${y - r * .7} M${x - r * .35} ${y + r * .7} L${x} ${y + r * .4} L${x + r * .35} ${y + r * .7}"/>`).join('')}</g>`;
const maple = (x, y, s, c = '#E8604C') => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 -22 L6 -9 L18 -14 L12 0 L23 5 L9 8 L11 22 L0 13 L-11 22 L-9 8 L-23 5 L-12 0 L-18 -14 L-6 -9Z" fill="${c}"/><path d="M0 13 V30" stroke="${c}" stroke-width="3"/></g>`;
const cloudE = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})" fill="#fff"><circle cx="0" cy="0" r="22"/><circle cx="26" cy="-12" r="28"/><circle cx="54" cy="0" r="20"/><rect x="0" y="0" width="54" height="20"/></g>`;
const lantern = (x, y, c = '#E0452B') => `<g transform="translate(${x} ${y})"><path d="M0 -40 V-26" stroke="${LN2}" stroke-width="3"/><ellipse cx="0" cy="22" rx="34" ry="44" fill="${c}"/><rect x="-22" y="-26" width="44" height="9" rx="3" fill="${LN2}"/><rect x="-22" y="62" width="44" height="9" rx="3" fill="${LN2}"/><path d="M-30 6 H30 M-33 24 H33 M-30 42 H30" stroke="rgba(0,0,0,.18)" stroke-width="3"/></g>`;
const toriiE = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="18" y="60" width="16" height="250" fill="#E0452B"/><rect x="146" y="60" width="16" height="250" fill="#E0452B"/><path d="M-14 22 Q90 4 194 22 L190 44 Q90 30 -10 44Z" fill="#E0452B"/><rect x="-4" y="44" width="188" height="10" fill="${LN2}"/><rect x="6" y="82" width="168" height="13" fill="#E0452B"/><rect x="82" y="54" width="16" height="30" fill="#E0452B"/></g>`;
const EDGE = [
  /* ほっかいどう: snowy firs, snowflakes */
  {l:[[40, 330], [120, 250], [190, 350]].map(([x, y], i) => `<g transform="translate(${x} ${y})"><rect x="-8" y="150" width="16" height="60" fill="#8A6A4A"/><path d="M0 0 L60 90 H30 L75 160 H-75 L-30 90 H-60Z" fill="#3E8F6A"/><path d="M0 0 L24 36 L8 30 L0 40 L-8 30 L-24 36Z" fill="#fff"/></g>`).join(''),
   r:flake(90, 140, 26) + flake(210, 240, 18) + flake(120, 360, 14) + flake(230, 430, 22)},
  /* とうきょう: Tokyo Tower, cherry blossoms */
  {l:`<g transform="translate(150 120)"><path d="M0 0 L-70 420 H-46 L0 60 L46 420 H70Z" fill="#E8553F"/><path d="M-40 230 H40 M-56 320 H56 M-25 140 H25" stroke="#fff" stroke-width="10"/><rect x="-46" y="214" width="92" height="22" fill="#E8553F"/><rect x="-30" y="120" width="60" height="18" fill="#E8553F"/><path d="M0 -40 V0" stroke="#E8553F" stroke-width="6"/></g>`,
   r:flw(90, 150, 24) + flw(210, 260, 16) + flw(120, 380, 12) + flw(230, 450, 18)},
  /* ふじさん: Mount Fuji, clouds */
  {l:`<path d="M-40 560 L120 250 Q150 230 180 250 L340 560Z" fill="#6F8FC4"/><path d="M120 250 Q150 230 180 250 L214 316 L190 300 L172 324 L150 300 L128 324 L110 300 L86 316Z" fill="#fff"/>`,
   r:cloudE(60, 160, 1.2) + cloudE(150, 300, .9) + cloudE(70, 420, .7)},
  /* きょうと: torii, lantern and blossoms */
  {l:toriiE(60, 230) + flw(70, 150, 18) + flw(200, 110, 12),
   r:lantern(150, 300, '#F2B233') + flw(80, 140, 20) + flw(220, 200, 13)},
  /* おおさか: castle, Ferris wheel */
  {l:`<g transform="translate(150 230)"><rect x="-90" y="250" width="180" height="80" fill="#B8A58A"/><rect x="-60" y="170" width="120" height="80" fill="#fff"/><path d="M-86 176 L0 130 L86 176Z" fill="#3D6E8F"/><rect x="-42" y="96" width="84" height="64" fill="#fff"/><path d="M-62 102 L0 64 L62 102Z" fill="#3D6E8F"/><rect x="-24" y="34" width="48" height="44" fill="#fff"/><path d="M-40 40 L0 6 L40 40Z" fill="#3D6E8F"/><path d="M-16 0 L-8 8 M16 0 L8 8" stroke="#F2B233" stroke-width="5"/></g>`,
   r:`<g transform="translate(150 290)"><circle r="100" fill="none" stroke="#E0452B" stroke-width="8"/>${Array.from({length:8}, (_, i) => `<path transform="rotate(${i * 45})" d="M0 0 V-100" stroke="#E0452B" stroke-width="4"/><circle transform="rotate(${i * 45})" cx="0" cy="-100" r="14" fill="${['#F2B233', '#3B82D6', '#2E9E64', '#8A57C9'][i % 4]}"/>`).join('')}<path d="M0 0 L-60 190 M0 0 L60 190" stroke="${LN2}" stroke-width="8"/></g>`},
  /* ひろしま: the torii in the sea, maple leaves */
  {l:toriiE(60, 210) + `<path d="M0 500 Q40 488 80 500 T160 500 T240 500 T320 500 V600 H0Z" fill="#7FB8E0"/><path d="M20 530 q20 -10 40 0 M140 540 q20 -10 40 0" stroke="#fff" stroke-width="4" fill="none"/>`,
   r:maple(90, 150, 1.5) + maple(210, 260, 1.1, '#F29433') + maple(110, 380, .9) + maple(230, 450, 1.3, '#F2B233')},
  /* ふくおか: food stall with lanterns, plum blossoms */
  {l:`<g transform="translate(150 330)"><rect x="-100" y="40" width="200" height="140" fill="#B07A4E"/><rect x="-110" y="20" width="220" height="30" fill="#8A57C9"/><path d="M-110 50 h220" stroke="#fff" stroke-width="6" stroke-dasharray="20 16"/><rect x="-90" y="-80" width="10" height="100" fill="#8A6A4A"/><rect x="80" y="-80" width="10" height="100" fill="#8A6A4A"/></g>` + lantern(90, 300) + lantern(210, 300),
   r:flw(90, 150, 22, '#FFFFFF', '#E0452B') + flw(210, 250, 15, '#F7C1CF', '#E0452B') + flw(120, 370, 12, '#FFFFFF', '#E0452B') + flw(230, 440, 18, '#F7C1CF', '#E0452B')},
  /* おきなわ: palm tree and sea, hibiscus */
  {l:`<path d="M150 520 Q130 380 160 230" stroke="#9A6B43" stroke-width="18" fill="none" stroke-linecap="round"/>${[-70, -25, 20, 65, 110].map(a => `<path transform="rotate(${a} 160 230)" d="M160 230 Q200 190 250 220 Q205 205 160 230Z" fill="#2E9E64"/>`).join('')}<path d="M0 510 Q40 498 80 510 T160 510 T240 510 T320 510 V600 H0Z" fill="#4FC1C6"/>`,
   r:flw(110, 170, 28, '#E8457A', '#F2B233') + flw(220, 300, 18, '#F29433', '#F2B233') + `<circle cx="150" cy="440" r="40" fill="#F2B233"/>`},
  /* しこく: mikan tree, whirlpools */
  {l:`<rect x="138" y="330" width="24" height="200" fill="#8A6A4A"/><circle cx="150" cy="280" r="110" fill="#3E8F6A"/>${[[100, 240], [180, 220], [140, 310], [210, 300], [80, 320], [160, 360]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="17" fill="#F29433"/><circle cx="${x + 4}" cy="${y - 13}" r="3" fill="#2E9E64"/>`).join('')}`,
   r:[[110, 170, 40], [210, 320, 30], [120, 440, 24]].map(([x, y, r]) => `<path d="M${x} ${y} m-${r} 0 a${r} ${r} 0 1 1 ${r * 2} 0 a${r * .75} ${r * .75} 0 1 1 -${r * 1.5} 0 a${r * .5} ${r * .5} 0 1 1 ${r} 0" fill="none" stroke="#3B82D6" stroke-width="7" stroke-linecap="round"/>`).join('')},
  /* せんだい: Tanabata bamboo and streamers, stars */
  {l:`<path d="M150 560 V80" stroke="#2E9E64" stroke-width="16"/>${[160, 250, 340].map(y => `<path d="M150 ${y} L230 ${y - 50} M150 ${y + 30} L70 ${y - 20}" stroke="#2E9E64" stroke-width="7"/>`).join('')}${[[220, 130, '#E8457A'], [70, 210, '#3B82D6'], [230, 300, '#F2B233'], [80, 330, '#8A57C9']].map(([x, y, c]) => `<rect x="${x - 9}" y="${y}" width="18" height="60" rx="3" fill="${c}"/>`).join('')}`,
   r:[[90, 150, 22], [210, 250, 16], [120, 360, 12], [230, 440, 20]].map(([x, y, r]) => `<path d="M${x} ${y - r} L${x + r * .3} ${y - r * .3} L${x + r} ${y - r * .2} L${x + r * .45} ${y + r * .25} L${x + r * .6} ${y + r} L${x} ${y + r * .6} L${x - r * .6} ${y + r} L${x - r * .45} ${y + r * .25} L${x - r} ${y - r * .2} L${x - r * .3} ${y - r * .3}Z" fill="#F2B233"/>`).join('')}
];
const HILLS = `<svg class="hills" viewBox="0 0 1600 200" preserveAspectRatio="none" aria-hidden="true"><path class="h1" d="M0 70 Q260 -10 520 50 T1060 40 T1600 20 V200 H0Z"/><path class="h2" d="M0 130 Q300 70 640 120 T1300 110 T1600 90 V200 H0Z"/></svg>`;
function regionFor(name, arg){
  if(name === 'lesson'){ const s = STOPS.find(x => x.id === arg); if(s) return s.gi; }
  if(name === 'trace'){ const s = STOPS.find(x => /^[hk]\d$/.test(x.id) && rowChars(x.id).includes(arg)); if(s) return s.gi; }
  const nx = nextStop(); return STOPS[nx < 0 ? STOPS.length - 1 : nx].gi;
}
let edgeGi = null;
function setRegion(gi){
  const b = document.body, e = $('#edge');
  if(gi == null){ b.classList.remove('region'); edgeGi = null; return; }
  b.classList.add('region'); b.style.setProperty('--rbg', JOURNEY[gi].bg);
  if(edgeGi !== gi && e){ edgeGi = gi; const d = EDGE[gi];
    e.innerHTML = HILLS + `<svg class="edge-l" viewBox="0 0 300 600" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${d.l}</svg><svg class="edge-r" viewBox="0 0 300 600" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${d.r}</svg>`; }
}

/* station stamps (えきスタンプ) */
const EKI_STAMPS = [
  {id:'st_hokkaido', name:'ほっかいどう', kanji:'北海道 駅', icon:'🐻', deco:'雪と 熊', col:'#2F6FD6', gi:0},
  {id:'st_tokyo',    name:'とうきょう',   kanji:'東京 駅',   icon:'🗼', deco:'東京タワー', col:'#E0452B', gi:1},
  {id:'st_fujisan',  name:'ふじさん',     kanji:'富士山 駅', icon:'🗻', deco:'日本一の山', col:'#2E9E64', gi:2},
  {id:'st_kyoto',    name:'きょうと',     kanji:'京都 駅',   icon:'⛩️', deco:'古都と 鳥居', col:'#E0452B', gi:3},
  {id:'st_osaka',    name:'おおさか',     kanji:'大阪 駅',   icon:'🏯', deco:'大阪城', col:'#F2B233', gi:4},
  {id:'st_hiroshima',name:'ひろしま',     kanji:'広島 駅',   icon:'🍁', deco:'安芸の宮島', col:'#E0452B', gi:5},
  {id:'st_fukuoka',  name:'ふくおか',     kanji:'福岡 駅',   icon:'🍜', deco:'博多の 屋台', col:'#8A57C9', gi:6},
  {id:'st_okinawa',  name:'おきなわ',     kanji:'おきなわ 駅', icon:'🏝️', deco:'南の 海', col:'#2FA39A', gi:7},
  {id:'st_shikoku',  name:'しこく',       kanji:'四国 駅',   icon:'🍊', deco:'みかんと 渦潮', col:'#F29433', gi:8},
  {id:'st_sendai',   name:'せんだい',     kanji:'仙台 駅',   icon:'🎋', deco:'七夕まつり', col:'#2E9E64', gi:9}
];
function ekiStampSVG(s, done, size=92){
  const col = done ? s.col : '#BAC8D8';
  return `<svg class="stamp-svg" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
    <circle cx="50" cy="50" r="46" fill="${done ? '#FFF9F5' : '#F4F7FB'}" stroke="${col}" stroke-width="${done ? 3 : 2}" ${done ? '' : 'stroke-dasharray="4 3"'}/>
    <circle cx="50" cy="50" r="41" fill="none" stroke="${col}" stroke-width="${done ? 1.2 : 0.8}"/>
    <text x="50" y="24" text-anchor="middle" font-size="10" font-weight="900" fill="${col}" font-family="var(--kana)">${s.kanji}</text>
    <text x="50" y="58" text-anchor="middle" font-size="28" fill="${col}">${s.icon}</text>
    <text x="50" y="78" text-anchor="middle" font-size="7.5" font-weight="700" fill="${col}">${s.deco}</text>
  </svg>`;
}
function h(html, cls=''){ view.innerHTML = `<div class="page ${cls}">${html}</div>`; view.scrollTop = 0; shownAt = performance.now(); }
function bindGo(){ view.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { sfx.tap(); go(b.dataset.go, b.dataset.arg); }); }
function pickTargets(words, n){
  const ranked = words.map(w => { const s = S.words[w.k]; const weight = s ? (s.streak >= 2 ? 1 : 3 + s.miss) : 2.5; return {w, key:Math.random()*weight}; })
    .sort((a,b) => b.key - a.key).map(x => x.w);
  const out = []; if(!ranked.length) return out; while(out.length < n) out.push(...ranked.slice(0, n - out.length)); return out;
}
function options(w){ const pool = L.t.kind === 'review' ? topicOf(w.t).words : L.t.words;   // review: answers from the word's own topic
  return shuffle([w, ...shuffle(pool.filter(x => x.k !== w.k)).slice(0,3)]); }

/* きょうの ふくしゅう (daily review, 2026-10-13): up to 8 things the child has met, the weak ones first (missed, not yet
   right twice in a row), then the ones not practised for 3+ days, oldest first. Offered on home once a day (🔁). */
function reviewWords(){
  const seen = new Set(), pool = [...ALLW, ...ALLP, ...SOUNDS.flatMap(t => t.words)].filter(w => S.words[w.k] && !seen.has(w.k) && seen.add(w.k));
  const weak = pool.filter(w => S.words[w.k].miss > 0 && S.words[w.k].streak < 2).sort((a, b) => S.words[b.k].miss - S.words[a.k].miss).slice(0, 5);
  const old = pool.filter(w => !weak.includes(w) && dayN() - (S.words[w.k].d || 0) >= 3).sort((a, b) => (S.words[a.k].d || 0) - (S.words[b.k].d || 0));
  return [...weak, ...old].slice(0, 8);
}
const reviewDue = () => S.reviewed !== fmt(new Date()) && reviewWords().length >= 4;
const reviewTopic = () => ({id:'review', kind:'review', name:'ふくしゅう', icon:'🔁', hue:'--shu', words:shuffle(reviewWords())});

/* ---------- screens ---------- */
let current = 'home', prevScreen = 'home';
const listFor = t => t && t.kind === 'phrase' ? 'phrases' : 'themes';
const up = () => current === 'trace' ? (RS ? 'home' : 'kana') : current === 'lesson' ? (L && L.from === 'home' ? 'home' : listFor(L && L.t)) : 'home';
function go(name, arg){
  qTok++;
  try{ player.pause(); }catch(e){}
  if(hasTTS && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
  if(name !== 'trace') RS = null;
  stopRecorder();
  prevScreen = current; current = name;
  document.body.classList.toggle('wide', name === 'kana');
  setRegion(name === 'lesson' || name === 'trace' ? regionFor(name, arg) : null);
  $('#homeBtn').style.visibility = name === 'home' ? 'hidden' : 'visible';
  ({home, themes:() => themes('word'), phrases:() => themes('phrase'), lesson, kana:kanaGrid, trace, stickers, parent})[name](arg);
  updateBar();
}

/* ---------- the journey (home) ----------
   An e-sugoroku train ride across Japan. Stops run top to bottom in regions (JOURNEY in data.js); the train waits at
   the next stop, finished stops show 1-3 はなまる, later stops are locked. The big つぎ button always opens the next stop.
   After a stop is finished for the first time (ARRIVE), the train rides on, and a new region gets "…に ついた！". */
const STOPS = JOURNEY.flatMap((g, gi) => g.stops.map(id => ({id, gi})));
const isRow = id => /^[hk]\d$/.test(id);
const topicOf = id => ALL.find(t => t.id === id);
function stopDone(id){ return isRow(id) ? rowChars(id).every(c => S.kana[c]) : (S.themes[id]||0) > 0; }
const nextStop = () => STOPS.findIndex(x => !stopDone(x.id));
const stopName = id => isRow(id) ? rowChars(id).join('') : topicOf(id).name;
const stopIcon = id => isRow(id) ? `<span class="kana">${rowChars(id)[0]}</span>` : `<span class="emo">${topicOf(id).icon}</span>`;
const stopKind = id => isRow(id) ? 'write' : ({phrase:'talk', sound:'sound', story:'story'})[topicOf(id).kind] || 'words';
function openStop(id){ sfx.tap(); if(isRow(id)) startRow(id); else go('lesson', id); }
let ARRIVE = null;
const XS = [50, 77, 50, 23];   // stops zig-zag across the board (percent of the width)

function home(){
  view.style.removeProperty('--tc');
  const nx = nextStop(), here = nx < 0 ? STOPS.length - 1 : nx;
  let y = 96, stops = '', bands = '', pts = [], pos = [];
  JOURNEY.forEach(g => {
    const top = y; y += 146;
    g.stops.forEach(id => {
      const i = STOPS.findIndex(x => x.id === id), x = XS[i % 4], done = stopDone(id), st = done ? 'done' : i === nx ? 'now' : 'lock';
      const n = done ? (S.stars[id] || 3) : 0;
      pts.push([x, y]); pos.push([x, y]);
      stops += `<button class="stop ${st} k-${stopKind(id)}" style="left:${x}%;top:${y}px" data-stop="${id}" aria-label="${i+1}. ${stopName(id)}">
        <span class="disc">${stopIcon(id)}</span><span class="snum">${i+1}</span>
        ${done ? `<span class="sstars">${[1,2,3].map(k => `<i class="${k <= n ? 'on' : ''}">${hanamaru(17)}</i>`).join('')}</span>` : `<span class="sname kana">${stopName(id)}</span>`}</button>`;
      y += 108;
    });
    const deco = (g.deco || []).map((e, k) => `<span class="jdeco" style="left:${k % 2 ? 91 : 9}%;top:${top + 70 + k * Math.max(60, (y - top - 140) / Math.max(1, g.deco.length - 1))}px">${e}</span>`).join('');
    bands += `<div class="jband" style="top:${top}px;height:${y - top - 30}px;--bg:${g.bg}"><span class="jregion"><span class="emo">${g.icon}</span><span>${g.name}</span>${g.stops.every(stopDone) ? hanamaru(22) : ''}</span></div>${deco}`;
    y += 10;
  });
  const H = y + 70, cut = nx < 0 ? pts.length : nx + 1;
  const curve = list => list.slice(1).map((p, i) => { const q = list[i], my = (q[1] + p[1]) / 2; return `C${q[0]} ${my} ${p[0]} ${my} ${p[0]} ${p[1]}`; }).join('');
  const line = list => `M50 40 L${pts[0][0]} ${pts[0][1]}` + curve(list);
  const [tx, ty] = pos[ARRIVE ? ARRIVE.from : here];
  const nxt = nx < 0 ? null : STOPS[nx].id;
  h(`<div class="free" role="navigation" aria-label="あそぶ">
      <button class="fp fp-words" data-go="themes"><span class="emo">🐶</span>ことば</button>
      <button class="fp fp-talk" data-go="phrases"><span class="emo">🙏</span>おはなし</button>
      <button class="fp fp-write" data-go="kana"><span class="kana">あ</span>かく</button>
      <button class="fp fp-stick" data-go="stickers"><span class="emo">🎁</span>シール</button></div>
    <div class="journey" id="journey" style="height:${H}px">
      ${bands}
      <svg class="jtrack" viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">
        <path class="bed" d="${line(pts)}"/><path class="ties" d="${line(pts)}"/><path class="got" d="${line(pts.slice(0, cut))}"/></svg>
      <div class="jstart"><span class="emo">🚉</span><span>しゅっぱつ</span></div>
      ${stops}
      <div class="jgoal" style="top:${H - 64}px"><span class="emo">🎌</span><span>ゴール</span></div>
      <span class="train" id="train" style="left:${tx}%;top:${ty}px" aria-label="${curTrain().name}" role="button" tabindex="0">${trainIcon(curTrain())}</span>
    </div>
    <div class="gobar">${reviewDue() ? `<button class="review-btn" id="review" aria-label="ふくしゅう"><span class="emo">🔁</span><span class="kana">ふくしゅう</span></button>` : ''}<button class="totrain" id="toTrain" aria-label="でんしゃに もどる" hidden><span class="emo">${trainIcon(curTrain())}</span></button><button class="btn primary go-next" id="goNext">${nxt ? `${stopIcon(nxt)}<span>つぎ</span>` : `<span class="emo">🎉</span><span>ゴール！</span>`}</button></div>`);
  bindGo();
  view.querySelectorAll('.stop').forEach(b => b.onclick = () => {
    if(b.classList.contains('lock')){ sfx.no(); shake(b); return; }
    openStop(b.dataset.stop); });
  $('#goNext').onclick = () => nxt ? openStop(nxt) : (sfx.tap(), go('stickers'));
  if($('#review')) $('#review').onclick = () => { sfx.tap(); go('lesson', 'review'); };
  const centre = (i, smooth) => { const el = view.querySelector(`[data-stop="${STOPS[i].id}"]`); if(!el) return;
    const d = el.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight * .42;
    view.scrollTo({top: view.scrollTop + d, behavior: smooth && !reduce ? 'smooth' : 'auto'}); };
  centre(ARRIVE ? ARRIVE.from : here);
  /* back to the train: shown only while the train's stop is scrolled out of sight */
  const tt = $('#toTrain'), mine = view.querySelector(`[data-stop="${STOPS[here].id}"]`);
  tt.onclick = () => { sfx.tap(); centre(here, true); };
  const seen = () => { if(!mine || !mine.isConnected){ view.removeEventListener('scroll', seen); return; }
    const r = mine.getBoundingClientRect(), v = view.getBoundingClientRect();
    tt.hidden = r.bottom > v.top + 70 && r.top < v.bottom - 110; };
  view.addEventListener('scroll', seen, {passive:true});
  const trTap = $('#train');
  if(trTap){ trTap.onclick = () => { trainHorn(curTrain().sound); bump(trTap); openTrainPicker(); };
    trTap.onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); trTap.onclick(); } }; }
  if(!ARRIVE) return;
  const from = ARRIVE.from; ARRIVE = null;
  const tr = $('#train'), now = view.querySelector('.stop.now');
  if(now) now.classList.add('waiting');
  setTimeout(() => {
    if(!tr.isConnected) return;
    const [x2, y2] = pos[here]; tr.style.left = x2 + '%'; tr.style.top = y2 + 'px'; tr.classList.add('ride'); centre(here, true);
    setTimeout(() => {
      if(!tr.isConnected) return; tr.classList.remove('ride');
      if(now){ now.classList.remove('waiting'); now.classList.add('arrive'); }
      if(nx < 0){ sfx.win(); say('ゴール！ おめでとう ございます！'); confetti(); return; }
      if(STOPS[nx].gi !== STOPS[from].gi){ const g = JOURNEY[STOPS[nx].gi];
        sfx.win(); toast(`<span class="emo">${g.icon}</span><span>${g.name}に つきました！</span>`); say(g.name + 'に つきました！'); confetti(); setTimeout(checkStickers, 3100); }
      else sfx.ok();
    }, reduce ? 0 : 1400);
  }, reduce ? 0 : 650);
}

function themes(kind){
  const list = kind === 'phrase' ? [...PHRASES, ...STORIES, ...(famReady() ? [famTopic()] : [])] : [...THEMES, ...SOUNDS];
  h(`<h1 class="screen-title">${kind === 'phrase' ? 'おはなし' : 'ことば'}</h1><div class="theme-grid">${list.map(t => `
    <button class="theme-card" data-go="lesson" data-arg="${t.id}" aria-label="${t.name}" style="--tc:var(${t.hue})">
      <span class="emo m">${t.icon}</span><span class="theme-name">${t.name}</span>${t.kata ? '<span class="kata-badge kana">カタカナ</span>' : ''}
      <span class="meter" aria-hidden="true">${t.words.map(w => `<i class="${mastered(w.k)?'on':''}"></i>`).join('')}</span>
      ${(S.themes[t.id]||0) > 0 ? `<span class="done-mark">${hanamaru(34)}</span>` : ''}
    </button>`).join('')}</div>`);
  bindGo(); say('どれに しますか？');
}

function lesson(id){
  const t = id === 'family' ? famTopic() : id === 'review' ? reviewTopic() : ALL.find(x => x.id === id);
  if(!t || t.words.length < (t.kind === 'phrase' || t.kind === 'review' ? 4 : 2)){ go(prevScreen === 'lesson' ? 'home' : prevScreen || 'home'); return; }
  warmTexts(t.words.flatMap(w => Object.values(w)));
  const steps = t.kind === 'review' || t.kind === 'story' ? [] : [{type:'learn'}];
  if(t.kind === 'review') t.words.forEach((w, i) => { const k = topicOf(w.t).kind; steps.push({type:k === 'sound' ? 'spell' : k === 'phrase' || !(i % 2) ? 'listen' : 'read', w}); });
  else if(t.kind === 'story') t.words.forEach(w => steps.push({type:'story', w}));
  else if(t.kind === 'phrase'){
    pickTargets(t.words, 4).forEach(w => steps.push({type:'say', w}));
    pickTargets(t.words, 3).forEach(w => steps.push({type:'listen', w}));
    pickTargets(t.words, 2).forEach(w => steps.push({type:'read', w}));
    steps.push({type:'talk'});
  } else if(t.kind === 'sound'){
    pickTargets(t.words, 5).forEach(w => steps.push({type:'spell', w}));
    pickTargets(t.words, 3).forEach(w => steps.push({type:'beats', w}));
  } else {
    pickTargets(t.words, 5).forEach(w => steps.push({type:'listen', w}));
    pickTargets(t.words, 4).forEach(w => steps.push({type:'read', w}));
    steps.push({type:'match'}, {type:'talk'});
  }
  view.style.setProperty('--tc', `var(${t.hue})`);
  L = {t, steps, i:0, earned:0, ok:0, n:0, recd:new Set(), intro:t.kind === 'review' ? 'ふくしゅう しましょう！' : null, from:prevScreen === 'lesson' && L ? L.from : prevScreen, was:stopDone(id)};
  const sp = spotFor(id, t.words);   // go on where the child stopped
  if(sp) Object.assign(L, {steps:sp.steps, i:sp.i, j0:sp.j, ok:sp.ok, n:sp.n, earned:sp.earned, recd:new Set(sp.recd), intro:null});
  markDay(); step();
}
/* lesson progress: the chosen train rides toward 🏁. Every learn card counts as a step of its own (sub = card number),
   so the train moves on each ▶; it starts where it was and rolls to the new place. The speed bar shares its row. */
const stepW = s => s.type === 'learn' ? L.t.words.length : 1;
const stepsBar = (sub = 0) => {
  const total = L.steps.reduce((a, s) => a + stepW(s), 0), before = L.steps.slice(0, L.i).reduce((a, s) => a + stepW(s), 0);
  const pct = Math.round((before + sub) / total * 100), from = L.pct == null ? pct : L.pct; L.pct = pct;
  if(from !== pct) requestAnimationFrame(() => requestAnimationFrame(() => {
    const t = view.querySelector('.rail-train'), i = view.querySelector('.rail-track i');
    if(t){ t.style.left = pct + '%'; i.style.width = pct + '%'; } }));
  return `<div class="lhead"><div class="rail" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="rail-track"><i style="width:${from}%"></i></span><span class="rail-train${curTrain().left ? ' flip' : ''}" style="left:${from}%" aria-hidden="true">${trainIcon(curTrain())}</span><span class="rail-flag" aria-hidden="true">🏁</span></div>${speedBar()}</div>`; };
const speedBar = () => `<div class="speedbar"><span class="emo" aria-hidden="true">🐢</span><input type="range" class="spd" min="0" max="2" step="1" value="${S.settings.speed}" aria-label="こえの はやさ (ゆっくり … はやい)"><span class="emo" aria-hidden="true">🐇</span></div>`;
const tally = ok => { if(!L) return; L.n++; if(ok) L.ok++; };
const starsFor = (ok, n) => !n ? 3 : ok/n >= .85 ? 3 : ok/n >= .5 ? 2 : 1;
/* ---------- where the child stopped (2026-12-14, Nick: "remember where they stopped in a lesson") ----------
   S.resume[stop id] = the step (and learn card) reached, the questions asked and the score so far, saved at every
   step; a kana row keeps the letter reached. Opening that stop again goes on from there. Older than RESUME_DAYS, or a
   word that no longer exists: start again. Finishing removes it. Kept on this device only (not synced). */
const RESUME_DAYS = 3;
function saveSpot(){ if(!L || !L.t) return; S.resume = S.resume || {};
  S.resume[L.t.id] = {at:dayN(), i:L.i, j:L.j || 0, steps:L.steps.map(x => [x.type, x.w ? x.w.k : null]), ok:L.ok, n:L.n, earned:L.earned, recd:[...L.recd]};
  save(); }
function saveRowSpot(){ if(!RS) return; S.resume = S.resume || {}; S.resume[RS.id] = {at:dayN(), row:1, j:RS.j, fails:RS.fails, earned:RS.earned}; save(); }
function dropSpot(id){ if(S.resume && S.resume[id]){ delete S.resume[id]; save(); } }
function spotFor(id, words){
  const r = S.resume && S.resume[id]; if(!r || dayN() - r.at > RESUME_DAYS) return null;
  if(r.row) return r;
  const pool = [...words, ...ALL.flatMap(x => x.words)];
  const steps = (r.steps || []).map(([type, k]) => { if(k == null) return {type}; const w = pool.find(x => x.k === k); return w ? {type, w} : null; });
  return !steps.length || steps.some(x => !x) || r.i >= steps.length ? null : {...r, steps};
}
function next(){ if(current !== 'lesson') return; L.i++; if(L.i >= L.steps.length) finish(); else step(); }
function step(){ L.j = 0; saveSpot(); const s = L.steps[L.i]; ({learn:stLearn, listen:stListen, read:stRead, match:stMatch, talk:stTalk, say:stSay, spell:stSpell, beats:stBeats, story:stStory})[s.type](s); }
/* picture story page: the coach reads the page, the voice says the line, then the child says it too (🎤) */
function stStory(s){ const w = s.w, last = L.i === L.steps.length - 1;
  h(`${stepsBar()}<div class="story-page"><button class="story-pic" id="spic" aria-label="${w.k}">${pic(w,'xl')}</button><p class="nar kana">${w.nar}</p>
      <div class="sline">${spk('sp','small')}<span class="kana word ph">${w.k}</span></div></div>
    <div class="nav-row dock"><button class="btn" id="pv" aria-label="まえ" ${L.i === 0 ? 'disabled' : ''}>◀</button>${canRecord() ? `<span class="dmic">${micBtns()}</span>` : `<span class="count">${L.i+1} / ${L.steps.length}</span>`}<button class="btn primary" id="nx" aria-label="つぎ">${last ? 'つぎへ ▶' : '▶'}</button></div>`);
  say(L.i === 0 && canRecord() ? [w.nar, w.k, 'じぶんで いって みましょう'] : [w.nar, w.k]);
  $('#sp').onclick = () => say(w.k);
  $('#spic').onclick = () => { say([w.nar, w.k]); bump($('#spic')); playArt($('#spic')); };
  playArt($('#spic'));
  if(canRecord()) bindRecorder($('#mic'), $('#me'), recFor(w, $('#mic')));
  $('#pv').onclick = () => { stopRecorder(); if(L.i > 0){ L.i--; step(); } };
  $('#nx').onclick = () => { stopRecorder(); next(); };
}
const isS = () => L.t.kind === 'sound';
/* ー, っ/ッ and long vowels (おかあさん, ひこうき) shown in red: the sounds that take a full beat */
const VOW = c => { const h = c.replace(/[ァ-ヶ]/g, x => String.fromCharCode(x.charCodeAt(0) - 0x60)), r = {ゃ:'a', ゅ:'u', ょ:'o'}[h] || RO[h] || RO[h.slice(-1)]; return r ? r.slice(-1) : ''; };
function markWord(w){ const cs = [...w];
  return cs.map((c, i) => { const p = cs[i-1] && VOW(cs[i-1]), long = /[ーっッ]/.test(c) || (p && ({あ:'a', い:'ie', う:'uo', え:'e', お:'o'}[c] || '').includes(p) && !/[ゃゅょ]/.test(c));
    return long ? `<b class="mk">${c}</b>` : c; }).join(''); }
const beatRow = w => `<span class="beats" aria-label="${beats(w).length}">${beats(w).map(b => `<span class="beat"><span class="kana">${markWord(b)}</span><i></i></span>`).join('')}</span>`;

/* sound game 1: hear the word, pick the right spelling */
function stSpell(s){
  const w = s.w, opts = shuffle([w.k, ...w.alt]); let first = true, locked = false;
  h(`${stepsBar()}<div class="prompt">${spk('sp')}<span class="prompt-text">ただしい ほうは どれですか？</span></div>
    <div class="scene">${pic(w,'xl')}</div>
    <div class="spell-opts">${opts.map((o,i) => `<button class="spell-opt kana" data-i="${i}">${o}</button>`).join('')}</div>`);
  ask(qSpell(w.k), ['ただしい ほうは どれですか？', w.k]);
  $('#sp').onclick = () => say(w.k);
  view.querySelectorAll('.spell-opt').forEach(b => b.onclick = () => {
    if(locked) return; const o = opts[+b.dataset.i];
    if(o === w.k){ locked = true; b.classList.add('right'); b.innerHTML = markWord(o); sfx.ok(); say(w.k); if(first){ rec(w.k, true); tally(true); addHana(1); } setTimeout(next, 1400); }
    else { b.classList.add('wrong'); b.disabled = true; sfx.no(); shake(b); say(w.k); if(first){ first = false; rec(w.k, false); tally(false); } }
  });
}
/* sound game 2: count the beats (claps) */
function stBeats(s){
  const w = s.w, n = beats(w.k).length, choices = [...new Set([n-1, n, n+1].filter(x => x >= 1))]; let first = true, locked = false;
  h(`${stepsBar()}<div class="prompt">${spk('sp')}<span class="prompt-text">いくつ たたきますか？</span></div>
    <div class="scene">${pic(w,'xl')}<span class="kana word bword" id="bword">${w.k}</span></div>
    <div class="beat-opts">${choices.map(c => `<button class="beat-opt" data-n="${c}" aria-label="${c}"><span class="claps">${'👏'.repeat(c)}</span><b>${c}</b></button>`).join('')}</div>`);
  ask(qBeats(w.k), ['いくつ たたきますか？', w.k]);
  $('#sp').onclick = () => say(w.k);
  view.querySelectorAll('.beat-opt').forEach(b => b.onclick = () => {
    if(locked) return; const c = +b.dataset.n;
    if(c === n){ locked = true; b.classList.add('right'); sfx.ok(); $('#bword').outerHTML = beatRow(w.k);
      say(w.k); if(first){ rec(w.k, true); tally(true); addHana(1); } setTimeout(next, 2200); }
    else { b.classList.add('wrong'); b.disabled = true; sfx.no(); shake(b); say(w.k); if(first){ first = false; rec(w.k, false); tally(false); } }
  });
}
const isP = () => L.t.kind === 'phrase';
/* phrase answers: pictures in a 2×2 grid; family phrases (emoji) in one column */
const chCls = opts => opts.every(hasArt) ? ' arts' : isP() ? ' wide' : '';
/* the meaning behind ?: English, or Khmer when a grown-up chooses it (KM is a draft until Nick has checked it) */
const meaning = w => S.settings.hint === 'km' && KM[w.k] ? `<span class="km" lang="km">${KM[w.k]}</span>` : w.en;

/* phrase game: see the scene, pick what you say */
function stSay(s){
  const w = s.w, opts = shuffle([w, ...shuffle(L.t.words.filter(x => x.k !== w.k)).slice(0,2)]); let first = true, locked = false;
  h(`${stepsBar()}<div class="prompt"><span class="prompt-text">なんと いいますか？</span></div>
    <div class="scene">${pic(w,'xl')}</div>
    <div class="say-opts">${opts.map((o,i) => `<div class="say-row"><button class="spk hint small" data-hear="${i}" aria-label="きく">${SPK}</button><button class="say-opt kana" data-i="${i}">${o.k}</button></div>`).join('')}</div>`);
  say('なんと いいますか？');
  view.querySelectorAll('[data-hear]').forEach(b => b.onclick = () => say(opts[+b.dataset.hear].k));
  view.querySelectorAll('.say-opt').forEach(b => b.onclick = () => {
    if(locked) return; const o = opts[+b.dataset.i];
    if(o.k === w.k){ locked = true; b.classList.add('right'); sfx.ok(); say(w.k); if(first){ rec(w.k, true); tally(true); addHana(1); } setTimeout(next, 1500); }
    else { b.classList.add('wrong'); b.disabled = true; sfx.no(); shake(b); if(first){ first = false; rec(w.k, false); tally(false); } }
  });
}

function stLearn(){
  const W = L.t.words; let j = Math.min(L.j0 || 0, W.length - 1); L.j0 = 0;
  const draw = (intro) => { const w = W[j]; if(L.j !== j){ L.j = j; saveSpot(); }
    h(`${stepsBar(j)}<div class="prompt">${spk('sp')}<span class="prompt-text one">さわって きいて ください</span><button class="qbtn" id="qm" aria-label="Show meaning" aria-expanded="false">?</button></div>
      <button class="learn-card" id="lc" aria-label="${w.k}">${hasArt(w) ? pic(w,'xl') : `<span class="panel">${pic(w,'xl')}</span>`}${isS() ? beatRow(w.k) : S.settings.kana || isP() ? `<span class="kana word${isP()?' ph':''}">${w.k}</span>` : ''}</button>
      <div class="mean-row" id="mean" hidden><span class="meaning">${meaning(w)}</span></div>
      <div class="nav-row dock"><button class="btn" id="pv" aria-label="まえ" ${j===0?'disabled':''}>◀</button>${canRecord() ? `<span class="dmic">${micBtns()}</span>` : `<span class="count">${j+1} / ${W.length}</span>`}<button class="btn primary" id="nx" aria-label="つぎ">${j===W.length-1?'つぎへ ▶':'▶'}</button></div>`);
    say(intro ? [isS() ? 'てを たたいて かぞえましょう' : 'さわって きいて ください', w.k] : w.k);
    $('#lc').onclick = () => { say(w.k); bump($('#lc')); playArt($('#lc')); };
    playArt($('#lc'));
    $('#sp').onclick = () => say(w.k);
    $('#qm').onclick = () => { const m = $('#mean'); m.hidden = !m.hidden; $('#qm').setAttribute('aria-expanded', String(!m.hidden)); sfx.tap(); };
    $('#mean').onclick = () => $('#qm').click();   // tap the bubble to close it
    if(canRecord()) bindRecorder($('#mic'), $('#me'), recFor(w, $('#mic')));
    $('#pv').onclick = () => { stopRecorder(); if(j > 0){ j--; draw(); } };
    $('#nx').onclick = () => { stopRecorder(); if(j < W.length-1){ j++; draw(); } else next(); };
  };
  draw(true);
}

function stListen(s){
  const w = s.w, opts = options(w); let first = true, locked = false;
  h(`${stepsBar()}<div class="prompt">${spk('sp')}<span class="prompt-text">どれですか？</span></div>
    <div class="choices${chCls(opts)}">${opts.map((o,i) => `<button class="choice" data-i="${i}" aria-label="${o.k}">${pic(o,'l')}</button>`).join('')}</div>`);
  ask(qWhich(w.k), ['どれですか？', w.k]);
  $('#sp').onclick = () => say(w.k);
  view.querySelectorAll('.choice').forEach(b => b.onclick = () => {
    if(locked) return; const o = opts[+b.dataset.i];
    if(o.k === w.k){ locked = true; b.classList.add('right'); sfx.ok(); say(w.k); if(first){ rec(w.k, true); tally(true); addHana(1); } setTimeout(next, 1100); }
    else { b.classList.add('wrong'); b.disabled = true; sfx.no(); shake(b); say(o.k); if(first){ first = false; rec(w.k, false); tally(false); } }
  });
}

function stRead(s){
  const w = s.w, opts = options(w); let first = true, hinted = false, locked = false;
  h(`${stepsBar()}<div class="prompt">${spk('sp','hint')}<span class="kana read-word${isP()?' ph':''}">${w.k}</span></div>
    <p class="sub">よんで えらんで ください</p>
    <div class="choices${chCls(opts)}">${opts.map((o,i) => `<button class="choice" data-i="${i}" aria-label="${o.k}">${pic(o,'l')}</button>`).join('')}</div>`);
  say('よんで えらんで ください');
  $('#sp').onclick = () => { hinted = true; say(w.k); };
  view.querySelectorAll('.choice').forEach(b => b.onclick = () => {
    if(locked) return; const o = opts[+b.dataset.i];
    if(o.k === w.k){ locked = true; b.classList.add('right'); sfx.ok(); say(w.k); if(first){ rec(w.k, !hinted); tally(!hinted); if(!hinted) addHana(1); } setTimeout(next, 1100); }
    else { b.classList.add('wrong'); b.disabled = true; sfx.no(); shake(b); say(o.k); if(first){ first = false; rec(w.k, false); tally(false); } }
  });
}

function stMatch(){
  const ws = shuffle(L.t.words).slice(0,6);
  const cards = shuffle([...ws.map(w => ({w, kind:'p'})), ...ws.map(w => ({w, kind:'k'}))]);
  let open = [], matched = 0, busy = false;
  h(`${stepsBar()}<div class="prompt"><span class="prompt-text">おなじ ものを みつけましょう</span></div>
    <div class="mgrid">${cards.map((c,i) => `<button class="mcard" data-i="${i}" aria-label="カード ${i+1}"><span class="back">${hanamaru(46)}</span><span class="face">${c.kind==='p' ? pic(c.w,'s') : `<span class="kana mword">${c.w.k}</span>`}</span></button>`).join('')}</div>`);
  say('おなじ ものを みつけましょう');
  const els = [...view.querySelectorAll('.mcard')];
  els.forEach((el,i) => el.onclick = () => {
    if(busy || el.classList.contains('up')) return;
    el.classList.add('up'); say(cards[i].w.k); open.push(i);
    if(open.length === 2){
      const [a,b] = open; open = [];
      if(cards[a].w.k === cards[b].w.k){ els[a].classList.add('got'); els[b].classList.add('got'); sfx.ok(); matched++;
        if(matched === ws.length){ addHana(2); setTimeout(next, 1200); } }
      else { busy = true; setTimeout(() => { els[a].classList.remove('up'); els[b].classList.remove('up'); busy = false; }, 1000); }
    }
  });
}

function stTalk(){
  const ws = shuffle(L.t.words).slice(0,3); let j = 0;
  if(isP()){
    const drawP = () => { if(j >= ws.length) return next(); const w = ws[j];
      h(`${stepsBar()}<div class="prompt"><span class="prompt-text">まねして いって みましょう！</span></div>
        <div class="talk-card">${pic(w,'xl')}<span class="kana word ph">${w.k}</span>
          <div class="rec-row"><button class="btn round" id="hear" aria-label="きく">${SPK}</button>${micBtns()}</div>
          <details class="grown-up"><summary><span class="qbtn small" aria-hidden="true">?</span>For grown-ups</summary><p>Let them listen, then say it back together.${canRecord() ? ' The microphone records them so they can hear themselves.' : ''} Tap <b>いえました！</b> when they say it. <br>Meaning: <b>${meaning(w)}</b></p></details>
        </div>
        <div class="nav-row dock"><button class="btn" id="skip">つぎ ▶</button><button class="btn primary" id="said">いえました！</button></div>`);
      say(j === 0 ? ['まねして いって みましょう', w.k] : w.k);
      $('#hear').onclick = () => say(w.k);
      if(canRecord()) bindRecorder($('#mic'), $('#me'), recFor(w, $('#mic')));
      $('#said').onclick = () => { stopRecorder(); sfx.ok(); rec(w.k, true); tally(true); addHana(1); j++; setTimeout(drawP, 450); };
      $('#skip').onclick = () => { stopRecorder(); j++; drawP(); };
    };
    return drawP();
  }
  const draw = () => { if(j >= ws.length) return next(); const w = ws[j];
    h(`${stepsBar()}<div class="prompt"><span class="prompt-text">ママや パパと いって みましょう！</span></div>
      <div class="talk-card">${pic(w,'xl')}
        <div class="rec-row"><button class="btn round" id="hear" aria-label="きく">${SPK}</button>${micBtns()}</div>
        <details class="grown-up"><summary><span class="qbtn small" aria-hidden="true">?</span>For grown-ups</summary><p>Point and ask <b class="kana">これは なんですか？</b> Tap <b>いえました！</b> when they say it in Japanese.${canRecord() ? ' 🎤 records them; they hear themselves, then the app again.' : ''}<br>Answer: <b class="kana">${w.k}</b></p></details>
      </div>
      <div class="nav-row dock"><button class="btn" id="skip">つぎ ▶</button><button class="btn primary" id="said">いえました！</button></div>`);
    $('#hear').onclick = () => say(w.k);
    if(canRecord()) bindRecorder($('#mic'), $('#me'), recFor(w, $('#mic')));
    $('#skip').onclick = () => { stopRecorder(); j++; draw(); };
    $('#said').onclick = () => { stopRecorder(); sfx.ok(); rec(w.k, true); tally(true); addHana(1); j++; setTimeout(draw, 450); };
  };
  say('ママや パパと いって みましょう'); draw();
}

function finish(){
  const t = L.t;
  dropSpot(t.id);
  if(t.kind === 'review') S.reviewed = fmt(new Date());
  else S.themes[t.id] = (S.themes[t.id]||0) + 1;
  if(t.kind === 'story') addHana(2);
  finishScreen(t.id, starsFor(L.ok, L.n), L.earned, L.was, () => { prevScreen = 'lesson'; lesson(t.id); });
}
/* The end of any journey stop (a topic lesson or a kana row): hanko, 1-3 はなまる, then back to the map, where the
   train moves on if this stop was done for the first time. */
function finishScreen(id, stars, earned, was, again){
  S.stars[id] = Math.max(S.stars[id] || 0, stars); save();
  const i = STOPS.findIndex(x => x.id === id);
  if(!was && i >= 0 && STOPS.slice(0, i).every(x => stopDone(x.id))) ARRIVE = {from:i};
  h(`<div class="finish"><div class="stamp-wrap">${hanko()}</div>
    <div class="fstars">${[1,2,3].map(n => `<span class="${n <= stars ? 'on' : ''}" style="--d:${n*.18}s">${hanamaru(54)}</span>`).join('')}</div>
    <p class="earned">${hanamaru(30)}<span>+${earned}</span></p>
    <div class="nav-row center dock"><button class="btn" id="again">もういちど</button><button class="btn primary" id="onward">つぎ ▶</button></div></div>`);
  $('#again').onclick = again; $('#onward').onclick = () => { sfx.tap(); go('home'); };
  sfx.win(); say('よく できました！'); confetti(); setTimeout(checkStickers, 1500);
}

let script = 'hira';
function kanaGrid(arg){
  if(arg) script = arg;
  const kata = script === 'kata', rows = kata ? KATA_ROWS : KANA_ROWS, list = kata ? KATA : KANA;
  h(`<h1 class="screen-title">かく</h1>
    <div class="seg" role="tablist"><button role="tab" class="seg-btn ${kata?'':'on'}" data-s="hira" aria-selected="${!kata}">ひらがな</button><button role="tab" class="seg-btn ${kata?'on':''}" data-s="kata" aria-selected="${kata}">カタカナ</button></div>
    <p class="sub">${doneIn(list)} / 46</p>
    <div class="kgrid" aria-label="${kata ? 'カタカナ' : 'ひらがな'}">${rows.map(r => [...r].map(c => c === '・' ? '<span class="kcell blank"></span>' :
      `<button class="kcell ${S.kana[c]?'done':''}" data-k="${c}" aria-label="${c}"><span class="kana">${c}</span>${S.kana[c] ? `<span class="kmark">${hanamaru(20)}</span>` : ''}</button>`).join('')).join('')}</div>`, 'wide');
  view.querySelectorAll('.kcell[data-k]').forEach(b => b.onclick = () => { sfx.tap(); go('trace', b.dataset.k); });
  view.querySelectorAll('.seg-btn').forEach(b => b.onclick = () => { sfx.tap(); go('kana', b.dataset.s); });
  say([kata ? 'カタカナ' : 'ひらがな', 'どれを かきますか？']);
}

/* A kana row on the journey: trace each kana of the row in turn (RS = the row session). */
let RS = null;
function startRow(id){ RS = {id, chars:rowChars(id), j:0, fails:0, earned:0, was:stopDone(id)};
  const sp = spotFor(id); if(sp && sp.row && sp.j < RS.chars.length) Object.assign(RS, {j:sp.j, fails:sp.fails, earned:sp.earned});
  go('trace', RS.chars[RS.j]); }
function finishRow(){ const r = RS; RS = null; current = 'done'; dropSpot(r.id);
  finishScreen(r.id, r.fails === 0 ? 3 : r.fails <= 2 ? 2 : 1, r.earned, r.was, () => startRow(r.id)); }
/* ---------- writing a kana: watch, then write stroke by stroke ----------
   The correct strokes come from KanjiVG (STROKE_D, viewBox 0 0 109 109). First time: the strokes animate in order,
   numbered, while the coach says "かきじゅんを みましょう". Then the child writes one stroke at a time: a green start
   dot and arrow show the next stroke. Each stroke is compared with the expected one (shape, start, direction, order):
   right → it snaps into clean ink; drawn backwards → "むきが ちがいます"; a later stroke first → "じゅんばんが
   ちがいます"; otherwise "もう いちど かきましょう". After a mistake the correct stroke replays. Under the box:
   2-3 example words with the kana highlighted (tap to hear). */
const KV = 109, PAD = 4;                         // KanjiVG units; the masu box adds a margin so its border is never cut
const NPTS = 24, OK_DIST = .16;                  // points compared per stroke; accepted mean distance (share of the box)
function resample(pts, n = NPTS){
  if(pts.length < 2) return Array(n).fill(pts[0] || [0, 0]);
  const L = [0]; for(let i = 1; i < pts.length; i++) L.push(L[i-1] + Math.hypot(pts[i][0]-pts[i-1][0], pts[i][1]-pts[i-1][1]));
  const tot = L[L.length-1] || 1, out = []; let j = 0;
  for(let i = 0; i < n; i++){ const t = tot * i / (n-1); while(j < L.length-2 && L[j+1] < t) j++;
    const seg = (L[j+1] - L[j]) || 1, f = Math.min(1, Math.max(0, (t - L[j]) / seg));
    out.push([pts[j][0] + (pts[j+1][0]-pts[j][0])*f, pts[j][1] + (pts[j+1][1]-pts[j][1])*f]); }
  return out; }
const meanDist = (a, b) => a.reduce((s, p, i) => s + Math.hypot(p[0]-b[i][0], p[1]-b[i][1]), 0) / a.length;
const kwHTML = (w, k) => esc(w).split(k).join(`<b>${k}</b>`);

function trace(k){
  markDay();
  if(RS && RS.chars[RS.j] !== k) RS = null;
  const LIST = KATA.includes(k) ? KATA : KANA; script = LIST === KATA ? 'kata' : 'hira';
  const idx = LIST.indexOf(k), D = STROKE_D[k] || [], n = D.length || STROKES[k] || 1, words = KANA_WORDS[k] || [];
  warmTexts([k, ...words.map(w => w[0])]);
  const firstTime = !S.kana[k];
  h(`${RS ? `<div class="row-dots" aria-label="${RS.j+1} / ${RS.chars.length}">${RS.chars.map((c,i) => `<span class="kana${i < RS.j ? ' done' : i === RS.j ? ' now' : ''}">${c}</span>`).join('')}</div>` : ''}
    <div class="trace-top"><button class="icon-btn" id="tp" aria-label="まえ" ${idx===0||RS?'disabled':''}>◀</button><span class="prompt-text">なぞって かきましょう</span><button class="icon-btn" id="tn" aria-label="つぎ" ${idx===LIST.length-1||RS?'disabled':''}>▶</button></div>
    <div class="masu-wrap" id="mw">
      <svg class="masu" id="msvg" viewBox="${-PAD} ${-PAD} ${KV+2*PAD} ${KV+2*PAD}" role="img" aria-label="${k}">
        <rect class="mbox" x="${-PAD/2}" y="${-PAD/2}" width="${KV+PAD}" height="${KV+PAD}" rx="7"/>
        <path class="mguide" d="M${KV/2} ${-PAD/2}V${KV+PAD/2}M${-PAD/2} ${KV/2}H${KV+PAD/2}"/>
        <g id="gfaint">${D.map(d => `<path class="sg" d="${d}"/>`).join('')}</g>
        <g id="gink"></g><g id="gflash"></g><g id="ghint"></g></svg>
      <canvas id="masu" aria-hidden="true"></canvas>
      <div class="tstamp" id="tstamp" hidden>${hanko()}</div></div>
    <div class="stroke-row" id="srow"><span class="kana">${n}</span><span>かいで かきましょう</span><span class="sdots" id="sdots">${'<i></i>'.repeat(n)}</span></div>
    ${words.length ? `<div class="kwords">${words.map(([w,e]) => `<button class="kw" data-w="${esc(w)}"><span class="emo">${e}</span><span class="kana">${kwHTML(w, k)}</span></button>`).join('')}</div>` : ''}
    ${PAIR[k] ? `<p class="pair">ひらがな <button class="pair-chip kana" id="pairBtn">${PAIR[k]}</button> と おなじ おとです</p>` : ''}
    <div class="nav-row tnav dock"><button class="btn round" id="tsay" aria-label="きく">${SPK}</button><button class="btn" id="twatch" aria-label="かきじゅんを みる">▶ かきじゅん</button><button class="btn" id="tclear">けします</button><button class="btn primary" id="tnext" hidden>つぎ ▶</button></div>`);
  $('#tp').onclick = () => go('trace', LIST[idx-1]);
  $('#tn').onclick = () => go('trace', LIST[idx+1]);
  if(PAIR[k]) $('#pairBtn').onclick = () => say(PAIR[k]);
  view.querySelectorAll('.kw').forEach(b => b.onclick = () => { say(b.dataset.w); bump(b); });
  $('#tsay').onclick = () => say(k);

  const svg = $('#msvg'), faint = [...svg.querySelectorAll('#gfaint path')], ink = $('#gink'), flash = $('#gflash'), hint = $('#ghint');
  // the expected strokes as point lists (0..1 of the KanjiVG box)
  const EXP = faint.map(p => { const L = p.getTotalLength(), pts = [];
    for(let i = 0; i < NPTS; i++){ const q = p.getPointAtLength(L * i / (NPTS-1)); pts.push([q.x / KV, q.y / KV]); } return pts; });
  let cur = 0, fails = 0, failsHere = 0, busy = false, done = false;

  const showHint = () => { if(done || !EXP[cur]){ hint.innerHTML = ''; return; }
    const a = EXP[cur][0], b = EXP[cur][Math.min(5, NPTS-1)], ang = Math.atan2(b[1]-a[1], b[0]-a[0]);
    const x = a[0]*KV, y = a[1]*KV, ax = x + Math.cos(ang)*13, ay = y + Math.sin(ang)*13;
    hint.innerHTML = `<path class="harrow" d="M${x} ${y}L${ax} ${ay}"/><path class="harrowh" d="M${ax} ${ay}l${Math.cos(ang+2.5)*5} ${Math.sin(ang+2.5)*5}M${ax} ${ay}l${Math.cos(ang-2.5)*5} ${Math.sin(ang-2.5)*5}"/>
      <circle class="hdot" cx="${x}" cy="${y}" r="5.5"/><text class="hnum" x="${x}" y="${y+2.6}">${cur+1}</text>`; };
  const dots = () => [...$('#sdots').children].forEach((el, i) => el.classList.toggle('on', i < cur));
  const drawStroke = (layer, i, cls, ms) => new Promise(res => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', D[i]); p.setAttribute('class', cls); layer.appendChild(p);
    const L = p.getTotalLength(); p.style.strokeDasharray = L; p.style.strokeDashoffset = reduce ? 0 : L;
    if(reduce || !ms) { p.style.strokeDashoffset = 0; return res(p); }
    const an = p.animate([{strokeDashoffset:L},{strokeDashoffset:0}], {duration:ms, easing:'ease-in-out', fill:'forwards'}); an.onfinish = () => res(p); });
  const watch = async () => { if(busy) return; busy = true; hint.innerHTML = ''; flash.innerHTML = '';
    for(let i = 0; i < D.length; i++){ if(!svg.isConnected) return;
      const p = await drawStroke(flash, i, 'sanim', 520 + i*0);
      const s0 = EXP[i][0]; flash.insertAdjacentHTML('beforeend', `<circle class="anum-bg" cx="${s0[0]*KV}" cy="${s0[1]*KV}" r="5"/><text class="anum" x="${s0[0]*KV}" y="${s0[1]*KV+2.4}">${i+1}</text>`);
      await new Promise(r => setTimeout(r, 160)); }
    await new Promise(r => setTimeout(r, 650)); if(!svg.isConnected) return;
    flash.innerHTML = ''; busy = false; showHint(); };
  const replayOne = async i => { flash.innerHTML = ''; await drawStroke(flash, i, 'sflash', 600); setTimeout(() => { if(flash.isConnected) flash.innerHTML = ''; }, 700); };

  // drawing on the overlay canvas
  const cv = $('#masu'), wrap = $('#mw');
  let size = 0, dpr = 1, unit = 1, ctx = cv.getContext('2d');
  let ro = null;
  const resizeCanvas = () => {
    if(!wrap || !wrap.isConnected){ if(ro) ro.disconnect(); else window.removeEventListener('resize', resizeCanvas); return; }
    size = Math.floor(wrap.getBoundingClientRect().width);
    dpr = devicePixelRatio || 1;
    cv.width = size*dpr; cv.height = size*dpr; cv.style.width = cv.style.height = size + 'px';
    ctx = cv.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0);
    unit = size / (KV + 2*PAD);
  };
  resizeCanvas();
  if(window.ResizeObserver){ ro = new ResizeObserver(resizeCanvas); ro.observe(wrap); }
  else { window.addEventListener('resize', resizeCanvas); }
  const toK = e => { const r = cv.getBoundingClientRect(); return [((e.clientX-r.left)/r.width*(KV+2*PAD) - PAD) / KV, ((e.clientY-r.top)/r.height*(KV+2*PAD) - PAD) / KV]; };
  let line = null;
  const paintLine = () => { ctx.clearRect(0,0,size,size); if(!line || line.length < 1) return;
    ctx.strokeStyle = '#1E2A45'; ctx.lineWidth = 6.5*unit; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); line.forEach((p, i) => { const x = (p[0]*KV + PAD)*unit, y = (p[1]*KV + PAD)*unit; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); };
  cv.onpointerdown = e => { if(done || busy) return; e.preventDefault(); try{ cv.setPointerCapture(e.pointerId); }catch(_){} line = [toK(e)]; paintLine(); };
  cv.onpointermove = e => { if(!line) return; line.push(toK(e)); paintLine(); };
  cv.onpointerup = cv.onpointercancel = () => { if(!line) return; const pts = line; line = null; judge(pts); };

  const judge = pts => {
    const len = pts.reduce((s, p, i) => i ? s + Math.hypot(p[0]-pts[i-1][0], p[1]-pts[i-1][1]) : 0, 0);
    if(len < .03){ ctx.clearRect(0,0,size,size); return; }            // a tap, not a stroke
    const u = resample(pts), dF = j => meanDist(u, EXP[j]), dR = j => meanDist(u, [...EXP[j]].reverse());
    const here = dF(cur);
    ctx.clearRect(0,0,size,size);
    if(here <= OK_DIST){
      drawStroke(ink, cur, 'sink', 160); cur++; failsHere = 0; dots(); sfx.tap();
      if(cur >= D.length) return finished();
      showHint(); return; }
    fails++; failsHere++; if(RS) RS.fails++;
    let msg = 'もう いちど かきましょう';
    if(dR(cur) <= OK_DIST) msg = 'むきが ちがいます';
    else if(EXP.some((_, j) => j > cur && dF(j) <= OK_DIST)) msg = 'じゅんばんが ちがいます';
    sfx.no(); shake(wrap); say(msg); replayOne(cur);
  };
  const finished = () => {
    done = true; hint.innerHTML = '';
    const first = !S.kana[k]; S.kana[k] = (S.kana[k]||0) + 1; save();
    $('#tstamp').hidden = false; sfx.win(); say('よく できました！'); confetti(); addHana(first ? 2 : 1); if(RS) RS.earned += first ? 2 : 1;
    const b = $('#tnext'); b.hidden = false; $('#tclear').hidden = true;
    if(RS){ const last = RS.j >= RS.chars.length-1; b.textContent = last ? 'できました！' : 'つぎ ▶';
      b.onclick = () => { if(last) return finishRow(); RS.j++; saveRowSpot(); go('trace', RS.chars[RS.j]); }; }
    else { b.textContent = idx < LIST.length-1 ? 'つぎ ▶' : 'おわり';
      b.onclick = () => idx < LIST.length-1 ? go('trace', LIST[idx+1]) : go('kana'); }
  };
  $('#tclear').onclick = () => { ink.innerHTML = ''; flash.innerHTML = ''; cur = 0; failsHere = 0; done = false; ctx.clearRect(0,0,size,size); dots(); showHint(); };
  $('#twatch').onclick = () => { say('かきじゅんを みましょう'); ink.innerHTML = ''; cur = 0; dots(); watch(); };

  if(firstTime && D.length){ say(!RS || RS.j === 0 ? ['かきじゅんを みましょう', k] : [k]); setTimeout(() => { if(svg.isConnected) watch(); }, reduce ? 0 : 900); }
  else { say(!RS || RS.j === 0 ? ['なぞって かきましょう', k] : k); showHint(); }
}

let stickerTab = 'stickers';
function stickers(tab){
  if(tab) stickerTab = tab;
  const isStamps = stickerTab === 'stamps';
  const nStickers = STICKERS.filter(s => S.stickers[s.id]).length;
  const nStamps = EKI_STAMPS.filter(st => JOURNEY[st.gi] && JOURNEY[st.gi].stops.every(stopDone)).length;
  h(`<h1 class="screen-title">${isStamps ? 'えきスタンプ' : 'シール'}</h1>
    <div class="seg" role="tablist">
      <button role="tab" class="seg-btn ${!isStamps?'on':''}" data-tab="stickers" aria-selected="${!isStamps}">シール (${nStickers}/${STICKERS.length})</button>
      <button role="tab" class="seg-btn ${isStamps?'on':''}" data-tab="stamps" aria-selected="${isStamps}">えきスタンプ (${nStamps}/${EKI_STAMPS.length})</button>
    </div>
    ${isStamps ? `
      <div class="stamp-grid">${EKI_STAMPS.map(st => {
        const done = JOURNEY[st.gi] && JOURNEY[st.gi].stops.every(stopDone);
        return `<button class="stamp-card ${done?'':'locked'}" data-st="${st.id}" aria-label="${st.kanji}">
          ${ekiStampSVG(st, done)}
          <span class="slabel kana">${st.kanji}</span>
          <span class="sdeco">${done ? st.deco : 'まだ'}</span>
        </button>`;
      }).join('')}</div>
    ` : `
      <div class="sgrid">${STICKERS.map(s => `<div class="sticker ${S.stickers[s.id]?'':'locked'}"><span class="emo" aria-hidden="true">${s.e}</span><small>${s.label}</small></div>`).join('')}</div>
    `}`);
  view.querySelectorAll('.seg-btn').forEach(b => b.onclick = () => { sfx.tap(); stickers(b.dataset.tab); });
  if(isStamps){
    view.querySelectorAll('.stamp-card').forEach(b => b.onclick = () => {
      const st = EKI_STAMPS.find(x => x.id === b.dataset.st);
      if(!st) return;
      const done = JOURNEY[st.gi] && JOURNEY[st.gi].stops.every(stopDone);
      if(done){ sfx.tap(); bump(b); toast(`<span class="emo">${st.icon}</span><span>${st.kanji}: ${st.deco}</span>`); say(st.name + 'に つきました！'); }
      else { sfx.no(); shake(b); toast(`<span>${st.name}の えきスタンプ（まだ いっていません）</span>`); }
    });
  }
  say(isStamps ? 'えきスタンプ' : 'シール');
}

/* ---------- our family's voice ----------
   Grown-ups can record any phrase or word in their own voice, and add their family's own phrases. A take is trimmed
   to the speech (with a little air), evened out to the app's loudness, saved as a small WAV on this device
   (IndexedDB "kidlingo", store "voices", key = the Japanese text) and played instead of the app voice while
   "Use our recordings" is on. Recordings travel in the progress file. Family phrases with a recording form the
   うちの ことば lesson (in おはなし) once there are 4. */
const FAM = {};                                          // text -> blob URL of the family's recording
const famOn = () => S.settings.family !== false;
const VDB = { db:null,
  open(){ return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('kidlingo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('voices'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async run(mode, fn){ const db = await this.open(); return new Promise(res => { const q = fn(db.transaction('voices', mode).objectStore('voices')); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); },
  get(k){ return this.run('readonly', st => st.get(k)); }, set(k, v){ return this.run('readwrite', st => st.put(v, k)); },
  del(k){ return this.run('readwrite', st => st.delete(k)); }, keys(){ return this.run('readonly', st => st.getAllKeys()); } };
async function loadFamily(){ try{ for(const k of (await VDB.keys()) || []){ const b = await VDB.get(k); if(b){ if(FAM[k]) URL.revokeObjectURL(FAM[k]); FAM[k] = URL.createObjectURL(b); } } }catch(e){} }
async function tidyTake(blob){
  const AC = window.AudioContext || window.webkitAudioContext, c = new AC();
  try{
    const raw = await blob.arrayBuffer(), buf = await new Promise((res, rej) => c.decodeAudioData(raw, res, rej));
    const sr = buf.sampleRate, x = buf.getChannelData(0), fr = Math.max(1, Math.round(sr * .02)), n = Math.floor(x.length / fr), rms = [];
    for(let f = 0; f < n; f++){ let q = 0; for(let i = f*fr; i < (f+1)*fr; i++) q += x[i]*x[i]; rms.push(Math.sqrt(q / fr)); }
    let top = 0; for(const v of rms) if(v > top) top = v;
    if(top < .01) return null;                                       // nothing heard
    const thr = top * .12; let a = rms.findIndex(v => v > thr), b = n - 1; while(b > a && rms[b] <= thr) b--;
    const from = Math.max(0, (a - 8) * fr), to = Math.min(x.length, (b + 12) * fr), seg = x.subarray(from, to);
    let pk = 0, ss = 0, nv = 0; for(const v of seg){ const m = Math.abs(v); if(m > pk) pk = m; if(m > .01){ ss += v*v; nv++; } }
    const gain = Math.min(.08 / Math.sqrt(ss / Math.max(1, nv)), .9 / Math.max(pk, 1e-6));
    const out = new DataView(new ArrayBuffer(44 + seg.length * 2)), W = (o, t) => { for(let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    W(0, 'RIFF'); out.setUint32(4, 36 + seg.length * 2, true); W(8, 'WAVE'); W(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
    out.setUint16(22, 1, true); out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    W(36, 'data'); out.setUint32(40, seg.length * 2, true);
    for(let i = 0; i < seg.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, seg[i] * gain)) * 32767, true);
    return new Blob([out], {type:'audio/wav'});
  } finally { try{ c.close(); }catch(e){} }
}
const famWords = () => (S.family || []).filter(f => FAM[f.k]).map(f => ({k:f.k, p:f.p || '🏡', en:f.en || '', t:'family', phrase:true}));
const famTopic = () => ({id:'family', kind:'phrase', name:'うちの ことば', icon:'🏡', hue:'--leaf', words:famWords()});
const famReady = () => famWords().length >= 4;

/* ---------- hear yourself ----------
   In phrase practice the child can record their try (up to 6 s) and hear it right away, then the model again. */
const MIC = '<span class="emo">🎤</span>', EAR = '<span class="emo">👂</span>';
let REC = null;
const canRecord = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
function stopRecorder(){ if(!REC) return; clearTimeout(REC.t); try{ if(REC.mr.state !== 'inactive') REC.mr.stop(); }catch(e){} }
/* o.max: longest take (ms); o.model: said again right after the child's own voice, so they hear the difference;
   o.onTake(ms): called after each take with its length. */
function bindRecorder(mic, me, o = {}){ let url = null; const out = new Audio();
  const play = then => { if(!url) return; try{ player.pause(); }catch(e){} out.onended = then ? () => { if(me.isConnected) setTimeout(then, GAP); } : null;
    out.src = url; out.play().catch(() => {}); bump(me); };
  me.onclick = () => play();
  mic.onclick = async () => {
    if(REC){ stopRecorder(); return; }
    try{ player.pause(); }catch(e){}
    let stream; try{ stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true}}); }catch(e){ sfx.no(); shake(mic); return; }
    if(!mic.isConnected){ stream.getTracks().forEach(t => t.stop()); return; }
    const chunks = [], mr = new MediaRecorder(stream), t0 = performance.now();
    REC = {mr, t:setTimeout(stopRecorder, o.max || 6000)}; mic.classList.add('on');
    mr.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); REC = null; mic.classList.remove('on');
      if(!mic.isConnected || !chunks.length) return;
      if(url) URL.revokeObjectURL(url); url = URL.createObjectURL(new Blob(chunks, {type:mr.mimeType || 'audio/mp4'}));
      me.hidden = false; play(o.model ? () => say(o.model) : null);
      if(o.onTake) o.onTake(performance.now() - t0); };
    mr.start(); sfx.tap();
  };
}
/* A はなまる for the first real try (≥ 0.8 s) at each word in a lesson: rewards having a go, not tapping. */
const recFor = (w, mic) => ({max:w.phrase ? 6000 : 4000, model:w.k, onTake:ms => {
  if(!L || ms < 800 || L.recd.has(w.k)) return; L.recd.add(w.k); addHana(1); sfx.ok(); floatHana(mic); }});
function floatHana(el){ if(!el || !el.isConnected) return; const r = el.getBoundingClientRect(), f = document.createElement('span');
  f.className = 'fhana'; f.innerHTML = hanamaru(44); f.style.left = (r.left + r.width / 2) + 'px'; f.style.top = r.top + 'px';
  document.body.appendChild(f); setTimeout(() => f.remove(), 1300); }
/* 🎤 + 👂 buttons (none where recording can't work, e.g. the file opened from disk) */
const micBtns = () => canRecord() ? `<button class="btn round mic" id="mic" aria-label="ろくおん">${MIC}</button><button class="btn round me" id="me" aria-label="じぶんの こえ" hidden>${EAR}</button>` : '';

/* ---------- grown-ups ---------- */
const famRow = (k, p, en, own) => `<div class="frow" data-k="${esc(k)}" data-own="${own ? 1 : ''}"><span class="emo">${esc(p || '💬')}</span><span class="ftext"><span class="kana">${esc(k)}</span><small>${esc(en || '')}</small></span>
  <span class="fctl">${FAM[k] ? '<span class="fok">✓ your voice</span><button class="small-btn" data-fa="play" aria-label="Play your recording">▶</button>' : ''}<button class="small-btn" data-fa="rec">${FAM[k] ? '🎤 Again' : '🎤 Record'}</button>${FAM[k] ? '<button class="small-btn danger" data-fa="del" aria-label="Delete the recording">✕</button>' : ''}${own ? '<button class="small-btn quiet" data-fa="remove">Remove</button>' : ''}</span></div>`;
let FREC = null;
function bindFamily(){
  const addBtn = $('#faAdd');
  addBtn.onclick = () => { const k = $('#faK').value.trim().replace(/\s+/g, ' '), p = $('#faP').value.trim(), en = $('#faE').value.trim();
    if(!k){ $('#faK').focus(); return; }
    S.family = S.family || []; if(S.family.some(f => f.k === k)){ toast('<span>Already in the list</span>'); return; }
    S.family.push({k, p, en}); save(); $('#faK').value = $('#faP').value = $('#faE').value = '';
    const list = $('#famList'); if(!list.querySelector('.frow')) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', famRow(k, p, en, true)); bindRow(list.lastElementChild); toast('<span>Added. Now record it 🎤</span>'); };
  view.querySelectorAll('.frow').forEach(bindRow);
}
function bindRow(row){
  const k = row.dataset.k, own = !!row.dataset.own, again = () => { const n = document.createElement('div');
    const f = (S.family || []).find(x => x.k === k), w = PHRASES.flatMap(t => t.words).find(x => x.k === k);
    n.innerHTML = famRow(k, f ? f.p : w && typeof w.p === 'string' ? w.p : '💬', f ? f.en : w ? w.en : '', own); const nr = n.firstChild; row.replaceWith(nr); bindRow(nr); };
  row.querySelectorAll('[data-fa]').forEach(b => b.onclick = async () => {
    const a = b.dataset.fa;
    if(a === 'play'){ const u = FAM[k]; if(u){ try{ player.pause(); }catch(e){} player.src = u; player.play().catch(() => {}); } return; }
    if(a === 'del'){ await VDB.del(k); if(FAM[k]) URL.revokeObjectURL(FAM[k]); delete FAM[k]; prepBackupVoices(); return again(); }
    if(a === 'remove'){ S.family = (S.family || []).filter(f => f.k !== k); save(); await VDB.del(k); delete FAM[k]; prepBackupVoices(); row.remove(); return; }
    if(a === 'rec'){
      if(FREC){ FREC.stop(); return; }
      if(!canRecord()){ toast('<span>Recording needs the https link</span>'); return; }
      let stream; try{ stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true}}); }catch(e){ toast('<span>Microphone not allowed</span>'); return; }
      const chunks = [], mr = new MediaRecorder(stream), t = setTimeout(() => mr.state !== 'inactive' && mr.stop(), 8000);
      FREC = mr; b.textContent = '■ Stop'; b.classList.add('rec-on');
      mr.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = async () => { clearTimeout(t); stream.getTracks().forEach(x => x.stop()); FREC = null;
        const wav = chunks.length ? await tidyTake(new Blob(chunks, {type:mr.mimeType || 'audio/mp4'})).catch(() => null) : null;
        if(!wav){ toast('<span>No voice heard. Try again, a little closer.</span>'); return again(); }
        await VDB.set(k, wav); if(FAM[k]) URL.revokeObjectURL(FAM[k]); FAM[k] = URL.createObjectURL(wav);
        prepBackupVoices(); again(); try{ player.pause(); }catch(e){} player.src = FAM[k]; player.play().catch(() => {}); };
      mr.start();
    }
  });
}
/* recordings for the progress file, read ahead so "Save" can open the share sheet straight from the tap */
let BKV = {};
async function prepBackupVoices(){ const out = {};
  try{ for(const k of (await VDB.keys()) || []){ const b = await VDB.get(k); if(b) out[k] = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); } }catch(e){}
  BKV = out; }

function modal(html){ const o = document.createElement('div'); o.className = 'overlay'; o.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`; document.body.appendChild(o); return o; }
function openGate(){
  const a = 11 + Math.floor(Math.random()*9), b = 3 + Math.floor(Math.random()*4);
  const o = modal(`<h2>For grown-ups</h2><p>Answer to open settings and progress.</p><label class="gate-q" for="gateIn">${a} × ${b} =</label>
    <input id="gateIn" inputmode="numeric" autocomplete="off"><p class="warn" id="gateErr" hidden>Not quite. Try again.</p>
    <div class="row"><button class="btn" id="gX">Cancel</button><button class="btn primary" id="gOK">Open</button></div>`);
  const inp = o.querySelector('#gateIn'); setTimeout(() => inp.focus(), 50);
  const ok = () => { if(parseInt(inp.value,10) === a*b){ o.remove(); go('parent'); } else { o.querySelector('#gateErr').hidden = false; inp.value = ''; inp.focus(); } };
  o.querySelector('#gOK').onclick = ok; inp.onkeydown = e => { if(e.key === 'Enter') ok(); };
  o.querySelector('#gX').onclick = () => o.remove();
  o.onclick = e => { if(e.target === o) o.remove(); };
}

function parent(){
  const learned = ALLW.filter(w => mastered(w.k)).length;
  const learnedP = ALLP.filter(w => mastered(w.k)).length;
  const topicRow = t => { const m = t.words.filter(w => mastered(w.k)).length; return `<div class="trow"><span class="emo">${t.icon}</span><span class="kana" style="font-size:18px">${t.name}</span><div class="bar-track"><div class="bar-fill" style="width:${m/t.words.length*100}%"></div></div><small>${m}/${t.words.length} · ${S.themes[t.id]||0} lessons</small></div>`; };
  const weak = [...ALLW, ...ALLP].filter(w => { const s = S.words[w.k]; return s && s.miss > 0 && s.streak < 2; }).sort((a,b) => S.words[b.k].miss - S.words[a.k].miss).slice(0,14);
  h(`<div class="parent">
    <h1>Grown-ups</h1>
    <p class="lede">${S.sync ? 'Progress is synced between your devices.' : 'Progress is saved in this browser on this device only.'}</p>
    <div class="stats">
      <div class="stat"><b>${S.hana}</b><span>Hanamaru</span></div>
      <div class="stat"><b>${streak()}</b><span>Day streak</span></div>
      <div class="stat"><b>${learned}<small style="font-size:16px;color:var(--muted)">/${ALLW.length}</small></b><span>Words learned</span></div>
      <div class="stat"><b>${learnedP}<small style="font-size:16px;color:var(--muted)">/${ALLP.length}</small></b><span>Phrases learned</span></div>
      <div class="stat"><b>${kanaDone()}<small style="font-size:16px;color:var(--muted)">/46</small></b><span>Hiragana traced</span></div>
      <div class="stat"><b>${kataDone()}<small style="font-size:16px;color:var(--muted)">/46</small></b><span>Katakana traced</span></div>
      <div class="stat"><b>${S.days.length}</b><span>Days practiced</span></div>
      <div class="stat"><b>${STOPS.filter(x => stopDone(x.id)).length}<small style="font-size:16px;color:var(--muted)">/${STOPS.length}</small></b><span>Journey stops</span></div>
    </div>
    <p class="note">A word counts as learned after 3 correct answers, with the last 2 in a row. Answers after using the hint button don’t count.</p>

    <h2>Word topics</h2>
    ${THEMES.map(topicRow).join('')}
    <h2>Phrase topics</h2>
    ${PHRASES.map(topicRow).join('')}${famWords().length ? topicRow(famTopic()) : ''}
    <h2>Sound topics (long sounds ー and small っ)</h2>
    ${SOUNDS.map(topicRow).join('')}

    <h2>Needs practice</h2>
    ${weak.length ? `<div class="chips">${weak.map(w => `<button class="chip kana" data-say="${w.k}">${w.k} <small>✕${S.words[w.k].miss}</small></button>`).join('')}</div><p class="note">Tap a word to hear it. Try using these at home this week.</p>`
      : `<p class="empty">Nothing yet. Words show up here after your child misses them in a game.</p>`}

    <h2>Our family's voice</h2>
    <p class="note">Record phrases in your own voice: your child then hears you instead of the app voice. Recordings stay on this device and travel in the progress file.</p>
    ${canRecord() ? '' : '<p class="empty">Recording needs the app opened from its https link (not a file on this computer).</p>'}
    <div class="set"><label for="setFam">Use our recordings</label><input type="checkbox" id="setFam" ${famOn()?'checked':''}></div>
    <h3 class="sub3">Our own phrases</h3>
    <p class="note">Add phrases your family really uses, then record each one. With 4 recorded, a うちの ことば 🏡 lesson appears in おはなし${famReady() ? ' (it is there now)' : ''}.</p>
    <div class="fam-add"><input id="faK" placeholder="Japanese, e.g. おかえりなさい" autocomplete="off"><input id="faP" placeholder="Picture: emoji 🏡" maxlength="8" autocomplete="off"><input id="faE" placeholder="Meaning in English" autocomplete="off"><button class="small-btn" id="faAdd">Add</button></div>
    <div class="fam-list" id="famList">${(S.family||[]).map(f => famRow(f.k, f.p, f.en, true)).join('') || '<p class="empty">No family phrases yet.</p>'}</div>
    <details><summary>Record the app's phrases in your voice</summary>${PHRASES.flatMap(t => t.words).map(w => famRow(w.k, typeof w.p === 'string' ? w.p : '💬', w.en, false)).join('')}</details>

    <h2>Word and phrase list</h2>
    <p class="note">Khmer meanings (after ·) are drafts: please check them and tell Claude any corrections before turning on Khmer hints.</p>
    <p class="note">Everything in the app with romaji and meaning, for any grown-up helping out. Your child sees only Japanese, pictures, and the meaning when they tap ? on a learning card.</p>
    ${ALL.map(t => `<details><summary>${t.icon} <span class="kana">${t.name}</span> <small class="note">${t.kind === 'phrase' ? 'phrases' : 'words'}</small></summary>${t.words.map(w => `<div class="phrase"><button class="chip" data-say="${w.k}" aria-label="Hear">▶</button><span><span class="kana">${w.k}</span> <span class="ro">${romaji(w.k)}</span></span><span class="en">${w.en}${KM[w.k] ? ` · <span class="km" lang="km">${KM[w.k]}</span>` : ''}</span></div>`).join('')}</details>`).join('')}

    <h2>Talk together</h2>
    <p class="note">The app teaches words. Hearing and using them with you is what turns them into speech. A few lines to use during the day:</p>
    ${THEMES.map(t => `<details><summary>${t.icon} <span class="kana">${t.name}</span></summary>${TALK[t.id].map(([jp,en]) => `<div class="phrase"><button class="chip" data-say="${jp}" aria-label="Hear">▶</button><span class="kana">${jp}</span><span class="en">${en}</span></div>`).join('')}</details>`).join('')}

    <h2>Settings</h2>
    <div class="set"><label for="setHint">Meaning hints for your child (behind ? on learning cards)</label><select id="setHint"><option value="en">English</option><option value="km">ខ្មែរ Khmer (draft, please check)</option></select></div>
    <div class="set"><label for="setTrain">Train on the journey</label><select id="setTrain">${TRAINS.map(t => `<option value="${t.id}">${t.emo} ${t.name} (${t.desc})</option>`).join('')}</select></div>
    <div class="set"><label for="setKana">Show hiragana under pictures</label><input type="checkbox" id="setKana" ${S.settings.kana?'checked':''}></div>
    <div class="set"><span>Voice speed (slow is a real slow recording, for learning pronunciation; your child has the same bar in every lesson)</span>${speedBar()}</div>
    <div class="set"><label for="setSfx">Sound effects</label><input type="checkbox" id="setSfx" ${S.settings.sfx?'checked':''}></div>
    <div class="set"><span>Voice: recorded Japanese audio, __VOICE_CREDIT__. Anything without a recording uses the device voice.</span><button class="small-btn" id="testV">Test voice</button></div>
    <div class="set sync"><span id="syncRow">${syncText()}</span>${!syncReady() ? '' : S.sync ? '<button class="small-btn" id="syncOff">Turn off</button>' :
      '<span class="bk"><button class="small-btn" id="syncOn">Turn on</button><input id="syncCode" placeholder="or type a code" autocomplete="off" autocapitalize="characters" maxlength="16"><button class="small-btn" id="syncJoin">Join</button></span>'}</div>
    <div class="set"><span>Progress file: move progress to another device, or keep a copy</span><span class="bk"><button class="small-btn" id="bkSave">Save</button><label class="small-btn">Load<input type="file" id="bkLoad" accept=".json,application/json" hidden></label></span></div>
    <div class="set"><span id="offRow">${offlineText()}</span></div>
    <div class="set"><span>Stroke order: KanjiVG (kanjivg.tagaini.net), © Ulrich Apel, CC BY-SA 3.0.</span></div>
    <div class="set"><span>Reset all progress</span><button class="small-btn danger" id="reset">Reset</button></div>
  </div>`);
  view.querySelectorAll('[data-say]').forEach(b => b.onclick = () => say(b.dataset.say));
  $('#setKana').onchange = e => { S.settings.kana = e.target.checked; save(); };
  const sh = $('#setHint'); sh.value = S.settings.hint || 'en'; sh.onchange = () => { S.settings.hint = sh.value; save(); };
  const str = $('#setTrain'); if(str){ str.value = S.settings.train || 'local'; str.onchange = () => { S.settings.train = str.value; save(); trainHorn(curTrain().sound); }; }
  $('#setFam').onchange = e => { S.settings.family = e.target.checked; save(); };
  bindFamily(); prepBackupVoices(); bindSync();
  $('#setSfx').onchange = e => { S.settings.sfx = e.target.checked; save(); sfx.ok(); };
  $('#testV').onclick = () => say('こんにちは！ いっしょに にほんごを べんきょう しましょう。');
  /* backup: progress is per device, so a file moves it (share sheet on iPhone/iPad, a download elsewhere) */
  const dl = f => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); };
  $('#bkSave').onclick = () => { const f = new File([JSON.stringify({app:'kidlingo', v:1, at:new Date().toISOString(), state:S, voices:BKV})], `kidlingo-progress-${fmt(new Date())}.json`, {type:'application/json'});
    if(navigator.canShare && navigator.canShare({files:[f]})) navigator.share({files:[f], title:'Kidlingo progress'}).catch(e => { if(!e || e.name !== 'AbortError') dl(f); }); else dl(f); };
  $('#bkLoad').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if(!f) return; let d = null; try{ d = JSON.parse(await f.text()); }catch(_){}
    if(!d || d.app !== 'kidlingo' || !d.state){ toast('<span>That isn’t a Kidlingo progress file</span>'); return; }
    const when = new Date(d.at).toLocaleDateString(undefined, {day:'numeric', month:'short', year:'numeric'});
    const o = modal(`<h2>Load progress?</h2><p>This replaces the progress on this device with the file from ${when}.</p><div class="row"><button class="btn" id="bkNo">Cancel</button><button class="btn primary" id="bkYes">Load</button></div>`);
    o.querySelector('#bkNo').onclick = () => o.remove();
    o.querySelector('#bkYes').onclick = async () => { o.remove();
      const st = d.state || {};
      S = {
        ...fresh(),
        ...st,
        days: Array.isArray(st.days) ? st.days : [],
        words: typeof st.words === 'object' && st.words !== null ? st.words : {},
        kana: typeof st.kana === 'object' && st.kana !== null ? st.kana : {},
        themes: typeof st.themes === 'object' && st.themes !== null ? st.themes : {},
        stickers: typeof st.stickers === 'object' && st.stickers !== null ? st.stickers : {},
        stars: typeof st.stars === 'object' && st.stars !== null ? st.stars : {},
        settings: Object.assign({...DEF_SET}, st.settings || {})
      };
      save();
      for(const [k, u] of Object.entries(d.voices || {})){ try{ await VDB.set(k, await (await fetch(u)).blob()); }catch(e){} }
      await loadFamily(); go('parent'); toast('<span>Progress loaded</span>'); }; };
  $('#soundInfo') && ($('#soundInfo').onclick = soundHelp);
  let armed = false;
  $('#reset').onclick = e => { const b = e.currentTarget;
    if(!armed){ armed = true; b.textContent = 'Tap again to erase everything'; setTimeout(() => { armed = false; if(b.isConnected) b.textContent = 'Reset'; }, 4000); return; }
    const keep = S.settings; S = fresh(); S.settings = keep; save(); go('parent'); toast('<span>Progress reset</span>'); };
}

/* ---------- sync between devices (2026-10-13, Nick: "progress that syncs between iPhone and iPad") ----------
   A grown-up turns it on in parent mode and gets a family code (XXXX-XXXX-XXXX); typing it on the other device joins.
   Only progress travels (days, words, kana, topics, stars, stickers, はなまる, review day): never recordings, family
   phrases or settings. Supabase project kidlingo-sync: table kl_sync behind two functions, kl_get(code) / kl_put(code,
   data); the table itself is closed to the public key. Merging never loses progress: the larger count wins per word or
   topic, lists are joined, and はなまる are counted per device (S.hanaDev) so nothing is counted twice. */
const SYNC = {url:'https://vabztuowsvvkiczhkzwv.supabase.co', key:'sb_publishable_bicU5yXeGretbk3bLaGiVw_cVRcX6hP'};   // public key: can only call kl_get / kl_put
const DEV = (() => { try{ let d = localStorage.getItem('kidlingo.dev'); if(!d){ d = Math.random().toString(36).slice(2, 10); localStorage.setItem('kidlingo.dev', d); } return d; }catch(e){ return 'dev'; } })();
const syncReady = () => !!(SYNC.url && SYNC.key);
const CODE_ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newCode = () => { const r = crypto.getRandomValues(new Uint8Array(12)); return [0, 4, 8].map(i => [...r.slice(i, i + 4)].map(b => CODE_ABC[b % 31]).join('')).join('-'); };
const cleanCode = c => (c || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^(.{4})(.{4})(.{4})$/, '$1-$2-$3');
const sumHana = m => Object.values(m || {}).reduce((a, b) => a + (+b || 0), 0);
const syncPart = st => ({days:st.days, words:st.words, kana:st.kana, themes:st.themes, stickers:st.stickers, stars:st.stars, hanaDev:st.hanaDev || {}, reviewed:st.reviewed || ''});
function mergeInto(st, r){
  if(!r) return;
  st.days = [...new Set([...(st.days || []), ...(r.days || [])])].sort();
  for(const [k, w] of Object.entries(r.words || {})){ const m = st.words[k];
    if(!m || (w.ok + w.miss) > (m.ok + m.miss) || ((w.ok + w.miss) === (m.ok + m.miss) && (w.d || 0) > (m.d || 0))) st.words[k] = w; }
  for(const [k, v] of Object.entries(r.kana || {})) if(v) st.kana[k] = st.kana[k] || v;
  for(const [k, v] of Object.entries(r.themes || {})) st.themes[k] = Math.max(st.themes[k] || 0, v || 0);
  for(const [k, v] of Object.entries(r.stars || {})) st.stars[k] = Math.max(st.stars[k] || 0, v || 0);
  for(const [k, v] of Object.entries(r.stickers || {})) st.stickers[k] = st.stickers[k] && st.stickers[k] < v ? st.stickers[k] : v;
  st.hanaDev = st.hanaDev || {};
  for(const [k, v] of Object.entries(r.hanaDev || {})) st.hanaDev[k] = Math.max(st.hanaDev[k] || 0, v || 0);
  st.hana = sumHana(st.hanaDev);
  if((r.reviewed || '') > (st.reviewed || '')) st.reviewed = r.reviewed;
}
async function rpc(fn, body){
  const r = await fetch(`${SYNC.url}/rest/v1/rpc/${fn}`, {method:'POST', keepalive:true, headers:{'Content-Type':'application/json', apikey:SYNC.key, Authorization:`Bearer ${SYNC.key}`}, body:JSON.stringify(body)});
  if(!r.ok) throw new Error('sync ' + r.status); const t = await r.text(); return t ? JSON.parse(t) : null;
}
let syncBusy = false, syncAgain = false, syncT = null;
syncSoon = () => { if(!S.sync || !syncReady()) return; clearTimeout(syncT); syncT = setTimeout(syncNow, 4000); };
async function syncNow(){
  if(!S.sync || !syncReady() || !navigator.onLine) return;
  if(syncBusy){ syncAgain = true; return; } syncBusy = true;
  try{
    const before = JSON.stringify(syncPart(S));
    mergeInto(S, await rpc('kl_get', {code:S.sync}));
    await rpc('kl_put', {code:S.sync, data:syncPart(S)});
    S.syncAt = new Date().toISOString(); try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){}
    if(JSON.stringify(syncPart(S)) !== before){ updateBar(); if(current === 'home') home(); }
    const row = $('#syncRow'); if(row) row.innerHTML = syncText();
  }catch(e){ const row = $('#syncRow'); if(row) row.innerHTML = syncText('Could not reach the sync service; trying again later.'); }
  syncBusy = false; if(syncAgain){ syncAgain = false; syncSoon(); }
}
/* turning it on (new code) or joining (existing code): this device's はなまる count only what the family total lacks */
async function syncStart(code, join){
  const prev = S.sync; S.sync = code;
  try{
    const r = join ? await rpc('kl_get', {code}) : null;
    if(join && !r){ S.sync = prev; toast('<span>No family with that code</span>'); return false; }
    const total = sumHana(r && r.hanaDev);
    S.hanaDev = Object.assign({}, r && r.hanaDev); S.hanaDev[DEV] = Math.max(S.hanaDev[DEV] || 0, S.hana - total);
    mergeInto(S, r); save(); await syncNow(); return true;
  }catch(e){ S.sync = prev; toast('<span>Could not reach the sync service</span>'); return false; }
}
function syncText(err){
  if(!syncReady()) return 'Sync between devices is not set up yet.';
  if(!S.sync) return 'Keep progress the same on iPhone and iPad: turn on sync here, then type the family code on the other device.';
  const ago = S.syncAt ? Math.round((Date.now() - new Date(S.syncAt)) / 60000) : null;
  return `Family code <b class="code">${S.sync}</b> · ${err || (ago === null ? 'not synced yet' : ago < 1 ? 'synced just now' : `synced ${ago} min ago`)}`;
}
function bindSync(){
  const on = $('#syncOn'), join = $('#syncJoin'), off = $('#syncOff');
  if(on) on.onclick = async () => { on.disabled = true; if(await syncStart(newCode(), false)){ go('parent'); toast('<span>Sync is on</span>'); } else on.disabled = false; };
  if(join) join.onclick = async () => { const c = cleanCode($('#syncCode').value); if(c.length !== 14){ toast('<span>The code has 12 letters and numbers</span>'); return; }
    join.disabled = true; if(await syncStart(c, true)){ go('parent'); toast('<span>Joined: progress synced</span>'); } else join.disabled = false; };
  if(off) off.onclick = () => { S.sync = null; S.syncAt = null; save(); go('parent'); toast('<span>Sync is off on this device</span>'); };
}
addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden'){ clearTimeout(syncT); syncNow(); } else syncSoon(); });
addEventListener('online', syncSoon);
setTimeout(syncNow, 1200);

/* ---------- boot ---------- */
loadFamily();
$('#hmSlot').innerHTML = hanamaru(30);
$('#homeBtn').onclick = () => { sfx.tap(); go(up()); };
$('#lockBtn').onclick = openGate;
/* the speed bar: one handler for every bar on the page; moving it replays the last word at the new speed */
view.addEventListener('input', e => { if(!e.target.classList.contains('spd')) return;
  S.settings.speed = +e.target.value; save(); sfx.tap(); if(lastSaid) say(lastSaid); else say('こんにちは'); });
$('#soundWarn').onclick = soundHelp;
go('home');
/* offline: sw.js keeps a copy of the app (and its fonts) on the device after the first visit */
if('serviceWorker' in navigator && /^https?:$/.test(location.protocol)){
  navigator.serviceWorker.addEventListener('message', e => { if(e.data && e.data.type === 'clips'){ OFFLINE = {...OFFLINE, ...e.data}; const el = $('#offRow'); if(el) el.textContent = offlineText(); } });
  try{ navigator.storage && navigator.storage.persist && navigator.storage.persist(); }catch(e){}   // ask the browser not to clear saved clips
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(reg => { OFFLINE.on = true;
    warmTexts(SPOKEN_EXTRA);   // the coach's instructions and praise come up on every screen
    const urls = [...new Set(Object.values(CLIPS).filter(u => !u.startsWith('data:')))]; OFFLINE.total = urls.length;
    if(reg.active && urls.length) reg.active.postMessage({type:'save-clips', urls}); }).catch(() => {});
}
function offlineText(){ const o = OFFLINE; if(!o.on) return 'Offline copy: not available in this browser.';
  return o.total && o.done >= o.total ? `Ready offline · all ${o.total} voice clips saved on this device` : `Saving voice clips for offline… ${o.total ? Math.round(o.done / o.total * 100) : 0}%`; }
