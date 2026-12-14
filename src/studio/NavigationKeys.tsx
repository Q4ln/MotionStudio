import {useRef,useState,type ComponentPropsWithoutRef} from 'react';
import {OptionDialog} from './OptionPicker';
import {inputConflict} from './BindingFields';
import {buttonNames,inputLabel,type UiBindings} from '../types';
import {t} from '../i18n';

export const defaultUiBindings:UiBindings = {buttons:[0,1,2,3,4,6,9,10,11,12,13,14],swap_sticks:false,gesture:[4,6],start_function:0,stop_function:12};

type KeyRowProps = ComponentPropsWithoutRef<'button'> & {label:string};
export function ShortcutRow({label,children,...button}:KeyRowProps) {
  return <div className="studio-shortcut-row"><span>{t(label)}</span>
    <button type="button" className="secondary-btn" aria-label={t(label)+' · '+children} {...button}>{children}</button>
  </div>;
}

export function MappingShortcuts({value,onChange,disabled}:{value:UiBindings;onChange:(next:UiBindings)=>void;disabled:boolean}) {
  type Choice = {label:string;value:number;options:string[];choose:(index:number)=>void};
  type PadKey = 'start_pad'|'stop_pad';
  const [pad,setPad]=useState<{key:PadKey;label:string;first?:number}|null>(null);
  const [choice,setChoice]=useState<Choice|null>(null);
  const opener=useRef<HTMLButtonElement|null>(null);
  function close() {
    setPad(null);
    setChoice(null);
    requestAnimationFrame(()=>opener.current?.focus());
  }
  const functionKeys=Array.from({length:12},(_,i)=>'F'+(i+1));
  function row(item:Choice) {
    return <ShortcutRow key={item.label} label={item.label} disabled={disabled} aria-haspopup="dialog"
      onClick={e=>{opener.current=e.currentTarget;setChoice(item);}}>{item.options[item.value]}</ShortcutRow>;
  }
  const buttonLabel=(i:number)=>inputLabel(buttonNames[i]);
  function padRow(key:PadKey,label:string) {
    return <ShortcutRow label={label} disabled={disabled} aria-haspopup="dialog"
      onClick={e=>{opener.current=e.currentTarget;setPad({key,label});}}>
      {value[key]?.map(buttonLabel).join(' + ') || t('未绑定')}
    </ShortcutRow>;
  }
  return <><fieldset className="studio-shortcuts" disabled={disabled}>
    <legend>映射控制</legend>
    {row({label:'启动映射',value:value.start_function??0,options:[t('未绑定'),...functionKeys],
      choose:index=>onChange({...value,start_function:index})})}
    {row({label:'停止映射并释放输出',value:value.stop_function,options:[t('未绑定'),...functionKeys],
      choose:index=>onChange({...value,stop_function:index})})}
    <p>停止键默认是 F12。设为「未绑定」后，可用窗口或托盘菜单停止映射。</p>
    {choice&&<OptionDialog title={t(choice.label)} value={String(choice.value)} onClose={close}
      groups={[{options:choice.options.map((label,i)=>({label,value:String(i),localize:false}))}]}
      onChoose={index=>{if(!disabled)choice.choose(Number(index));close();}}/>}
  </fieldset>
  <fieldset className="studio-shortcuts" disabled={disabled}>
    <legend>手柄组合键</legend>
    {padRow('start_pad','开启映射')}
    {padRow('stop_pad','关闭映射')}
    <p>依次选择两个按键，使用时同时按下。开启和关闭设为同一组即可来回切换。</p>
    <p>{t('暂停映射并进入手柄操控')} · {value.gesture.map(buttonLabel).join(' + ')}</p>
    {pad&&<OptionDialog key={pad.first??'first'} title={t(pad.label)+' · '+(pad.first===undefined?t('选择第一个按键'):buttonLabel(pad.first)+' + …')}
      value={String(value[pad.key]?.[pad.first===undefined?0:1]??'none')} onClose={close}
      groups={[{options:[
        ...(pad.first===undefined?[{label:t('未绑定'),value:'none',localize:false as const}]:[]),
        ...buttonNames.flatMap((name,i)=>pad.first!==undefined&&inputConflict(buttonNames[pad.first],name)
          ? [] : [{label:buttonLabel(i),value:String(i),localize:false as const}])
      ]}]}
      onChoose={id=>{
        if(disabled)return;
        if(id!=='none'&&pad.first===undefined){setPad({...pad,first:Number(id)});return;}
        onChange({...value,[pad.key]:id==='none'?null:[pad.first,Number(id)]});
        close();
      }}/>}
  </fieldset></>;
}
