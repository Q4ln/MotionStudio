import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {cloud,kinds,readFilters,shareLink,shareText,type ShareRecord} from '../cloud-share';
import type {FilterPackage} from './filter-package';
import {Dialog} from './Controls';
import {t} from '../i18n';
import s from './CloudDialog.module.css';

type ConfigTarget={kind:'game'|'profile';group?:ConfigTarget;title:string;encode:()=>Promise<string>;offline:(mode:'file'|'clipboard')=>Promise<void>};
export type ShareTarget=ConfigTarget|{kind:'filter'|'history'};
type Tab=ShareTarget['kind'];
export function CloudDialog({target,filters,close}:{target:ShareTarget;filters:boolean;close:()=>void}){
  const [tab,select]=useState<Tab>(target.kind);
  const [library,setLibrary]=useState<FilterPackage[]>([]);
  const [index,pick]=useState(0);
  const [days,period]=useState(30);
  const [records,set]=useState<ShareRecord[]>([]);
  const [current,show]=useState<ShareRecord>();
  const [busy,wait]=useState(false),[error,fail]=useState(''),[note,say]=useState('');
  const [confirm,ask]=useState('');
  const filter=library[index];
  const config='title' in target?(tab==='game'&&target.group?target.group:target):undefined;
  const title=tab==='filter'?(filter?filter.name+' · v'+filter.version+' · '+filter.stage:''):config?.title??'';
  async function run(fn:()=>Promise<void>){
    if(busy)return;
    wait(true);fail('');say('');
    try{await fn()}catch(e){fail(e instanceof Error?e.message:String(e))}finally{wait(false)}
  }
  useEffect(()=>{
    let alive=true;
    if(tab==='history'||tab==='filter'){
      wait(true);
      const request=tab==='history'?cloud<ShareRecord[]>('list').then(items=>{if(alive)set(items)}):readFilters().then(items=>{if(alive)setLibrary(items)});
      request.catch(e=>{if(alive)fail(String(e))}).finally(()=>{if(alive)wait(false)});
    }
    return ()=>{alive=false};
  },[tab]);
  function reset(){show(undefined);ask('');say('');fail('')}
  async function create(){
    const data=tab==='filter'?JSON.stringify(filter):config?await config.encode():'';
    if(!data)throw Error(t('分享数据格式无效。'));
    const record=await cloud<ShareRecord>('create',{data,days,title});
    show(record);
  }
  const copy=(content:string)=>void run(async()=>{
    await invoke('ai_text',{file:false,content});say('已复制');
  });
  function card(item:ShareRecord){
    const expired=item.expires<=Date.now();
    return <article className={s.item} key={item.code}>
      {tab==='history'&&<strong><span>{kinds[item.kind]}</span> · <span translate="no">{item.title}</span></strong>}
      <div className={s.row}><code translate="no">{item.code}</code>
        {expired?<span>已过期</span>:<span className={s.muted}>有效期至 {new Date(item.expires).toLocaleString()}</span>}</div>
      <div className={s.tools}>
        {!expired&&<>
          <button type="button" className="primary-btn" disabled={busy} onClick={()=>copy(item.code)}>复制分享码</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>copy(shareLink(item.code))}>复制链接</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>copy(shareText(item))}>复制分享文案</button>
        </>}
        {confirm===item.code?<><button type="button" className="danger-btn" disabled={busy} onClick={()=>void run(async()=>{
          await cloud('revoke',{code:item.code});set(old=>old.filter(x=>x.code!==item.code));reset();say('分享已撤销');
        })}>确认撤销</button><button type="button" className="ghost-btn" onClick={()=>ask('')}>取消</button></>:
        <button type="button" className="ghost-btn" disabled={busy} onClick={()=>ask(item.code)}>撤销分享</button>}
      </div>
      {confirm===item.code&&<p>撤销后分享码和链接立即失效，已导入的副本会保留。</p>}
    </article>
  }
  const tabs:Tab[]=[...('title' in target?[target.kind,...(target.group?['game' as const]:[])]:[]),...(filters?['filter' as const]:[]),'history'];
  return <Dialog title="分享中心" onClose={()=>{if(!busy)close()}} error={error}
    actions={<>{note&&<span role="status">{note}</span>}<button type="button" className="secondary-btn" disabled={busy} onClick={close}>关闭</button></>}>
    <div className={s.tabs}>{tabs.map(key=><button key={key} type="button" className="secondary-btn" aria-pressed={tab===key} disabled={busy} onClick={()=>{if(key!==tab){reset();select(key)}}}>{key==='history'?'我的分享':kinds[key]}</button>)}</div>
    <div className={s.box}>
      {busy&&<p role="status">正在处理…</p>}
      {tab==='history'?<>
        <p>本机生成的分享码可在这里重新复制或撤销。过期记录保留约 30 天。</p>
        {!records.length&&!busy&&<p>暂无分享记录。</p>}
        {records.map(card)}
      </>:<>
        {tab==='filter'?library.length?<select aria-label="选择滤波器" disabled={busy} value={index} onChange={e=>{reset();pick(Number(e.target.value))}}>
          {library.map((f,i)=><option key={i} value={i} translate="no">{f.name} · v{f.version} · {f.stage} · #{i+1}</option>)}
        </select>:!busy&&<p>请先在滤波实验室中将脚本存入库。</p>:<h3 translate="no">{title}</h3>}
        {title&&<>
          <p>生成时会上传所选内容，包括其中的脚本。任何持码人均可下载，请先检查内容。相同内容和期限会复用本机已有的有效码。</p>
          <div className={s.row}><label>有效期　<select value={days} disabled={busy} onChange={e=>{reset();period(Number(e.target.value))}}>
            {[1,7,30,90].map(n=><option key={n} value={n}>{n} 天</option>)}</select></label>
            {!current&&<button type="button" className="primary-btn" disabled={busy} onClick={()=>void run(create)}>生成分享码</button>}
          </div>
          {current&&card(current)}
          <div className={s.offline}><div className={s.tools}>
            <span className={s.muted}>离线分享</span>
            {tab==='filter'?<button className="secondary-btn" type="button" disabled={busy} onClick={()=>void run(async()=>{await invoke('filter_library',{action:'export',content:JSON.stringify(filter)})})}>导出 .msfilter</button>:
            config&&<>
              <button className="secondary-btn" type="button" disabled={busy} onClick={()=>void run(async()=>{await config.offline('clipboard');say('已复制')})}>复制离线码</button>
              <button className="secondary-btn" type="button" disabled={busy} onClick={()=>void run(()=>config.offline('file'))}>导出配置文件</button>
            </>}
          </div></div>
        </>}
      </>}
    </div>
  </Dialog>
}
