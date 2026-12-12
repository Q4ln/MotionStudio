import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {openLibrary,savePersonal,type FileState} from '../personal-store';
import type {Entry,LibraryGame} from '../types';
import {GameTuning} from './GameTuning';
import {gameOf} from '../game-library';
import {t} from '../i18n';
import {allGroups, groups, aimSummary, extract, applyFeel, linkTo, planSync, unpackPreset, type Preset,
  type Group, type Library} from '../feel';
import s from './Lab.module.css';

type Props = {
  games:LibraryGame[]; draft:Entry; entries:Entry[]; busy:boolean; dirty:boolean;
  edit:(entry:Entry)=>void; save:(next:Entry,expected:Entry)=>Promise<Entry>;
  run:(task:()=>Promise<void>)=>void; train:()=>void; notify:(text:string,error?:boolean)=>void;
};

export function FeelPage({games,draft,entries,busy,dirty,edit,save,run,train,notify}:Props) {
  const [file,setFile]=useState<FileState<Library>>();
  const [failed,fail]=useState('');
  useEffect(()=>{void openLibrary().then(setFile).catch(e=>fail(String(e)))},[]);
  if(failed)return <p role="alert">无法读取本机手感库，已停止写入。 {failed}</p>;
  if(!file)return <p>正在读取手感库…</p>;
  return <PersonalEditor {...{games,draft,entries,busy,dirty,edit,save,run,train,notify,file}}/>;
}

function PersonalEditor({games,draft,entries,busy,dirty,edit,save,run,train,notify,file}:Props&{file:FileState<Library>}) {
  const [library,setLibrary]=useState<Library>(file.data);
  const revision=useRef(file.revision);
  const [code,setCode]=useState('');
  const [incoming,preview]=useState<Preset>();
  const [recovered,setRecovered]=useState(file.recovered);
  const [id,select] = useState(library?.links[draft.id]?.preset??library?.presets[0]?.id);
  const [name,setName] = useState('');
  const [parts,setParts] = useState<Group[]>(library?.links[draft.id]?.parts??allGroups);
  const [confirm,setConfirm] = useState('');

  const {links,presets} = library;
  const preset = presets.find(p=>p.id===id);
  const current = extract(draft.profile);
  const linked = links[draft.id];
  const plans = entries.filter(e=>preset && links[e.id]?.preset===preset.id)
    .map(e=>planSync(e,links[e.id],preset!));
  const updates = plans.filter(plan=>plan.changes.length>0);
  const label = name.trim();
  const taken = presets.some(p=>p.name.toLowerCase()===label.toLowerCase());

  async function commit(next:Library) {
    revision.current=await savePersonal('library',next,revision.current);
    setRecovered(false);
    setLibrary(next);
    setConfirm('');
  }
  function action(fn:()=>Promise<void>) {run(fn)}
  async function decode() {
    const content=await invoke<string>('unpack_feel_code',{code:code.trim()});
    const item=unpackPreset(content,draft.profile);
    await invoke('validate_feel',{profile:applyFeel(draft.profile,item.feel,allGroups)});
    preview(item);
  }
  async function accept(item:Preset) {
    const names=new Set(presets.map(p=>p.name.toLowerCase()));
    let name=item.name;
    for(let n=2;names.has(name.toLowerCase());n++)name=item.name.slice(0,38)+' ('+n+')';
    await commit({links,presets:[...presets,{...item,name}]});
    choose(item.id);setCode('');preview(undefined);
  }
  function choose(next:string) {
    select(next); setParts(links[draft.id]?.preset===next?links[draft.id].parts:allGroups);
    setConfirm(''); setName('');
  }
  async function unlink(key:string) {
    const next={...links}; delete next[key];
    await commit({presets,links:next});
  }
  async function create() {
    const item={name:label,id:crypto.randomUUID(),feel:current};
    await commit({links,presets:[...presets,item]});
    choose(item.id);
    notify('已从当前基础层提取手感');
  }
  async function modify(kind:string) {
    if(!preset) return;
    if(kind==='remove'){
      const remaining=presets.filter(p=>p.id!==id);
      await commit({links:Object.fromEntries(Object.entries(links).filter(([,l])=>l.preset!==id)),presets:remaining});
      choose(remaining[0]?.id);
    } else {
      const item=kind==='rename'?{...preset,name:label}:{...preset,feel:current};
      // If this linked profile supplied the new value, it should follow
      // future revisions too. Keep the previous baseline for local overrides.
      const updated={...links};
      if(kind==='replace') for(const {entry} of plans) {
        const old=links[entry.id];
        const {local,changes}=planSync(entry,old,item);
        updated[entry.id]=linkTo(item,old.parts,entry.profile,old,[...local,...changes]);
      }
      await commit({links:updated,presets:presets.map(p=>p.id===id?item:p)});
      setName('');
      notify('已更新手感预设');
    }
  }
  async function sync() {
    if(!preset) return;
    const next={...links};
    for(const {entry,changes,local} of updates) {
      const saved = await save({...entry,profile:applyFeel(entry.profile,preset.feel,changes)},entry);
      const old=links[entry.id];
      next[entry.id]=linkTo(preset,old.parts,saved.profile,old,local);
      await commit({presets,links:{...next}});
    }
    notify('已同步关联配置');
  }
  return <section className={s.page}>
    <header><div><h2>我的手感</h2><p>从当前基础层提取个人参数。游戏校准、动作、配置层和输出方式保持不变。</p></div>
      <button className="secondary-btn" onClick={train}>进入体感训练场</button></header>
    {recovered&&<p className="studio-note" role="alert">已从备份读取手感库。下次保存将保留损坏的原文件。</p>}
    <div className={s.grid}>
      <fieldset className={s.panel} disabled={busy}>
        <h3>本机预设</h3>
        <details><summary>导入手感码</summary>
          <label>手感码<input placeholder="MSF1.…" maxLength={180000} value={code} onChange={e=>{setCode(e.target.value);preview(undefined)}}/></label>
          <button className="secondary-btn" disabled={!code.trim()} onClick={()=>run(decode)}>预览手感</button>
          {incoming&&<div className={s.row}>
            <strong translate="no">{incoming.name}</strong><span>{aimSummary(incoming.feel)}</span>
            <button className="primary-btn" onClick={()=>run(()=>accept(incoming))}>添加到本地</button>
          </div>}
        </details>
        {presets.map(item=><button key={item.id} className={s.tile} aria-pressed={item.id===id} onClick={()=>choose(item.id)}>
          <strong translate="no">{item.name}</strong>
          {linked?.preset===item.id && <span>已关联当前配置</span>}
          <small>{aimSummary(item.feel)}</small>
        </button>)}
        {!presets.length&&<p>先调好体感或摇杆，再给这套手感起个名字。</p>}
        <label>预设名称<input maxLength={48} value={name} onChange={e=>setName(e.target.value)} placeholder={draft.profile.name}/></label>
        {taken&&<p>已有同名预设</p>}
        <div className={s.row}>
          <button className="primary-btn" disabled={!label||taken} onClick={()=>action(create)}>提取为新预设</button>
          <button className="secondary-btn" disabled={!preset||!label||taken} onClick={()=>action(()=>modify('rename'))}>重命名</button>
        </div>
      </fieldset>
      <fieldset className={s.panel} disabled={busy}>
        <h3 translate="no">{draft.profile.name}</h3>
        <p>当前灵敏度 / 纵向比例　{aimSummary(current)}</p>
        {preset&&<>
          <h3 translate="no">{preset.name}</h3>
          <p>预设灵敏度 / 纵向比例　{aimSummary(preset.feel)}</p>
          <div className={s.options}>{allGroups.map(group=><label key={group}>
            <input type="checkbox" checked={parts.includes(group)} onChange={e=>setParts(e.target.checked?[...parts,group]:parts.filter(g=>g!==group))}/>
            {t(groups[group])}
          </label>)}</div>
          <div className={s.row}>
            <button className="primary-btn" disabled={!parts.length} onClick={()=>{
              edit({...draft,profile:applyFeel(draft.profile,preset.feel,parts)});
              notify('已复制到基础层草稿，保存后生效');
            }}>复制到草稿</button>
            <button className="secondary-btn" disabled={!parts.length||dirty} onClick={()=>run(async()=>{
              const saved=await save({...draft,profile:applyFeel(draft.profile,preset.feel,parts)},draft);
              await commit({presets,links:{...links,[draft.id]:linkTo(preset,parts,saved.profile)}});
            })}>应用、保存并关联</button>
            {linked&&<button className="secondary-btn" onClick={()=>action(()=>unlink(draft.id))}>解除当前关联</button>}
          </div>
          <p>每份配置可关联一套预设。重新关联会替换原关联，单次复制保留关联。</p>
          {dirty&&<p>请先保存或撤销草稿，再关联或同步。</p>}
          <div className={s.row}>
            <button className="secondary-btn" onClick={()=>run(async()=>{
              await invoke('copy_feel_code',{content:JSON.stringify({version:1,name:preset.name,feel:preset.feel})});
              notify('手感码已复制');
            })}>复制手感码</button>
            <button className="secondary-btn" onClick={()=>setConfirm('replace')}>用当前手感更新预设</button>
            <button className="ghost-btn" onClick={()=>setConfirm('remove')}>删除预设</button>
          </div>
          {confirm&&<div className={s.row}><p>{confirm==='remove'?'删除预设及关联？已保存的游戏配置保持不变。':'用当前基础层替换预设的全部六组参数？关联配置需手动同步。'}</p>
            <button className="secondary-btn" onClick={()=>setConfirm('')}>取消</button>
            <button className="primary-btn" onClick={()=>action(()=>modify(confirm))}>确认</button>
          </div>}
        </>}
      </fieldset>
    </div>
    <GameTuning {...{draft,games,busy,run,edit,notify}}/>
    {!!plans.length&&<fieldset disabled={busy} className={s.panel}>
      <h3>关联配置</h3>
      <p>同步会保存以下变更，跳过游戏内单独调整过的参数组。运行中的配置会立即应用。</p>
      {plans.map(({entry,changes,local})=><div className={s.row} key={entry.id}>
        <strong translate="no">{[gameOf(games,entry.id)?.name,entry.profile.name].filter(Boolean).join(' / ')}</strong>
        {changes.length?<span>待同步　{changes.map(g=>t(groups[g])).join(' · ')}</span>:<span>无需同步</span>}
        {!!local.length&&<span>保留本地　{local.map(g=>t(groups[g])).join(' · ')}</span>}
        <button className="ghost-btn" onClick={()=>action(()=>unlink(entry.id))}>解除关联</button>
      </div>)}
      <button className="primary-btn" disabled={!updates.length||dirty} onClick={()=>run(sync)}>同步并保存变更 ({updates.length})</button>
    </fieldset>}
  </section>;
}
