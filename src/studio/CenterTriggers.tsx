import {useState} from 'react';
import type {Profile} from '../types';
import {t} from '../i18n';
import {AdaptiveTriggers} from './AdaptiveTriggers';
import {Toggle} from './Controls';
import {TravelPanel} from './TravelPanel';
import {TriggerPreview,type PreviewProps} from './TriggerPreview';
import {readSide,writeSide,type Side,type Change} from './trigger-model';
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
    <div className={css.triggerTools}>
      <Toggle label="同步两侧效果" value={linked} onChange={enabled=>{
        if(enabled)copy();
        link(enabled);
      }}/>
      <button type="button" className="ghost-btn" disabled={linked} onClick={copy}>{side==='left'?'复制到右扳机':'复制到左扳机'}</button>
      <button className="ghost-btn" type="button" onClick={travel}>调整行程与双阶段动作</button>
      {device&&<TriggerPreview key={device.path} {...editor}/>}
    </div>
    <AdaptiveTriggers key={side} side={side} value={value} change={change}/>
  </div>;
}
