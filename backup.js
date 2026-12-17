/* バックアップの作成と、復元する内容の検証 */
const BACKUP_APP='yutaka-techo',BACKUP_VERSION=1;
const makeBackup=data=>JSON.stringify({app:BACKUP_APP,version:BACKUP_VERSION,savedAt:new Date().toISOString(),data});

const isObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const isStr=(v,max)=>typeof v==='string'&&v.length<=max;
const isNum=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
// 実際にある日付だけを通す（2026-02-30 などは不正）
function isDate(v){
  if(!/^(19|20)\d{2}-\d{2}-\d{2}$/.test(v))return false;
  const [y,m,d]=v.split('-').map(Number),t=new Date(y,m-1,d);
  return t.getMonth()===m-1&&t.getDate()===d;
}
const isId=v=>/^[A-Za-z0-9_-]{1,40}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
// 決めた項目だけを、型が正しいときに限って取り出す。1つでも違えば null
function pick(v,rules){
  const o={};
  for(const k in rules){
    if(v[k]===undefined||v[k]===null)continue;
    if(!rules[k](v[k]))return null;
    o[k]=v[k];
  }
  return o;
}
const bool=v=>typeof v==='boolean';
const CHECK={
  diary:(id,v)=>isDate(id)?pick(v,{text:x=>isStr(x,5000),energy:x=>[0,1,2,3].includes(x),at:isNum}):null,
  wishes(id,v){
    if(!isId(id)||!isStr(v.text,200)||!v.text.trim())return null;
    const o=pick(v,{text:x=>isStr(x,200),done:bool,step:x=>isStr(x,200),created:isNum,doneAt:x=>x===''||isDate(x)});
    return o&&{done:false,step:'',...o};
  },
  habits:(id,v)=>isId(id)&&JSON.stringify(v).length<=2000?v:null, // いまは画面で使っていない、以前の項目
  settings(id,v){
    if(id==='me')return pick(v,{birth:x=>x===''||isDate(x),years:x=>isNum(x)&&x>=50&&x<=110});
    if(id==='prefs')return pick(v,{bigtext:bool,calm:bool,still:bool,simple:bool,theme:x=>['light','auto','dark'].includes(x),goal:x=>isNum(x)&&x<=999});
    return null;
  }
};

/* 文字列を調べ、復元できる項目の一覧にする。
   {error} または {list:[{kind,id,obj}], skipped:使えなかった件数, count:{種類:件数}} */
function readBackup(txt){
  let j;try{j=JSON.parse(txt)}catch(e){return {error:'バックアップの形式ではないようです。内容を確かめてください。'}}
  if(!isObj(j)||j.app!==BACKUP_APP||!isObj(j.data))return {error:'ほしぞら手帖のバックアップではないようです。内容を確かめてください。'};
  if(j.version!==BACKUP_VERSION)return {error:'このアプリでは読み込めない版のバックアップです。'};
  const list=[],count={};let skipped=0;
  for(const kind of KINDS){
    count[kind]=0;
    const src=j.data[kind];
    if(src===undefined||src===null)continue;
    if(!isObj(src)){skipped++;continue}
    for(const id of Object.keys(src)){
      const obj=isObj(src[id])?CHECK[kind](id,src[id]):null;
      if(obj){list.push({kind,id,obj});count[kind]++}else skipped++;
    }
  }
  if(!list.length)return {error:'読み込める項目がありませんでした。'};
  return {list,skipped,count};
}
