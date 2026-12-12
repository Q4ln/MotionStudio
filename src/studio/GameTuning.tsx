import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {gameTuning,withGame,type GameCard} from '../game-tuning';
import {readPersonal,savePersonal,type FileState} from '../personal-store';
import {gameOf} from '../game-library';
import type {Entry,LibraryGame} from '../types';
import s from './Lab.module.css';

export function GameTuning({draft,games,edit,busy,run,notify}:{
  draft:Entry;games:LibraryGame[];edit:(e:Entry)=>void;busy:boolean;
  run:(task:()=>Promise<void>)=>void;notify:(s:string,error?:boolean)=>void;
}){
  const group=gameOf(games,draft.id);
  const [file,setFile]=useState<FileState<GameCard[]>>();
  const [error,fail]=useState('');
  const [selected,select]=useState('');
  const [name,rename]=useState(group?.name??draft.profile.name);
  const [fov,setFov]=useState(90);
  const [notes,note]=useState('');
  const [mouse,setMouse]=useState(true);
  const [pad,setPad]=useState(true);
  const [confirm,setConfirm]=useState(false);
  useEffect(()=>{
    void readPersonal<GameCard[]>('games').then(data=>{
      setFile(data??{revision:null,data:[]});
      const card=data?.data.find(item=>item.game===(group?.id??draft.id));
      if(card)pick(card);
    }).catch(e=>fail(String(e)));
  },[group?.id,draft.id]);
  function pick(card?:GameCard){
    select(card?.id??'');rename(card?.name??group?.name??draft.profile.name);
    setFov(card?.fov??90);note(card?.notes??'');setConfirm(false);
  }
  const card=file?.data.find(item=>item.id===selected);
  const current=gameTuning(draft.profile);
  async function persist(data:GameCard[]){
    const revision=await savePersonal('games',data,file?.revision??null);
    setFile({revision,data});setConfirm(false);
  }
  async function capture(){
    const item={name:name.trim(),fov,notes,game:group?.id??draft.id,id:crypto.randomUUID(),date:Date.now(),
      source:draft.profile.name,values:current};
    await persist([item,...file?.data??[]]);
    pick(item);notify('已收录本机游戏参数');
  }
  async function apply(){
    if(!card)return;
    const profile=withGame(draft.profile,card,mouse,pad);
    await invoke('validate_feel',{profile});
    edit({...draft,profile});
    notify('已复制到基础层草稿，保存后生效');
  }
  return <details className={s.panel}>
    <summary>游戏适配库</summary>
    <p>收录基础层的游戏转角、摇杆转速与响应补偿，供其他配置复用。最新同游戏卡片的视野用于训练场。</p>
    {error&&<p role="alert">{error}</p>}
    <fieldset className={s.panel} disabled={busy||!file}>
      <div className={s.options}>
        <label>本机适配卡<select value={selected} onChange={e=>pick(file?.data.find(i=>i.id===e.target.value))}>
          <option value="">新建适配卡</option>
          {file?.data.map(item=><option key={item.id} value={item.id} translate="no">{item.name} · {new Date(item.date).toLocaleString()}</option>)}
        </select></label>
        <label>游戏名称<input value={name} maxLength={100} onChange={e=>rename(e.target.value)}/></label>
        <label>水平视野　{fov}°<input type="range" min={55} max={120} value={fov} onChange={e=>setFov(+e.target.value)}/></label>
      </div>
      <label>游戏内设置与版本备注<input value={notes} maxLength={1000} onChange={e=>note(e.target.value)}/></label>
      <div className={s.row}>
        <span>当前配置　{current.counts.toFixed(2)} counts/° · {current.maxSpeed} °/s</span>
        <button className="secondary-btn" disabled={!name.trim()} onClick={()=>run(capture)}>从当前配置另存为新卡</button>
      </div>
      {card&&<>
        <div className={s.row}>
          <strong translate="no">{card.name} / {card.source} · {card.fov}°</strong>
          <span translate="no">{card.notes}</span>
        </div>
        <div className={s.options}>
          <label><input type="checkbox" checked={mouse} onChange={e=>setMouse(e.target.checked)}/>游戏转角　{card.values.counts.toFixed(2)} counts/°</label>
          <label><input type="checkbox" checked={pad} onChange={e=>setPad(e.target.checked)}/>摇杆响应与最大转速　{card.values.maxSpeed} °/s</label>
        </div>
        <div className={s.row}>
          <button className="primary-btn" disabled={!pad&&!mouse} onClick={()=>run(apply)}>应用适配参数到草稿</button>
          <button className="ghost-btn" onClick={()=>setConfirm(!confirm)}>{confirm?'取消':'删除适配卡'}</button>
          {confirm&&<button className="secondary-btn" onClick={()=>run(async()=>{
            await persist(file!.data.filter(p=>p.id!==selected));pick();
          })}>确认删除</button>}
        </div>
      </>}
    </fieldset>
  </details>;
}
