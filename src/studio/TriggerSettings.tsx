import {useContext,useEffect,useRef,useState} from 'react';
import {AdaptiveTriggers} from './AdaptiveTriggers';
import {TriggerPreview,type PreviewProps} from './TriggerPreview';
import {useLiveDeviceStatus} from './LiveInputPreview';
import {useControllerLayout} from './ControllerLayoutPicker';
import {outputLabel,type Action,type Profile,type TriggerStageMode} from '../types';
import {t} from '../i18n';
import {inputConfig} from '../controller-input';
import native from '../native-input-defaults.json';
import {Range,Toggle} from './Controls';
import {SettingContext,SettingField,SettingSection,settingStyles} from './SettingLayout';
import type {MotionUpdate} from './AdvancedMotion';
import {estimate,infer,keys,names,pct,preset,readSide,sides,softPoint,stageDefaults,writeSide,zones,
  type Change,type Preset,type Side,type Travel} from './trigger-model';
import styles from './TriggerSettings.module.css';

const descriptions:Record<Preset,string>={
  standard:'完整模拟行程',short:'轻扣即满程',digital:'像按键一样触发',
  dual:'轻拉与全拉分开绑定',progressive:'越压阻力越大',custom:'自由微调各项参数',
};

function Meter({label,value,marks=[]}:{label:string;value?:number;marks?:number[]}){
  return <div className={styles.meter}>
    <span>{t(label)}</span>
    <div className={styles.track} aria-hidden="true">
      <i style={{width:(value??0)+'%'}}/>
      {marks.map((at,i)=><b key={i} style={{left:Math.min(at,99.7)+'%'}}/>)}
    </div>
    <strong translate="no">{value==null?'—':value+'%'}</strong>
  </div>;
}

type Props=PreviewProps & {profile:Profile;layerMode:boolean;update:MotionUpdate;onEditBase:()=>void;
  onEdit:(index:number|null,preset?:Partial<Action>)=>void;dirty:boolean};

function TravelPanel({profile,preview,side,select,labels,dirty,sony}:{
  profile:Profile;preview:PreviewProps;side:Side;select:(side:Side)=>void;labels:Record<Side,string>;dirty:boolean;sony:boolean;
}){
  const live=useLiveDeviceStatus(preview.device,preview.status);
  const pad=live?.emitting&&live.output_gamepad?.connected?live.output_preview?.pad:null;
  return <div className={styles.readouts}>
    {sides.map(s=>{
      const v=readSide(profile,s),raw=live?.axes[s==='left'?4:5];
      const actual=pad?pct(pad[keys(s).effect]/255):undefined;
      const predicted=raw==null?undefined:pct(estimate(raw,v));
      const marks=[pct(v.min),pct(v.max)];
      if(v.digital)marks.push(pct(v.min+v.point*(v.max-v.min)));
      if(sony&&v.effect.mode!=='game'&&v.effect.mode!=='off'){
        const z=zones(v);
        marks.push(z.from*10);
        if(z.span)marks.push(z.to*10);
      }
      const stage=raw==null?'':raw>=v.max&&v.rule!=='no_full'?'全拉':v.soft>=0&&raw>softPoint(v)?'轻拉':'';
      return <button type="button" key={s} aria-pressed={side===s} className={styles.readout}
        aria-label={labels[s]} onClick={()=>select(s)}>
        <div className={styles.caption}><strong>{labels[s]}</strong>
          <span>{t(stage)}</span></div>
        <Meter label="实际行程" value={raw==null?undefined:pct(Math.min(1,Math.max(0,raw)))} marks={marks}/>
        {(actual==null||dirty||live?.profile_id!==preview.profileId)&&<Meter label="预计输出" value={predicted}/>}
        {actual!=null&&<Meter label="虚拟手柄输出" value={actual}/>}
      </button>;
    })}
  </div>;
}

function StageBindings({profile,side,onEdit}:{profile:Profile;side:Side;onEdit:Props['onEdit']}){
  return <div className={styles.bindings}>
    {(['soft','full'] as const).map(kind=>{
      const input=side+'_trigger_'+kind;
      const rows=profile.actions.map((a,i)=>({a,i})).filter(({a})=>a.input===input);
      const label=kind==='soft'?'轻拉动作':'全拉动作';
      return <div key={input}><strong>{t(label)}</strong>
        {rows.map(({a,i})=><button type="button" key={i} className="secondary-btn" onClick={()=>onEdit(i)}>
          {a.name} · {outputLabel(a.output)}
        </button>)}
        <button type="button" className="secondary-btn" onClick={()=>onEdit(null,{input,name:t(label)})}>
          {rows.length?'添加动作':'选择动作'}
        </button>
      </div>;
    })}
  </div>;
}

const triggerModes: Record<TriggerStageMode, string> = {
  no_full: '仅轻拉',
  no_skip: '全拉时保留轻拉',
  no_skip_exclusive: '全拉时替换轻拉',
  may_skip: '快速全拉跳过轻拉，慢拉可叠加',
  must_skip: '仅快速拉到底触发全拉',
  may_skip_r: '轻拉立即响应，快速全拉时替换',
  must_skip_r: '轻拉立即响应，仅快拉可切换',
};

export function TriggerSettings({profile,layerMode,update,onEditBase,onEdit,dirty,...preview}:Props){
  const {device,status}=preview;
  const ps=useControllerLayout(device)==='ps';
  const sony=!!device?.gamepad&&device.origin!=='virtual'&&device.vendor===0x054c&&[0x0ce6,0x0df2].includes(device.product);
  const labels={left:(ps||sony?'L2':'LT')+' · '+t('左扳机'),right:(ps||sony?'R2':'RT')+' · '+t('右扳机')};
  const root=useRef<HTMLDivElement>(null);
  const [side,select]=useState<Side>('left');
  const [linked,link]=useState(false);
  const [manual,setManual]=useState<Side|null>(null);
  const [copied,setCopied]=useState('');
  const {request}=useContext(SettingContext)??{};
  useEffect(()=>{
    if(request?.tab!=='triggers')return;
    if(/\.(rtrig|right_)/.test(request.path))select('right');
    if(/\.(ltrig|left_)/.test(request.path))select('left');
  },[request]);
  useEffect(()=>{setCopied('');},[side]);
  const other=side==='left'?'right':'left';
  const value=readSide(profile,side),k=keys(side);
  const input=inputConfig(profile),stages=profile.trigger_stages??stageDefaults;
  const inferred=infer(value);
  const selected=manual===side||(!sony&&inferred==='progressive')?'custom':inferred;
  const change:Change=patch=>{
    setCopied('');
    update(p=>{
      writeSide(p,side,patch);
      if(linked)writeSide(p,other,patch);
    });
  };
  function apply(key:Preset){
    setManual(key==='custom'?side:null);
    if(key==='custom'||key==='dual'){
      requestAnimationFrame(()=>{
        const section=root.current?.querySelector<HTMLDetailsElement>(
          key==='dual'?'[data-setting-section="trigger-stages"]':'[data-setting-section="trigger-digital"]');
        if(section){
          section.open=true;
          section.scrollIntoView({block:'nearest'});
        }
      });
    }
    if(key==='custom')return;
    const patch:Partial<Travel>=preset(key);
    if(!sony&&device)delete patch.effect;
    if(layerMode){delete patch.rule;delete patch.soft;}
    change(patch);
  }
  function copy(){
    const patch:Partial<Travel>={...value};
    if(!sony&&device)delete patch.effect;
    if(layerMode){delete patch.rule;delete patch.soft;}
    update(p=>writeSide(p,other,patch));
    setCopied(t('已复制到 {0}').replace('{0}',labels[other]));
  }
  function setShared(key:'trig_debounce_ms'|'trig_hysteresis',v:number){
    update(p=>{p.input={...inputConfig(p),[key]:v};});
  }
  const presets=(Object.keys(names) as Preset[]).filter(id=>sony||id!=='progressive');
  const dual=selected==='dual';
  const live=status?.device?.path===device?.path&&['running','observing'].includes(status?.state??'');
  const inputPath='input.';
  const skip=value.rule.includes('skip')&&!value.rule.startsWith('no_');
  return <div ref={root} data-trigger-page="" className={settingStyles.page}>
    <section className={styles.panel} aria-label="扳机实时输入">
      <div className={styles.head}>
        <h2>扳机行程与输出</h2>
        {!live&&<button type="button" className="secondary-btn" disabled={!preview.canObserve} onClick={preview.onObserve}>开始实时预览</button>}
      </div>
      <TravelPanel {...{profile,preview,side,select,labels,dirty,sony}}/>
      <p className={styles.note}>{profile.virtual_gamepad==='none'
        ?'当前为键鼠输出。预计输出只显示扳机行程换算，不会向游戏发送虚拟扳机输入。'
        :'预计输出按草稿行程计算，不含动作改键和防抖。映射运行时可查看实际虚拟手柄输出。'}</p>
      {sony&&<TriggerPreview key={preview.profileId+device?.path} {...preview} profile={profile}/>}
    </section>
    <section className={styles.panel} data-setting-section="trigger-input">
      <div className={styles.head}>
        <h2>{labels[side]}</h2>
        <div className={styles.tools}>
          <label><input type="checkbox" checked={linked} onChange={e=>{
            if(e.target.checked)copy();
            link(e.target.checked);
          }}/> 左右同步设置</label>
          <button type="button" disabled={linked} className="secondary-btn" onClick={copy}>{side==='left'?'复制到右扳机':'复制到左扳机'}</button>
          <button type="button" className="secondary-btn" onClick={()=>apply('standard')}>{linked?'恢复两侧默认':'恢复本侧默认'}</button>
        </div>
      </div>
      <p className={styles.note}>开启同步会把本侧设置复制到另一侧，不更改动作绑定。<span role="status">{copied}</span></p>
      <div className={styles.presets} role="group" aria-label="扳机预设">
        {presets.map(id=><button key={id} type="button" aria-pressed={id===selected} aria-label={t(names[id])}
          disabled={layerMode&&id==='dual'} onClick={()=>apply(id)}>
          <strong>{t(names[id])}</strong><span>{t(descriptions[id])}</span>
        </button>)}
      </div>
      {value.digital?<p className={styles.note}>{t('扣到 {0}% 时直接输出满值。').replace('{0}',String(pct(value.min+value.point*(value.max-value.min))))}</p>
        :<p className={styles.note}>{t('扣到 {0}% 时，模拟扳机达到满值。').replace('{0}',String(pct(value.max)))}</p>}
      <div className={settingStyles.fieldGrid}>
        {value.digital&&<Range label="触发位置" settingPath={inputPath+k.point} value={pct(value.point)} min={0} max={100} step={1} unit="%" onChange={n=>change({point:Math.round(n)/100})}/>}
        <Range label={dual?'全拉位置':'有效行程'} settingPath={inputPath+k.max} value={pct(value.max)}
          min={Math.ceil((value.min+0.01)*100-0.0001)} max={100} step={1} unit="%" onChange={n=>change({max:Math.round(n)/100})}/>
        <Range label="起始死区" settingPath={inputPath+k.min} value={pct(value.min)} min={0}
          max={Math.floor((value.max-0.01)*100+0.0001)} step={1} unit="%" onChange={n=>change({min:Math.round(n)/100})}/>
      </div>
      {sony&&selected==='short'&&value.effect.mode==='resistance'&&
        <Toggle label="阻力位置跟随有效行程" settingPath={'feedback.'+k.effect+'.sync'} value={value.effect.sync==='full'}
          onChange={on=>change({effect:{...value.effect,start:zones(value).from,sync:on?'full':'manual'}})}/>}
      {sony&&<AdaptiveTriggers side={side} value={value} change={change}/>}
    </section>

    <SettingSection id="trigger-stages" key={side+String(dual)} title="双阶段动作设置" defaultOpen={dual||selected==='custom'} summary={t(triggerModes[value.rule])}>
      {layerMode&&<div className="studio-actions">
        <p className={styles.note}>双段扳机规则只在基础层设置，所有配置层共用。</p>
        <button type="button" className="secondary-btn" onClick={onEditBase}>编辑基础层</button>
      </div>}
      <fieldset className="studio-content" disabled={layerMode}>
        <div className={settingStyles.fieldGrid}>
          {value.soft>=0&&<Range label="轻拉阈值" settingPath={'trigger_stages.'+k.soft} value={Math.round(value.soft*1000)/10} min={0} max={99.9} step={0.1} unit="%" onChange={n=>change({soft:n/100})}/>}
          <SettingField label="全拉时" path={'trigger_stages.'+k.rule}><label className="studio-field">全拉时
            <select value={value.rule} onChange={e=>change({rule:e.currentTarget.value as TriggerStageMode})}>
              {Object.entries(triggerModes).map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}
            </select>
          </label></SettingField>
          <Toggle label="随扳机移动触发轻拉" settingPath={'trigger_stages.'+k.soft} value={value.soft<0}
            onChange={on=>change({soft:on?-1:stageDefaults.soft_threshold})}/>
          {skip&&<Range label="快速全拉时间窗" settingPath="trigger_stages.skip_delay_ms" value={stages.skip_delay_ms} min={0} max={5000} step={1} unit=" ms" slider={false}
            onChange={skip_delay_ms=>update(p=>{p.trigger_stages={...stages,skip_delay_ms};})}/>}
        </div>
      </fieldset>
      <p className={styles.note}>
        {value.soft>=0&&t('轻拉位置 {0}%').replace('{0}',String(pct(softPoint(value))))}
        {value.soft>=0&&' · '}{value.rule==='no_full'?t('仅轻拉'):t('全拉位置 {0}%').replace('{0}',String(pct(value.max)))}
      </p>
      <StageBindings {...{profile,side,onEdit}}/>
    </SettingSection>
    <SettingSection id="trigger-digital" title="高级输入设置" defaultOpen={selected==='custom'} summary={value.digital?'数字扳机':'模拟扳机'}>
      <Toggle label="使用数字扳机" settingPath={inputPath+k.digital} value={value.digital} onChange={digital=>change({digital})}/>
      <p className={styles.note}>触发位置按有效行程计算。防抖参数与快速全拉时间窗由左右扳机共用。</p>
      <div className={settingStyles.fieldGrid}>
        <Range label="松开防抖缓冲" settingPath="input.trig_hysteresis" value={pct(input.trig_hysteresis)} min={0} max={50} step={1} unit="%" onChange={n=>setShared('trig_hysteresis',n/100)}/>
        <Range label="松开防抖时间" settingPath="input.trig_debounce_ms" value={input.trig_debounce_ms} min={native.trigger_debounce_ms} max={5000} step={1} unit=" ms" slider={false} onChange={n=>setShared('trig_debounce_ms',n)}/>
      </div>
    </SettingSection>
  </div>;
}
