import {observeTrigger,type Probe} from './trigger-probe';
import {useCallback,useContext,useEffect,useRef,useState} from 'react';
import {TravelPanel} from './TravelPanel';
import type {PreviewProps} from './TriggerPreview';
import {useControllerLayout} from './ControllerLayoutPicker';
import {outputLabel,type Action,type Profile,type TriggerStageMode} from '../types';
import {t} from '../i18n';
import {inputConfig} from '../controller-input';
import native from '../native-input-defaults.json';
import {Range,Toggle} from './Controls';
import {SettingContext,SettingField,SettingSection,settingStyles} from './SettingLayout';
import type {MotionUpdate} from './AdvancedMotion';
import {defaultEffect,infer,keys,names,pct,preset,readSide,softPoint,stageDefaults,writeSide,
  type Change,type Preset,type Side,type Travel} from './trigger-model';
import styles from './TriggerSettings.module.css';

const descriptions:Record<Preset,string>={
  standard:'完整模拟行程',short:'轻扣即满值，物理行程不变',digital:'像按键一样触发',
  dual:'轻拉与全拉分开绑定',progressive:'越压阻力越大',custom:'自由微调各项参数',
};

type Props=PreviewProps & {onCenter?:(side:Side)=>void;profile:Profile;layerMode:boolean;update:MotionUpdate;onEditBase:()=>void;
  onEdit:(index:number|null,preset?:Partial<Action>)=>void;dirty:boolean};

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

export function TriggerSettings({profile,layerMode,update,onEditBase,onEdit,dirty,onCenter,...preview}:Props){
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
  const inferred=infer({...value,effect:defaultEffect});
  const selected=manual===side?'custom':inferred;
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
    delete patch.effect;
    if(layerMode){delete patch.rule;delete patch.soft;}
    change(patch);
  }
  function copy(){
    const patch:Partial<Travel>={...value};
    delete patch.effect;
    if(layerMode){delete patch.rule;delete patch.soft;}
    update(p=>writeSide(p,other,patch));
    setCopied(t('已复制到 {0}').replace('{0}',labels[other]));
  }
  function setShared(key:'trig_debounce_ms'|'trig_hysteresis',v:number){
    update(p=>{p.input={...inputConfig(p),[key]:v};});
  }
  const presets=(Object.keys(names) as Preset[]).filter(id=>id!=='progressive');
  const dual=selected==='dual';
  const live=!!device&&status?.device?.path===device.path&&['running','observing'].includes(status?.state??'');
  const [probes,setProbes]=useState<Record<Side,Probe>>({left:'unknown',right:'unknown'});
  const [expanded,setExpanded]=useState<Record<Side,boolean>>({left:false,right:false});
  const probe=probes[side];
  const testing=!['unknown','analog','binary'].includes(probe);
  const compact=probe==='binary'&&!expanded[side];
  useEffect(()=>{if(compact)link(false);},[compact]);
  const lastRaw=useRef<Record<Side,number|undefined>>({left:undefined,right:undefined});
  const onSample=useCallback((left?:number,right?:number)=>{
    lastRaw.current={left,right};
    setProbes(prev=>{
      const l=observeTrigger(prev.left,left),r=observeTrigger(prev.right,right);
      return l===prev.left&&r===prev.right?prev:{left:l,right:r};
    });
  },[]);
  useEffect(()=>{
    if(!live){
      setProbes({left:'unknown',right:'unknown'});
      setExpanded({left:false,right:false});
    }
  },[live]);
  useEffect(()=>{
    if(request?.tab==='triggers')setExpanded({left:true,right:true});
  },[request]);
  const inputPath='input.';
  const skip=value.rule.includes('skip')&&!value.rule.startsWith('no_');
  return <div ref={root} data-trigger-page="" className={settingStyles.page}>
    <section className={styles.panel} aria-label="扳机实时输入">
      <div className={styles.head}>
        <h2>扳机行程与输出</h2>
        {!live&&<button type="button" className="secondary-btn" disabled={!preview.canObserve} onClick={preview.onObserve}>开始实时预览</button>}
      </div>
      <TravelPanel {...{profile,preview,side,select,labels,dirty,sony:false,onSample:live?onSample:undefined}}/>
      <p className={styles.note}>{profile.virtual_gamepad==='none'
        ?'当前为键鼠输出。预计输出只显示扳机行程换算，不会向游戏发送虚拟扳机输入。'
        :'预计输出按草稿行程计算，不含动作改键和防抖。映射运行时可查看实际虚拟手柄输出。'}</p>
      {sony&&onCenter&&<div className={styles.probe}>
        <span>{t('需要物理阻力？在 DualSense 控制中心设置自适应扳机。')}</span>
        <button type="button" className="secondary-btn" onClick={()=>onCenter(side)}>自适应扳机 · DualSense 控制中心</button></div>}
    </section>
    <section className={styles.panel} data-setting-section="trigger-input">
      <div className={styles.head}>
        <h2>{labels[side]}</h2>
        {!compact&&<div className={styles.tools}>
          <label><input type="checkbox" checked={linked} onChange={e=>{
            if(e.target.checked)copy();
            link(e.target.checked);
          }}/> 左右同步设置</label>
          <button type="button" disabled={linked} className="secondary-btn" onClick={copy}>{side==='left'?'复制到右扳机':'复制到左扳机'}</button>
          <button type="button" className="secondary-btn" onClick={()=>apply('standard')}>{linked?'恢复两侧默认':'恢复本侧默认'}</button>
        </div>}
      </div>
      {live&&<div className={styles.probe}>
        <span role="status">{probe==='analog'?t('模拟输入 · 已检测到中间行程'):
          probe==='binary'?t('可能是数字输入 · 两次按放都只检测到松开和按到底。'):
          !testing?t('输入类型待确认，可缓慢按下当前扳机测试。'):
          probe==='release'||probe==='down'||probe==='second'?t('请完全松开当前扳机。'):
          probe==='again'?t('请再缓慢按到底，然后松开。'):t('请缓慢按到底，然后松开。')}</span>
        {probe==='binary'&&<button type="button" className="ghost-btn" onClick={()=>setExpanded(p=>({...p,[side]:!p[side]}))}>
          {expanded[side]?t('收起模拟设置'):t('显示全部设置')}</button>}
        <button type="button" className="secondary-btn" onClick={()=>{
          setProbes(p=>({...p,[side]:testing?'unknown':(lastRaw.current[side]??1)<=0.02?'ready':'release'}));
          setExpanded(p=>({...p,[side]:false}));
        }}>{testing?t('取消测试'):probe==='unknown'?t('测试输入类型'):t('重新测试')}</button>
      </div>}
      {compact?<div className={styles.bindings}>
        <p className={styles.note}>{t('只有开关信号时，可绑定按键或动作层并调整松开防抖。短行程和双阶段需要模拟输入。原设置已保留。')}</p>
        <div>{profile.actions.map((a,i)=>a.input===side+'_trigger'&&<button type="button" key={i} className="secondary-btn" onClick={()=>onEdit(i)}>{a.name} · {outputLabel(a.output)}</button>)}
          <button type="button" className="secondary-btn" onClick={()=>onEdit(null,{input:side+'_trigger',name:labels[side]})}>添加动作</button>
        </div>
      </div>:<>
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
      </>}
    </section>

    {!compact&&<SettingSection id="trigger-stages" key={side+String(dual)} title="双阶段动作设置" defaultOpen={dual||selected==='custom'} summary={t(triggerModes[value.rule])}>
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
    </SettingSection>}
    <SettingSection id="trigger-digital" key={String(compact)} title="高级输入设置" defaultOpen={compact||selected==='custom'} summary={compact?t('松开防抖'):value.digital?'数字扳机':'模拟扳机'}>
      {!compact&&<><Toggle label="使用数字扳机" settingPath={inputPath+k.digital} value={value.digital} onChange={digital=>change({digital})}/>
      <p className={styles.note}>触发位置按有效行程计算。防抖参数与快速全拉时间窗由左右扳机共用。</p></>}
      <div className={settingStyles.fieldGrid}>
        <Range label="松开防抖缓冲" settingPath="input.trig_hysteresis" value={pct(input.trig_hysteresis)} min={0} max={50} step={1} unit="%" onChange={n=>setShared('trig_hysteresis',n/100)}/>
        <Range label="松开防抖时间" settingPath="input.trig_debounce_ms" value={input.trig_debounce_ms} min={native.trigger_debounce_ms} max={5000} step={1} unit=" ms" slider={false} onChange={n=>setShared('trig_debounce_ms',n)}/>
      </div>
    </SettingSection>
  </div>;
}
