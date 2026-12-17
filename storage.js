/* 保存先。どちらも同じ形で使う。
   save(kind, id, obj, all)  1件を保存する（obj が null なら削除）。失敗したら理由の文、成功したら null を返す
   saveAll(list, all)        まとめて保存し、{ok: 保存できた件数, error} を返す
   端末とクラウドのデータは混ぜない。クラウドの内容を端末に書くことも、その逆も自動ではしない。 */
const KINDS=['diary','habits','wishes','settings'];
const emptyData=()=>({diary:{},habits:{},wishes:{},settings:{}});

/* この端末のブラウザの中（localStorage）。キーと形式は最初の版から変えていない */
const LOCAL_KEY='yutaka-v1';
function createLocalStore(ls){
  const reason=e=>e&&(e.name==='QuotaExceededError'||e.name==='NS_ERROR_DOM_QUOTA_REACHED')
    ?'この端末の保存できる量がいっぱいです。バックアップをとってから、不要な項目を減らしてください。'
    :'このブラウザでは保存できません。プライベートモードや、サイトのデータを保存しない設定になっていないか確かめてください。';
  const writeAll=all=>{try{ls().setItem(LOCAL_KEY,JSON.stringify(all));return null}catch(e){return reason(e)}};
  return {
    name:'local',
    load(){
      const data=emptyData();let raw;
      try{raw=ls().getItem(LOCAL_KEY)}catch(e){return {data,error:reason(e)}}
      if(!raw)return {data,error:null};
      try{
        const j=JSON.parse(raw);
        KINDS.forEach(k=>{if(j[k]&&typeof j[k]==='object'&&!Array.isArray(j[k]))data[k]=j[k]});
        return {data,error:null};
      }catch(e){
        // 読めないデータも上書きで消さず、別名で残す
        try{ls().setItem(LOCAL_KEY+'-broken',raw)}catch(e2){}
        return {data,error:'前回のデータを読み込めませんでした。元のデータは消さずに残しています。'};
      }
    },
    save:async(kind,id,obj,all)=>writeAll(all),
    saveAll:async(list,all)=>{const error=writeAll(all);return {ok:error?0:list.length,error}}
  };
}

/* Claude のアーティファクトで開いたときの、自分専用のクラウド */
function createCloudStore(db,uid){
  const base='data/users/'+uid+'/lists/';
  const last={}; // 同じ項目への保存は、前の保存が終わってから順に行う
  const save=(kind,id,obj)=>{
    const path=base+kind+'/'+id;
    const p=(last[path]||Promise.resolve()).then(()=>{const ref=db.doc(path);return obj===null?ref.delete():ref.set(obj)})
      .then(()=>null,()=>'通信を確認してから、もう一度お試しください。');
    last[path]=p;
    p.then(()=>{if(last[path]===p)delete last[path]});
    return p;
  };
  return {
    name:'cloud',
    save,
    async saveAll(list){
      let ok=0,error=null;
      for(let i=0;i<list.length;i+=20){
        const r=await Promise.all(list.slice(i,i+20).map(x=>save(x.kind,x.id,x.obj)));
        r.forEach(e=>{if(e)error=e;else ok++});
      }
      return {ok,error};
    },
    // 種類ごとに最新の内容を受け取る。変わるたびに呼ばれる
    // 最初の1回は、手元に残っていた古い内容（fromCache）では始めない。ほかの端末で書いた新しい内容を上書きしないため
    watch(onData,onError){
      const fresh={};
      KINDS.forEach(k=>db.collection(base+k).onSnapshot(snap=>{
        if(!fresh[k]&&snap.metadata&&snap.metadata.fromCache)return;
        fresh[k]=true;
        const o={};snap.docs.forEach(x=>o[x.id]=Object.assign({},x.data()));
        onData(k,o);
      },onError));
    }
  };
}

/* クラウドを読み込む前に書いた1件を、クラウドの内容と合わせる。
   まだ見ていない内容を消さないことを優先する。変更が要らなければ undefined を返す */
function mergeEarly(kind,cloud,mine){
  if(!cloud)return mine===null?undefined:mine;
  if(kind!=='diary')return mine===null?null:{...cloud,...mine};
  if(mine===null)return undefined;
  const a=cloud.text||'',b=mine.text||'';
  const text=a.includes(b)?a:b.includes(a)?b:a+'\n'+b;
  const energy=mine.energy||cloud.energy||0;
  if(text===a&&energy===(cloud.energy||0))return undefined;
  return {...cloud,...mine,text,energy};
}
