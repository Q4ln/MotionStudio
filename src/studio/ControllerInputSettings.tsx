import {useId,useState} from 'react';
import {Dialog, Range, Toggle} from './Controls';
import {deadzoneShapeKey, inputConfig, inputDeadzone, setInputDeadzone} from '../controller-input';
import {SegmentedControl} from './SegmentedControl';
import {t} from '../i18n';
import type {Profile, StickTuning, StickDirections} from '../types';
import native from '../native-input-defaults.json';
import styles from './MotionControls.module.css';
import {SettingField,SettingLabel,SettingSection,settingStyles,useSettingUiMode} from './SettingLayout';
import {basePad} from '../layers';
import {StickCurveSettings} from './StickCurveSettings';
import {StickOutputPreview,StickZoneControls,useStickZones} from './StickZones';
import {StickOverlapPreview} from './StickOverlapPreview';

type Props = {profile: Profile; update: (change: (profile: Profile) => void) => void};

function ShapeControl({label,path,amount,change,original=false}:{
  label:string; path:string; amount:number|null; change:(amount:number|null)=>void; original?:boolean;
}) {
  const value=amount==null?-1:Math.round(amount*100);
  const options = [[0,'圆形'],[50,'圆角矩形'],[100,'矩形']] as const;
  return <div className={styles.shapeControl}>
    {amount==null?<SettingField label={label} path={path}>
      <SettingLabel label={label}/>
      <small className={styles.originalBoundary}>保留原始行程，选择形状后可微调。</small>
    </SettingField>:<Range label={label} settingPath={path} value={value} min={0} max={100}
      unit="%" step={1} onChange={v=>change(v/100)}/>}
    <SegmentedControl aria-label={t(label)} value={value} compact>
      {original&&<button type="button" aria-pressed={value===-1} onClick={()=>change(null)}>原始</button>}
      {options.map(([amount,name])=><button key={name} type="button" aria-pressed={value===amount}
        onClick={()=>change(amount/100)}>{t(name)}</button>)}
    </SegmentedControl>
  </div>;
}

export function StickInputSettings({profile,update,axes,onMap}:Props & {axes?:number[];onMap?:(side:'left'|'right')=>void}) {
  const [trial,setTrial]=useState<{index:number;point:[number,number]}>();
  const readings=useStickZones(profile,axes,trial);
  const pro = useSettingUiMode() === 'pro';
  const zones=profile.stick_zones??{left_outer:0.85,right_outer:0.85,hysteresis:0.05};
  const bindings=profile.virtual_gamepad==='none'?[]:basePad(profile);
  const readingFor=(i:number)=>(axes?.length??0)>=4||trial?.index===i?readings?.[i]:undefined;
  const trialFor=(index:number)=>(point?:[number,number])=>setTrial(point?{index,point}:undefined);
  return <div className={settingStyles.page}>
  <SettingSection id="stick-deadzone" title="输入与死区" defaultOpen
    summary={<>左 {Math.round(inputDeadzone(profile,'left')*100)}% · 右 {Math.round(inputDeadzone(profile,'right')*100)}%{profile.stick_rebound_ms!=null?` · 防回弹 ${profile.stick_rebound_ms} ms`:''}</>}>
    <div className={styles.deadzonePair}>
      {(['left','right'] as const).map((side,i)=>{
        const shapeKey=deadzoneShapeKey(side);
        return <div key={side}>
          <strong>{side==='left'?'左摇杆':'右摇杆'}</strong>
          <div className={styles.stickTuning}>
            <StickZoneControls side={side} profile={profile} update={update}
              reading={readingFor(i)}
              trial={trial?.index===i} onTrial={trialFor(i)}
              onMap={onMap?()=>onMap(side):undefined} deadzone={
              <Range
                label={side==='left'?'左摇杆输入死区':'右摇杆输入死区'}
                settingPath={['input.'+(side==='left'?'deadzone_left':'deadzone_right'),...(profile.stick_mouse.stick===side?['stick_mouse.deadzone']:[])]}
                value={inputDeadzone(profile,side)*100} min={0} max={94} step={1} unit="%"
                onChange={v=>update(p=>setInputDeadzone(p,side,v/100))}/>}>
              <ShapeControl label={i===0?'左摇杆死区形状':'右摇杆死区形状'} path={'input.'+shapeKey}
                amount={profile.input?.[shapeKey]??0}
                change={v=>update(p=>{(p.input??=inputConfig(p))[shapeKey]=v??0;})}/>
            </StickZoneControls>
          </div>
        </div>;
      })}
    </div>
    <p className={styles.hint}>在输入图上拖动可试推，松开恢复实时输入。拖动左右控制点调整内圈和外圈。死区形状只改变中心附近的起步位置。</p>
    {pro&&<div className={styles.subGroup}>
      <Range label="切换防抖缓冲" settingPath="stick_zones.hysteresis" value={Math.round(zones.hysteresis*100)} min={0} max={9} step={1} unit="%" onChange={value=>update(p=>{p.stick_zones={...zones,hysteresis:value/100};})}/>
      <p className={styles.hint}>内圈和外圈都可绑定整圈或上下左右四个方向。切换防抖缓冲用于防止在边界附近反复触发。</p>
    </div>}
    {(pro || profile.stick_rebound_ms != null) && (
      <div className={styles.subGroup} data-setting-section="stick-rebound">
        <div className={settingStyles.fieldGrid}>
          <Toggle label="启用摇杆防回弹" settingPath="stick_rebound_ms" value={profile.stick_rebound_ms!=null}
            onChange={enabled=>update(p=>{p.stick_rebound_ms=enabled?40:null;})}/>
          {profile.stick_rebound_ms!=null&&<Range label="防回弹窗口" value={profile.stick_rebound_ms} min={10} max={150} step={5} unit=" ms" slider={false}
            onChange={ms=>update(p=>{p.stick_rebound_ms=ms;})}/>}
        </div>
        <p className={styles.hint}>抑制快速松杆时摇杆弹过中心引起的反向误触（默认关闭，有回弹漂移再开）。</p>
      </div>
    )}
  </SettingSection>
  <StickCurveSettings profile={profile} update={update}>
    <p className={styles.hint}>输出边界调整虚拟摇杆的斜向输出范围，不影响方向按键判定。拖动输出图可试推，预览不含游戏补偿和体感叠加。</p>
    <div className={styles.deadzonePair}>
      {(['left','right'] as const).map((side,i)=>{
        const tuning=profile.stick_curves?.[side]?.tuning;
        const mapped=bindings.some(b=>b.input.trim()===side+'_stick'&&['left_stick','right_stick'].includes(b.output));
        const path='stick_curves.'+side+'.tuning.';
        const set=(change:Partial<StickTuning>)=>update(p=>{
          p.stick_curves??={};
          const curve=p.stick_curves[side]??={mode:'linear'};
          curve.tuning={sensitivity:1,vertical_ratio:1,preserve_max:false,...curve.tuning,...change};
        });
        return <div key={side}>
          <strong>{side==='left'?'左摇杆':'右摇杆'}</strong>
          <div className={styles.stickTuning}>
            <StickOutputPreview reading={readingFor(i)} boundary={tuning?.output_square} onTrial={trialFor(i)}/>
            <div className={styles.zoneSliders}>
              <div className={styles.bindingScope} data-unused={!mapped}>
                <ShapeControl label={i===0?'左摇杆输出边界':'右摇杆输出边界'} path={path+'output_square'}
                  original amount={tuning?.output_square??null} change={v=>set({output_square:v})}/>
                <small className={styles.unusedNote}>未映射到虚拟摇杆，可预设边界。</small>
              </div>
              <Range label={i===0?'左摇杆灵敏度':'右摇杆灵敏度'} settingPath={path+'sensitivity'}
                value={Math.round((tuning?.sensitivity??1)*100)} min={10} max={200} step={1} unit="%"
                onChange={v=>set({sensitivity:v/100})}/>
              <Range label={i===0?'左摇杆垂直比例':'右摇杆垂直比例'} settingPath={path+'vertical_ratio'}
                value={Math.round((tuning?.vertical_ratio??1)*100)} min={10} max={200} step={1} unit="%"
                onChange={v=>set({vertical_ratio:v/100})}/>
              <Toggle label="推到底强制满速（100%）" settingPath={path+'preserve_max'}
                value={tuning?.preserve_max??false} onChange={v=>set({preserve_max:v})}/>
            </div>
          </div>
        </div>;
      })}
    </div>
    <p className={styles.hint}>灵敏度同时调整两个轴，垂直比例只调整上下。开启「推到底强制满速」后，摇杆推到底仍会达到 100%。</p>
    <p className={styles.hint}>应用于虚拟摇杆、摇杆鼠标和连续摇杆瞄准，不改变拨动角度和方向触发范围。</p>
  </StickCurveSettings>
  </div>;
}

export function StickDirectionContent({profile,update}:Props) {
  const c=inputConfig(profile);
  const directionId=useId();
  const defaultOverlap=Number((90-2*Math.atan(native.stick_direction_ratio)*180/Math.PI).toFixed(2));
  const inputs=[...profile.actions,...(profile.virtual_gamepad==='none'?[]:basePad(profile)),...(profile.layers??[])]
    .flatMap(row=>row.input.split(/[+|]/).map(part=>part.trim()));
  return <>
    <p className={styles.hint}>用于摇杆映射方向按键，例如 WASD。不会改变虚拟摇杆的模拟量输出。</p>
    <div className={settingStyles.fieldGrid}>
      {(['lstick_directions','rstick_directions'] as const).map((key,index)=>{
        const overlapKey=index===0?'lstick_overlap_degrees':'rstick_overlap_degrees';
        const degrees=c[overlapKey]??defaultOverlap;
        const label=index===0?'左摇杆方向判定':'右摇杆方向判定';
        const id=directionId+'-'+key;
        const prefix=index===0?'left_stick_':'right_stick_';
        const mapped=['up','down','left','right'].some(dir=>inputs.includes(prefix+dir));
        return <div key={key} className={styles.bindingScope} data-unused={!mapped}>
          <SettingField label={label} path={'input.'+key}>
            <div className={settingStyles.row}>
              <SettingLabel label={label} htmlFor={id}/>
              <select id={id} aria-label={label} value={c[key]??'axis_threshold'} onChange={event=>update(p=>{p.input={...inputConfig(p),[key]:event.target.value as StickDirections};})}>
                <option value="eight_way">八向重叠（适合 WASD）</option><option value="axis_threshold">按轴阈值</option>
              </select>
            </div>
          </SettingField>
          <small className={styles.unusedNote}>未绑定方向按键，可预设判定方式。</small>
          {c[key]==='eight_way'&&<>
            <Range label={index===0?'左摇杆斜向重叠角度':'右摇杆斜向重叠角度'} settingPath={'input.'+overlapKey}
              value={degrees} min={0} max={90} step={0.01} unit="°"
              onChange={value=>update(p=>{p.input={...inputConfig(p),[overlapKey]:value};})}/>
            <StickOverlapPreview degrees={degrees} label={index===0?'左摇杆方向区域预览':'右摇杆方向区域预览'}
              onReset={()=>update(p=>{p.input={...inputConfig(p),[overlapKey]:null};})}/>
          </>}
        </div>;
      })}
    </div>
    <p className={styles.hint}>八向重叠：斜推可同时按住两个方向键（如 W+D，适合移动）；按轴阈值：水平和垂直各自达到阈值才触发。</p>
    {(c.lstick_directions==='eight_way'||c.rstick_directions==='eight_way')&&<p className={styles.hint}>重叠角度越大，越容易斜向同时按住两键。0° 只触发单方向，默认约 36.87°。</p>}
  </>;
}

export function StickCalibrationSettings({profile,update}:Props) {
  const c=inputConfig(profile);
  const [radial,setRadial]=useState<{left:string;right:string}|null>(null);
  const [error,setError]=useState<string|null>(null);
  return <SettingSection id="stick-calibration" title="中心与圆周校准" summary="偏移补偿与方向倍率">
    <p className={styles.hint}>中心偏移使用右为正、上为正的坐标。补偿随当前配置保存。</p>
    <div className={settingStyles.fieldGrid}>
      {(['lstick_center','rstick_center'] as const).map((key,side)=>
        <SettingField key={key} label={side===0?'左摇杆中心偏移':'右摇杆中心偏移'} path={'input.'+key}>
          {[0,1].map(axis=><Range key={axis} settingPath={[]} slider={false}
            label={side===0?(axis===0?'左摇杆中心水平偏移':'左摇杆中心垂直偏移'):(axis===0?'右摇杆中心水平偏移':'右摇杆中心垂直偏移')}
            value={c[key][axis]} min={-1} max={1} step={0.001} onChange={value=>update(p=>{
              const input=inputConfig(p),center=[...input[key]];center[axis]=value;p.input={...input,[key]:center};
            })}/>)}
        </SettingField>)}
      {(['lstick_radial','rstick_radial'] as const).map((key,index)=><SettingField key={key}
        label={index===0?'左摇杆圆周倍率':'右摇杆圆周倍率'} path={'input.'+key}>
        <SettingLabel label={index===0?'左摇杆圆周倍率':'右摇杆圆周倍率'}/><p className={styles.hint}>{c[key].every(v=>v===1)?'无修正':'已自定义'}</p>
      </SettingField>)}
    </div>
    <button type="button" className="secondary-btn" onClick={()=>{
      setError(null);setRadial({left:JSON.stringify(c.lstick_radial),right:JSON.stringify(c.rstick_radial)});
    }}>编辑摇杆圆周校准</button>
    {radial&&<Dialog title="编辑摇杆圆周校准" onClose={()=>setRadial(null)} error={error??undefined}
      actions={<><button type="button" className="ghost-btn" onClick={()=>setRadial(null)}>取消</button><button type="button" className="primary-btn" onClick={()=>{
        try {
          const left:unknown=JSON.parse(radial.left),right:unknown=JSON.parse(radial.right);
          for(const values of [left,right])if(!Array.isArray(values)||values.length!==native.radial_buckets||values.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0.05||v>20))throw new Error('圆周校准需要 72 个 0.05–20 的有限倍率。');
          update(p=>{p.input={...inputConfig(p),lstick_radial:left as number[],rstick_radial:right as number[]};});setRadial(null);
        }catch(e){setError(String(e));}
      }}>完成</button></>}>
      <p>每个摇杆使用 72 个方向倍率，依次对应每 5° 的圆周采样。全为 1 表示不修正圆周。可粘贴已有校准数组。</p>
      <label className="studio-field">左摇杆圆周倍率<textarea aria-label="左摇杆圆周倍率" spellCheck={false} value={radial.left} onChange={e=>{setRadial({...radial,left:e.target.value});setError(null);}}/></label>
      <label className="studio-field">右摇杆圆周倍率<textarea aria-label="右摇杆圆周倍率" spellCheck={false} value={radial.right} onChange={e=>{setRadial({...radial,right:e.target.value});setError(null);}}/></label>
      <button type="button" className="secondary-btn" onClick={()=>{setRadial({left:JSON.stringify(Array(native.radial_buckets).fill(1)),right:JSON.stringify(Array(native.radial_buckets).fill(1))});setError(null);}}>恢复单位圆倍率</button>
    </Dialog>}
  </SettingSection>;
}
