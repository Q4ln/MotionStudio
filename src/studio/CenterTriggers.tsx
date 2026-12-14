import {useState} from 'react';
import type {Profile} from '../types';
import {t} from '../i18n';
import {AdaptiveTriggers} from './AdaptiveTriggers';
import {TravelPanel} from './TravelPanel';
import {TriggerPreview,type PreviewProps} from './TriggerPreview';
import {readSide,writeSide,preset,defaultEffect,type Side,type Change} from './trigger-model';
import css from './DualSenseCenter.module.css';

export type TriggerEditor = PreviewProps & {
  profile:Profile;
  update:(change:(profile:Profile)=>void)=>void;
  dirty:boolean;
  layerMode:boolean;
  side?:Side;
};

export function CenterTriggers({editor,travel}:{editor:TriggerEditor;travel:()=>void}){
  const [side,select]=useState<Side>(editor.side??'left');
  const [linked,link]=useState(false);
  const {profile,device}=editor;
  const other=side==='left'?'right':'left';
  const value=readSide(profile,side);
  const change:Change=patch=>editor.update(p=>{
    writeSide(p,side,patch);
    if(linked)writeSide(p,other,patch);
  });
  const copy=()=>editor.update(p=>writeSide(p,other,{effect:value.effect}));
  return <div data-trigger-page="" className={css.editor}>
    <TravelPanel profile={profile} preview={editor} side={side} select={select}
      labels={{left:t('L2 左扳机效果'),right:t('R2 右扳机效果')}} dirty={editor.dirty} sony/>
    <div className={css.line}>
      <label><input type="checkbox" checked={linked} onChange={e=>{
        if(e.target.checked)copy();
        link(e.target.checked);
      }}/> 同步两侧效果</label>
      <button type="button" className="secondary-btn" disabled={linked} onClick={copy}>{side==='left'?'复制到右扳机':'复制到左扳机'}</button>
      <button type="button" className="secondary-btn" onClick={()=>change({effect:defaultEffect})}>跟随游戏</button>
      <button type="button" className="secondary-btn" onClick={()=>change({effect:{...defaultEffect,mode:'off'}})}>关闭效果</button>
    </div>
    <div className={css.short}>
      <button type="button" className="secondary-btn" onClick={()=>{
        const {min,max,digital,effect}=preset('short');
        change({min,max,digital,effect});
      }}>短行程与阻力</button>
      <span>同时调整游戏行程和实体阻力，扣到 10% 即达满值。同步时两侧一起调整。</span>
    </div>
    <AdaptiveTriggers key={side} side={side} value={value} change={change}/>
    {device&&<TriggerPreview {...editor}/>}
    <div><button className="secondary-btn" type="button" onClick={travel}>调整行程与双阶段动作</button></div>
  </div>;
}
