const STANDALONE=typeof window.claude==="undefined"; // Claude の外で開いている
if(STANDALONE)window.claude={use:()=>Promise.resolve(null)};
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const key=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=k=>{const [y,m,d]=k.split('-').map(Number);return new Date(y,m-1,d)};
const today=()=>key(new Date());
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const WD='日月火水木金土';
const fmt=k=>{const d=parse(k);return (d.getMonth()+1)+'/'+d.getDate()+'（'+WD[d.getDay()]+'）'};
const hm=()=>{const n=new Date();return n.getHours()+':'+pad(n.getMinutes())};

/* ---- 保存 ----
   最初はこの端末に保存する。Claude で開いていてクラウドが使えるときは、
   クラウドの内容をすべて受け取ってから保存先を切り替える。 */
const local=createLocalStore(()=>localStorage);
const loaded=local.load();
let S=loaded.data,store=local;
let early=STANDALONE?null:{}; // クラウドに切り替わる前に書いたもの（切り替え後にクラウドへ送る）
let onlyHere=null; // この端末だけにあって、クラウドにはない記録
const DRAFT='yutaka-draft'; // クラウドへの保存が終わる前に閉じたときのための、日記の控え
const draft={
  set(day,obj){try{localStorage.setItem(DRAFT,JSON.stringify({day,obj}))}catch(e){}},
  get(){try{const d=JSON.parse(localStorage.getItem(DRAFT));return d&&isDate(d.day)&&isObj(d.obj)?d:null}catch(e){return null}},
  clear(){try{localStorage.removeItem(DRAFT)}catch(e){}}
};
let storeText='',saveFailed=false;
function setStore(t){storeText=t;$('storeMsg').textContent=t}
const LOCAL_MSG='いまは、この端末のブラウザの中に保存しています。'+(STANDALONE?'長く開かないと消えることがあるので、ホーム画面への追加と、ときどきのバックアップがおすすめです。':'');

// 1件を保存する。失敗したら理由の文、成功したら null を返す
function write(kind,id,obj){
  if(obj===null)delete S[kind][id];else S[kind][id]=obj;
  if(early)early[kind+'/'+id]={kind,id,obj};
  return store.save(kind,id,obj,S);
}
function put(kind,id,obj){
  const p=write(kind,id,obj);render();
  return p.then(err=>{
    if(err){$('storeMsg').textContent='保存できませんでした。'+err;toast('保存できませんでした。'+err)}
    else if(saveFailed)$('storeMsg').textContent=storeText;
    saveFailed=!!err;
    return err;
  });
}
setStore(loaded.error||LOCAL_MSG);
// 別のタブで書いた内容を取り込み、古い内容で上書きしないようにする
addEventListener('storage',e=>{if(e.key===LOCAL_KEY&&e.newValue&&store===local){S=local.load().data;render()}});
if(STANDALONE){try{navigator.storage.persist().catch(()=>{})}catch(e){}} // 自動で消されにくくするよう、ブラウザに頼む
else connectCloud();

async function connectCloud(){
  let uid=null,db=null;
  try{const [d,u]=await Promise.all([claude.use('db'),claude.use('user')]);db=d;uid=u&&await u.id()}catch(e){}
  if(!db||!uid){early=null;return}
  const cloud=createCloudStore(db,uid),got={};
  const slow=setTimeout(()=>setStore('クラウドの読み込みに時間がかかっています。いまは、この端末の中に保存しています。'),10000);
  cloud.watch((kind,data)=>{
    if(store===cloud){S[kind]=data;render();return}
    got[kind]=data; // 全部そろうまで、画面にも端末にも混ぜない
    if(KINDS.every(k=>got[k])){clearTimeout(slow);switchTo(cloud,got)}
  },()=>{if(store!==cloud){clearTimeout(slow);setStore('クラウドを読み込めませんでした。いまは、この端末の中に保存しています。')}});
}
async function switchTo(cloud,data){
  const mine=S,wrote=Object.values(early||{}),d=draft.get(),ta=$('diaryText');
  if(d)wrote.unshift({kind:'diary',id:d.day,obj:d.obj});
  if(ta.dataset.dirty){ // いま書いている途中の文も、クラウドの今日の日記と合わせる
    clearTimeout(saveT);delete ta.dataset.dirty;
    if(ta.value.trim())wrote.push({kind:'diary',id:day,obj:{...(mine.diary[day]||{}),text:ta.value.trim(),at:Date.now()}});
  }
  S=data;store=cloud;early=null;
  const send={};
  wrote.forEach(({kind,id,obj})=>{
    const m=mergeEarly(kind,S[kind][id],obj);
    if(m===undefined)return;
    if(m===null)delete S[kind][id];else S[kind][id]=m;
    send[kind+'/'+id]={kind,id,obj:m};
  });
  setStore('あなた専用の場所（クラウド）に保存しています。ほかの人からは見えません。同じアカウントなら、ほかの端末でも同じ内容が見られます。');
  $('undoRestore').hidden=!readBefore();
  render();
  const list=Object.values(send),r=await cloud.saveAll(list);
  if(r.error)toast((list.length-r.ok)+'件をクラウドに保存できませんでした。'+r.error);else draft.clear();
  // この端末だけにある以前の記録は、自動では混ぜずに知らせる
  onlyHere={diary:{},wishes:{}};
  for(const k of ['diary','wishes'])for(const id in mine[k])if(!S[k][id])onlyHere[k][id]=mine[k][id];
  $('importBtn').hidden=!(Object.keys(onlyHere.diary).length+Object.keys(onlyHere.wishes).length);
}
/* ---- 表示 ---- */
const wishArr=()=>Object.entries(S.wishes).map(([id,w])=>({id,...w})).sort((a,b)=>(!!a.done-!!b.done)||((a.created||0)-(b.created||0)));
const prefs=()=>S.settings.prefs||{};
const goal=()=>{const g=prefs().goal;return g===undefined||g===null||g===''?100:+g};
const check='<svg viewBox="0 0 24 24" fill="none" stroke="#2c3658" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const TIPS={1:'今日はゆっくりする日。何もしなくて大丈夫です。',2:'いつもどおりで大丈夫です。',3:'余裕があれば、やりたいことを眺めてみるのもいいかもしれません。'};
const EX=['オーロラを見る','一人旅をする','親に手紙を書く','楽器をひとつ弾けるようにする','星空の下でキャンプ','好きな作家に会いに行く','朝日を見に行く','行ったことのない町を歩く'];
let day=today(); // 画面に表示している日
let wishFilter='todo',lastMemory='',openWish=new Set();

function showDate(){const n=parse(day);$('today').textContent=n.getFullYear()+'年'+(n.getMonth()+1)+'月'+n.getDate()+'日（'+WD[n.getDay()]+'）'}
function applyPrefs(){
  const p=prefs(),r=document.documentElement;
  ['bigtext','calm','still','simple'].forEach(k=>{r.classList.toggle(k,!!p[k]);const b=document.querySelector('[data-p='+k+']');if(b){b.setAttribute('aria-checked',!!p[k]);b.querySelector('span').textContent=p[k]?'オン':'オフ'}});
  const t=p.theme||'light';r.classList.toggle('th-light',t==='light');r.classList.toggle('th-dark',t==='dark');
  $('themeSeg').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===t));
  if(document.activeElement!==$('goalIn'))$('goalIn').value=goal();
}

function render(){
  applyPrefs();
  const t=day,ws=wishArr(),doneW=ws.filter(w=>w.done).length,todo=ws.length-doneW,ym=t.slice(0,7);
  const written=Object.keys(S.diary).filter(k=>S.diary[k]&&S.diary[k].text);
  $('sMonth').innerHTML=written.filter(k=>k.startsWith(ym)).length+'<small>日</small>';
  $('sTotal').innerHTML=written.length+'<small>日</small>';
  $('sWish').innerHTML=doneW+'<small>個</small>';
  // 元気
  const en=(S.diary[t]&&S.diary[t].energy)||0;
  $('energy').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.e===en));
  $('energyTip').textContent=TIPS[en]||'';
  document.documentElement.classList.toggle('rest',en===1);
  // 日記
  const ta=$('diaryText');
  const saved=(S.diary[t]&&S.diary[t].text)||'';
  if(!ta.dataset.dirty&&!diarySaving&&ta.value.trim()!==saved.trim())ta.value=saved;
  grow();
  $('diaryLen').textContent=ta.value.length?ta.value.length+'文字':'';
  if(!ta.dataset.dirty&&!diarySaving)showSaved();
  const ks=written.filter(k=>k!==t).sort().reverse();
  $('entries').innerHTML=ks.length?ks.slice(0,30).map(k=>'<li><time>'+fmt(k)+'</time><span>'+esc(S.diary[k].text)+'</span></li>').join(''):'<li style="display:block;border:0" class="empty">書いた日記が、ここに新しい順で並びます。</li>';
  $('randomBtn').hidden=!ks.length;
  // 次に叶えたいこと
  const nx=ws.filter(w=>!w.done);
  $('nextWish').innerHTML=nx.length?'<p class="hand" style="font-size:1.2rem;margin:.25rem 0">'+esc(nx[0].text)+'</p>'+(nx[0].step?'<p class="muted" style="margin:0 0 .5rem">最初の一歩：'+esc(nx[0].step)+'</p>':'')+'<a href="#wishes" class="muted">やりたいことを見る</a>':'<p class="empty" style="margin:0">思いついたら、<a href="#wishes">やりたいこと</a>に書いておけます。</p>';
  // やりたいこと
  const g=goal();
  $('goalLine').textContent=g>0?'叶えた '+doneW+'個 ／ 目標 '+g+'個':'叶えた '+doneW+'個';
  $('progWrap').hidden=!(g>0);
  $('wishBar').style.width=(g>0?Math.min(100,doneW/g*100):0)+'%';
  $('wishChips').innerHTML=EX.filter(n=>!ws.some(w=>w.text===n)).map(n=>'<button type="button" data-aw="'+esc(n)+'">'+esc(n)+'</button>').join('')||'<span class="muted">例はすべて追加されています。</span>';
  const sb=$('wishSeg').querySelectorAll('button');
  sb[0].textContent='まだ（'+todo+'）';sb[1].textContent='叶えた（'+doneW+'）';
  sb.forEach(b=>b.setAttribute('aria-pressed',b.dataset.f===wishFilter));
  $('wishHead').textContent=wishFilter==='done'?'叶えたことです。丸を押すと「まだ」に戻ります。':'丸を押すと「叶えた」に移ります。項目を押すと、最初の一歩を書いたり削除したりできます。';
  const wl=$('wishList');
  if(!(wl.contains(document.activeElement)&&document.activeElement.tagName==='INPUT')){
    const fl=ws.filter(w=>(wishFilter==='done')===!!w.done);
    if(wishFilter==='done')fl.sort((a,b)=>(b.doneAt||'').localeCompare(a.doneAt||''));
    wl.innerHTML=fl.length?fl.map(w=>'<div class="wish"><button class="chk'+(w.done?' on':'')+'" data-w="'+esc(w.id)+'" aria-pressed="'+!!w.done+'" aria-label="'+esc(w.text)+(w.done?'を「まだ」に戻す':'を叶えた')+'">'+check+'</button><details data-open="'+esc(w.id)+'"'+(openWish.has(w.id)?' open':'')+'><summary><span>'+esc(w.text)+(w.done&&w.doneAt?'<span class="when">'+esc(w.doneAt.replace(/-/g,'/'))+' に叶えた</span>':'')+(w.step&&!w.done?'<span class="step" style="display:block">一歩：'+esc(w.step)+'</span>':'')+'</span><i>くわしく</i></summary><div class="wbody"><input data-step="'+esc(w.id)+'" value="'+esc(w.step||'')+'" placeholder="最初の小さな一歩（例：調べる日を決める）" maxlength="60" aria-label="最初の小さな一歩"><button class="del" data-wd="'+esc(w.id)+'">この項目を削除</button></div></details></div>').join(''):'<p class="empty">'+(wishFilter==='done'?'叶えたことは、ここに並びます。':ws.length?'「まだ」の項目はありません。':'大きくても小さくても大丈夫。思いついたときに書いておきましょう。')+'</p>';
  }
  // 人生
  const st=S.settings.me;
  if(st&&st.birth){if(document.activeElement!==$('birth'))$('birth').value=st.birth;if(document.activeElement!==$('years'))$('years').value=st.years||90}
  renderMeters();
}

/* ---- 人生メーター ---- */
const moonSvg='<svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3.8a8.4 8.4 0 1 0 5.3 13.9A7 7 0 0 1 15 3.8z" fill="#fff1cf" fill-opacity=".35" stroke="#ffe3a6" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const starSvg='<svg class="mstar" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 1.5l2.6 15.4L38.5 20l-15.9 3.1L20 38.5l-2.6-15.4L1.5 20l15.9-3.1z" fill="#fff7e0"/><path d="M20 10l1.2 8.8L30 20l-8.8 1.2L20 30l-1.2-8.8L10 20l8.8-1.2z" fill="#fff" transform="rotate(45 20 20)" opacity=".8"/><circle cx="20" cy="20" r="3.6" fill="#fff"/></svg>';
function ageOf(b,now){let a=now.getFullYear()-b.getFullYear();if(now.getMonth()<b.getMonth()||(now.getMonth()===b.getMonth()&&now.getDate()<b.getDate()))a--;return a}
function meterData(){
  const st=S.settings.me;if(!st||!st.birth)return null;
  const b=parse(st.birth),now=new Date(),Y=Math.max(50,Math.min(110,+st.years||90));
  if(b>now)return null;
  const exact=(now-b)/(365.2425*864e5),age=ageOf(b,now),p=Math.max(0,Math.min(100,exact/Y*100));
  return {Y,age,p,pct:Math.round(p)};
}
function fillMeter(el,d){
  const pp=d?(94-d.p*.88).toFixed(2)+'%':'50%';
  el.style.setProperty('--pp',pp);
  el.setAttribute('role','img');
  el.setAttribute('aria-label',d?'人生メーター。0歳から'+d.Y+'歳までのうち、いま'+d.age+'歳、'+d.pct+'パーセントの位置です。':'人生メーター。誕生日がまだ入力されていません。');
  el.innerHTML='<div class="cap"><div class="sky">'+(d?'<div class="lived"></div><div class="mline">'+starSvg+'</div>':'<div class="mempty">誕生日を入れると、いまの位置に星が灯ります</div>')+'</div>'+(d?'<span class="mtip"></span>':'')+'</div>'+(d?'<div class="mpct"><b>'+d.pct+'<small>%</small></b><span>'+d.age+'/'+d.Y+'歳</span></div><div class="mnow"><span>現在</span><b>'+d.age+'<small>歳</small></b></div>':'');
}
function renderMeters(){
  const d=meterData();
  fillMeter($('meterL'),d);
  $('lifeStat').textContent=d?'いま'+d.age+'歳。'+d.Y+'歳までのうち、'+d.pct+'%の時間を過ごしてきました。':'';
}

/* ---- お知らせと取り消し ---- */
let undo=null,toastT=0;
function toast(msg,u){undo=u||null;$('toastMsg').textContent=msg;$('undoBtn').hidden=!u;$('toast').hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>{$('toast').hidden=true;undo=null},7000)}
$('undoBtn').onclick=()=>{if(undo){put(undo.kind,undo.id,undo.obj);undo=null}$('toast').hidden=true};

/* ---- 日記（自動保存） ---- */
let saveT=0;
// 書きかけの日記をすぐ保存する
function flushDiary(){clearTimeout(saveT);if($('diaryText').dataset.dirty)return saveDiary()}
// 開いたまま日付が変わったら、書きかけを元の日に保存してから新しい日に切り替える
function checkDay(){
  if(today()===day)return;
  flushDiary();
  day=today();$('diaryText').value='';delete $('diaryText').dataset.dirty;$('diaryMsg').textContent='';diaryFailed=false;diarySavedAt='';
  showDate();render();$('diaryText').value=(S.diary[day]&&S.diary[day].text)||'';grow();
}
document.addEventListener('visibilitychange',()=>{document.hidden?flushDiary():checkDay()});
addEventListener('pagehide',flushDiary);
setInterval(()=>{if(document.activeElement!==$('diaryText'))checkDay()},60000);
function grow(){const ta=$('diaryText');ta.style.height='auto';ta.style.height=Math.max(ta.scrollHeight+2,56)+'px'}
let diarySaving=0,diaryFailed=false,diarySavedAt='';
function showSaved(){$('diaryMsg').innerHTML=S.diary[day]&&S.diary[day].text?'<b>✓ 保存済み'+(diarySavedAt?'（'+diarySavedAt+'）':'')+'</b>':''}
async function saveDiary(){
  const ta=$('diaryText'),v=ta.value.trim(),t=day,cur=S.diary[t]||{};
  delete ta.dataset.dirty;
  if((cur.text||'')===v&&!diaryFailed){render();return}
  const obj=(!v&&!cur.energy)?null:{...cur,text:v.slice(0,5000),at:Date.now()};
  diarySaving++;
  $('diaryMsg').textContent='保存しています…';
  if(store.name==='cloud'&&obj)draft.set(t,obj);
  const err=await put('diary',t,obj);
  diarySaving--;
  if(!err&&store.name==='cloud'&&!diarySaving)draft.clear();
  if(t!==day)return;
  diaryFailed=!!err;
  if(err){ta.dataset.dirty='1';$('diaryMsg').textContent='保存できていません。書いた内容は、画面を閉じると消えることがあります。'}
  else{diarySavedAt=hm();if(!ta.dataset.dirty&&!diarySaving)showSaved()}
}
$('diaryText').addEventListener('input',e=>{e.target.dataset.dirty='1';grow();$('diaryMsg').textContent='書いています…';$('diaryLen').textContent=e.target.value.length?e.target.value.length+'文字':'';clearTimeout(saveT);saveT=setTimeout(saveDiary,900)});
$('diaryText').addEventListener('blur',flushDiary);
$('randomBtn').onclick=()=>{
  const ks=Object.keys(S.diary).filter(k=>k!==day&&S.diary[k]&&S.diary[k].text);if(!ks.length)return;
  lastMemory=ks[Math.floor(Math.random()*ks.length)];
  $('memory').innerHTML='<div class="muted">'+esc(fmt(lastMemory))+' のあなた</div><div class="hand" style="font-size:1.15rem">'+esc(S.diary[lastMemory].text)+'</div>';
};
$('energy').onclick=e=>{const b=e.target.closest('button');if(!b)return;checkDay();const t=day,cur=S.diary[t]||{},v=+b.dataset.e;put('diary',t,{...cur,energy:cur.energy===v?0:v,text:cur.text||''})};

/* ---- やりたいこと ---- */
const addWish=n=>{n=n.trim();if(!n)return;put('wishes',uid(),{text:n.slice(0,60),done:false,step:'',created:Date.now()});toast('「'+n+'」を追加しました')};
$('wishForm').onsubmit=e=>{e.preventDefault();addWish($('wishIn').value);$('wishIn').value=''};
$('wishSeg').onclick=e=>{const b=e.target.closest('button');if(!b)return;wishFilter=b.dataset.f;render()};
$('wishList').addEventListener('toggle',e=>{const d=e.target;if(d.dataset&&d.dataset.open)d.open?openWish.add(d.dataset.open):openWish.delete(d.dataset.open)},true);
$('wishList').addEventListener('change',e=>{const id=e.target.dataset.step;if(!id||!S.wishes[id])return;e.target.blur();put('wishes',id,{...S.wishes[id],step:e.target.value.trim().slice(0,60)});toast('最初の一歩を保存しました')});

/* ---- 人生・設定 ---- */
$('lifeForm').onsubmit=e=>{e.preventDefault();if($('birth').value)put('settings','me',{...(S.settings.me||{}),birth:$('birth').value,years:Math.max(50,Math.min(110,+$('years').value||90))})};
const setPref=(k,v)=>put('settings','prefs',{...prefs(),[k]:v});
$('themeSeg').onclick=e=>{const b=e.target.closest('button');if(b)setPref('theme',b.dataset.t)};
$('goalForm').onsubmit=e=>{e.preventDefault();const v=Math.max(0,Math.min(999,Math.round(+$('goalIn').value||0)));$('goalIn').blur();setPref('goal',v);toast(v?'目標を'+v+'個にしました':'目標を表示しないようにしました')};

document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.w){const w=S.wishes[d.w];if(!w)return;put('wishes',d.w,{...w,done:!w.done,doneAt:w.done?'':today()});toast(w.done?'「'+w.text+'」を「まだ」に戻しました':'おめでとう。「'+w.text+'」を叶えたに移しました',{kind:'wishes',id:d.w,obj:w})}
  else if(d.wd){const w=S.wishes[d.wd];if(!w)return;put('wishes',d.wd,null);toast('「'+w.text+'」を削除しました',{kind:'wishes',id:d.wd,obj:w})}
  else if(d.aw)addWish(d.aw);
  else if(d.p)setPref(d.p,!prefs()[d.p]);
});

/* ---- バックアップと復元 ---- */
const backupText=()=>makeBackup(S);
const fname=()=>'hoshizora-techo-'+today()+'.json';
let dl=null;
// Claude の外（GitHub Pages など）では、ブラウザの機能でファイルに保存する
const browserDl={save:async({filename,data})=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}};
claude.use('downloads').then(x=>{dl=x||(STANDALONE?browserDl:null);$('dlBtn').hidden=!dl}).catch(()=>{});
$('dlBtn').onclick=async()=>{try{await dl.save({filename:fname(),data:backupText()});$('backupMsg').textContent='ファイルに保存しました（'+fname()+'）。'}catch(e){$('backupMsg').textContent='ファイルに保存できませんでした。「文字でコピー」もお使いいただけます。'}};
$('copyBtn').onclick=async()=>{try{await navigator.clipboard.writeText(backupText());$('backupMsg').textContent='コピーしました。メモアプリなどに貼り付けて残しておけます。'}catch(e){$('backupBox').value=backupText();$('backupBox').closest('details').open=true;$('backupMsg').textContent='自動でコピーできなかったため、下の欄に表示しました。全部選んでコピーしてください。'}};
const beforeKey=()=>'yutaka-before-restore-'+store.name; // 直前の復元で変わった項目の、元の内容（保存先ごと）
const say=t=>{$('backupMsg').textContent=t};
function askRestore(txt){
  $('confirmBox').innerHTML='';
  const b=readBackup(txt);
  if(b.error){say(b.error);return}
  say('');
  $('confirmBox').innerHTML='<div class="confirm"><p style="margin:0 0 .5rem">日記 '+b.count.diary+'件、やりたいこと '+b.count.wishes+'件を読み込みます。'+(b.skipped?'<br>形式が正しくない '+b.skipped+'件は読み込みません。':'')+'<br>今あるデータは消えません。同じ日の日記と同じ項目は、バックアップの内容に置きかわります。</p><div class="row"><button class="btn" id="doRestore">読み込む</button><button class="ghost" id="noRestore">やめる</button></div></div>';
  $('noRestore').onclick=()=>{$('confirmBox').innerHTML='';say('復元をやめました。')};
  let force=false;
  $('doRestore').onclick=async()=>{
    // 置きかわる前の内容を控える。控えられないときは、一度止めて確かめる
    const before=b.list.map(({kind,id})=>({kind,id,obj:S[kind][id]||null}));
    try{localStorage.setItem(beforeKey(),JSON.stringify(before))}
    catch(e){if(!force){force=true;$('doRestore').textContent='控えなしで読み込む';say('復元する前の内容を、この端末に控えられませんでした。先に「ファイルに保存」をしておくと安心です。');return}}
    $('confirmBox').innerHTML='';say('読み込んでいます…');
    const r=await applyList(b.list,before);
    say(r.ok+'件を読み込みました。'+(b.skipped?'形式が正しくない '+b.skipped+'件は読み込んでいません。':'')+(r.error?(b.list.length-r.ok)+'件は保存できませんでした。'+r.error:''));
    $('undoRestore').hidden=!r.ok||!readBefore();
  };
}
// まとめて書きこむ。この端末への保存に失敗したら、画面の内容も元に戻す
async function applyList(list,before){
  const set=l=>l.forEach(({kind,id,obj})=>{if(obj===null)delete S[kind][id];else S[kind][id]=obj;if(early)early[kind+'/'+id]={kind,id,obj}});
  set(list);
  const r=await store.saveAll(list,S);
  if(!r.ok)set(before);
  render();
  return r;
}
function readBefore(){
  try{
    const l=JSON.parse(localStorage.getItem(beforeKey()));
    return Array.isArray(l)&&l.length&&l.every(x=>isObj(x)&&KINDS.includes(x.kind)&&typeof x.id==='string'&&(x.obj===null||isObj(x.obj)))?l:null;
  }catch(e){return null}
}
$('undoRestore').hidden=!readBefore();
$('undoRestore').onclick=async()=>{
  const l=readBefore();if(!l)return;
  const now=l.map(({kind,id})=>({kind,id,obj:S[kind][id]||null})),r=await applyList(l,now);
  if(r.error){say('元に戻せませんでした。'+r.error);return}
  try{localStorage.removeItem(beforeKey())}catch(e){}
  $('undoRestore').hidden=true;say('復元で変わった '+l.length+'件を、復元する前に戻しました。');
};
$('importBtn').onclick=()=>askRestore(makeBackup(onlyHere));
$('fileIn').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(askRestore,()=>say('ファイルを読み込めませんでした。'));e.target.value=''};
$('pasteBtn').onclick=()=>askRestore($('backupBox').value);

/* ---- ページ切り替え ---- */
const views=['today','wishes','life','prefs'];
let prev='today';
function route(){
  const v=views.includes(location.hash.slice(1))?location.hash.slice(1):'today';
  if(v!=='prefs')prev=v;
  views.forEach(x=>$('v-'+x).classList.toggle('on',x===v));
  document.querySelectorAll('.nav a').forEach(a=>{if(a.dataset.v===v)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
  $('gear').setAttribute('aria-pressed',v==='prefs');
  scrollTo(0,0);
}
$('gear').onclick=()=>{location.hash=location.hash==='#prefs'?prev:'prefs'};
$('closePrefs').onclick=()=>{location.hash=prev};
addEventListener('hashchange',route);
showDate();route();render();
}
