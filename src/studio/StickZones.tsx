import {useMemo, useRef, type ReactNode, type PointerEvent} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {deadzoneShapeKey,inputDeadzone} from '../controller-input';
import {t} from '../i18n';
import type {Profile, StickRegion, StickZones} from '../types';
import {Range} from './Controls';
import {useCurvePreview} from './useCurvePreview';
import styles from './MotionControls.module.css';

type Side = 'left' | 'right';
type Point = [number,number];
type Reading = {point:Point; output:Point; region:StickRegion; sector:string|null};
type Update = (change:(p:Profile)=>void)=>void;
const defaults:StickZones = {left_outer:.85, right_outer:.85, hysteresis:.05};
const regionNames = {center:'中心死区', inner:'内圈', normal:'普通区域', outer:'外圈'};
const arrows:Record<string,string> = {up:'↑', right:'→', down:'↓', left:'←'};
const percent = (v:number) => Math.round(v*1000)/10;

// Both tabs inspect the same native calibration and area layout. Queue only the
// latest UI sample, never one request per event from the physical controller.
export function useStickZones(profile:Profile, axes?:number[], trial?:{index:number;point:Point}) {
  const input = profile.input;
  const zones = profile.stick_zones ?? defaults;
  const left = inputDeadzone(profile,'left'), right = inputDeadzone(profile,'right');
  const simulated=trial?.index;
  const calibration = useMemo(()=>({
    lstick_center: simulated===0?undefined:input?.lstick_center, lstick_radial: simulated===0?undefined:input?.lstick_radial,
    rstick_center: simulated===1?undefined:input?.rstick_center, rstick_radial: simulated===1?undefined:input?.rstick_radial,
    lstick_deadzone_square:input?.lstick_deadzone_square, rstick_deadzone_square:input?.rstick_deadzone_square,
  }),[input,simulated]);
  const curves=profile.stick_curves;
  const settings = useMemo(()=>JSON.stringify([zones,left,right,calibration,curves,simulated]),[zones,left,right,calibration,curves,simulated]);
  const point = axes && axes.length>=4 ? axes.slice(0,4) : trial?[0,0,0,0]:undefined;
  if(trial)point?.splice(2*trial.index,2,...trial.point);
  const last = useRef<{settings:string; regions:StickRegion[]}>();
  const reply = useCurvePreview(point ? settings+point.join(',') : undefined,async()=>{
    const previous = last.current?.settings===settings ? last.current.regions : ['center','center'];
    const readings = await invoke<Reading[]>('preview_stick_zones',{
      axes:point, input:calibration, zones, deadzones:[left,right], previous,curves,
    });
    last.current={settings,regions:readings.map(r=>r.region)};
    return readings;
  });
  return point && reply?.key.startsWith(settings) ? reply.data : undefined;
}

// Each zone threshold is a fraction of the travel remaining past the
// direction-dependent deadzone. Native FlexInput supplies the contour.
export function useStickContour(square:number,dz:number){
  const key=square>0&&dz>0?String(square):undefined;
  const reply=useCurvePreview(key,()=>invoke<number[]>('preview_stick_radii',{square}));
  const radii=key&&reply?.key===key?reply.data:undefined;
  return useMemo(()=> (travel:number)=>{
    if(!radii?.length){
      const r=travel*100;
      return `M0 ${-r}a${r} ${r} 0 1 1 0 ${2*r}a${r} ${r} 0 1 1 0 ${-2*r}Z`;
    }
    const fraction=Math.max(0,(travel-dz)/(1-dz));
    return radii.map((unit,i)=>{
      const cutoff=Math.min(.99,dz*unit);
      const r=100*(cutoff+(1-cutoff)*fraction);
      const angle=i*2*Math.PI/radii.length;
      return (i?'L':'M')+(r*Math.sin(angle)).toFixed(2)+' '+(-r*Math.cos(angle)).toFixed(2);
    }).join('')+'Z';
  },[radii,dz]);
}

function trialPoint(p:DOMPoint):Point {
  const limit=Math.max(100,Math.hypot(p.x,p.y));
  return [p.x/limit,p.y/limit];
}

function OutputValues({reading}:{reading?:Reading}){
  const [ox,oy]=reading?.output??[0,0];
  return <span>{reading?.output?`X ${percent(ox)}%　Y ${percent(-oy)}%`:'X —　Y —'}</span>;
}

export function StickOutputPreview({boundary,reading,onTrial}:{
  boundary?:number|null; reading?:Reading; onTrial:(point?:Point)=>void;
}){
  const [ox,oy]=reading?.output??[0,0];
  function move(e:PointerEvent<SVGSVGElement>){
    const matrix=e.currentTarget.getScreenCTM();
    if(matrix&&e.currentTarget.hasPointerCapture(e.pointerId)){
      onTrial(trialPoint(new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())));
    }
  }
  return <div className={styles.stickPreview}>
      <strong>摇杆输出预览</strong>
      <svg className={styles.zoneOutput} viewBox="-115 -115 230 230" aria-hidden="true"
        onPointerDown={e=>{
          if(e.button!==0||!e.isPrimary)return;
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={move} onLostPointerCapture={()=>onTrial()}>
        <rect x="-100" y="-100" width="200" height="200" fill="none" stroke="var(--border-strong)" strokeDasharray="4 4"/>
        {boundary==null?<circle r="100" fill="none" stroke="var(--text-muted)" strokeDasharray="6 4"/>:
          <rect x="-100" y="-100" width="200" height="200" rx={100*(1-boundary)}
            fill="var(--accent)" fillOpacity=".09" stroke="var(--accent)" strokeWidth="2"/>}
        <path d="M-100 0H100 M0 -100V100" stroke="var(--text-muted)" opacity=".55"/>
        {reading?.output&&<>
          <line x2={ox*100} y2={oy*100} stroke="var(--accent)" strokeWidth="2"/>
          <circle cx={ox*100} cy={oy*100} r="6" fill="var(--accent)" stroke="var(--bg-2)" strokeWidth="2"/>
        </>}
      </svg>
      <OutputValues reading={reading}/>
  </div>;
}

export function StickZoneControls({profile,side,update,reading,onMap,deadzone,children,onTrial,trial}:{
  onTrial:(point?:Point)=>void; trial:boolean;
  deadzone:ReactNode; children:ReactNode;
  profile:Profile; side:Side; update:Update; reading?:Reading; onMap?:()=>void;
}) {
  const left=side==='left';
  const innerKey=left?'left_inner':'right_inner', outerKey=left?'left_outer':'right_outer';
  const zones=profile.stick_zones??defaults;
  const dz=inputDeadzone(profile,side);
  const square=profile.input?.[deadzoneShapeKey(side)]??0;
  const contour=useStickContour(square,dz);
  // The profile stores fractions of usable travel, as in existing profiles.
  // Controls and circles both display calibrated travel including the deadzone.
  const physical=(v:number)=>100*(dz+(1-dz)*v);
  const outer=physical(zones[outerKey]);
  const inner=physical(Math.min(zones[innerKey]??zones[outerKey],zones[outerKey]));
  const linked=inner>=outer;
  const paths=useMemo(()=>({
    center:contour(dz),inner:contour(inner/100),outer:contour(outer/100),
  }),[contour,dz,inner,outer]);
  const setRadius=(kind:'inner'|'outer', pct:number)=>update(draft=>{
    const z=draft.stick_zones??={...defaults};
    const normalized=Math.min(1,Math.max(0,(pct/100-dz)/(1-dz)));
    if(kind==='inner'){
      if(pct>=percent(outer/100)) delete z[innerKey];
      else z[innerKey]=Math.min(normalized,z[outerKey]);
    }else{
      z[outerKey]=Math.max(.1,normalized,linked?0:(z[innerKey]??0));
      if(linked || (z[innerKey]??0)>=z[outerKey]) delete z[innerKey];
    }
  });
  const drag=useRef<'inner'|'outer'|'trial'>();
  function move(event:PointerEvent<SVGSVGElement>){
    const svg=event.currentTarget;
    const matrix=svg.getScreenCTM();
    if(!drag.current || !svg.hasPointerCapture(event.pointerId) || !matrix) return;
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    if(drag.current==='trial'){
      onTrial(trialPoint(p));
    }else setRadius(drag.current,Math.round(Math.hypot(p.x,p.y)));
  }
  const [x,y]=reading?.point??[0,0];
  const radius=Math.hypot(x,y);
  const scale=100/Math.max(1,radius);
  const direction=arrows[reading?.sector?.split('_').at(-1)??'']??'';
  return <>
    <div className={styles.stickPreview}>
      <strong>{trial?'试推输入':'摇杆输入'}</strong>
      <svg className={styles.zoneInput} viewBox="-115 -115 230 230" aria-hidden="true"
        onPointerDown={e=>{
          if(e.button!==0||!e.isPrimary||drag.current)return;
          drag.current='trial';
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={move} onLostPointerCapture={()=>{
          if(drag.current==='trial')onTrial();
          drag.current=undefined;
        }}>
        <circle r="100" fill="var(--zone-outer)" stroke="var(--edge-outer)"/>
        <path d={paths.outer} fill="var(--zone-normal)" stroke="var(--edge-outer)" strokeWidth="1.5"/>
        <path d={paths.inner} fill="var(--zone-inner)" stroke="var(--edge-inner)"
          strokeDasharray={linked?'5 5':undefined} strokeWidth="1.5"/>
        <path d="M-70.71 -70.71L70.71 70.71 M70.71 -70.71L-70.71 70.71" stroke="var(--text-muted)" opacity=".55" strokeDasharray="3 3"/>
        {dz>0&&<path d={paths.center} fill="var(--zone-center)" stroke="var(--edge-center)"/>}
        <path d="M-4 0H4 M0 -4V4" stroke="var(--center-mark)"/>
        {reading && <g pointerEvents="none">
          <line x2={x*scale} y2={y*scale} stroke="currentColor" strokeWidth="1.5"/>
          <circle cx={x*scale} cy={y*scale} r="5" fill="white" stroke="#17201d" strokeWidth="2"/>
        </g>}
        {(['inner','outer'] as const).map(kind=>
          <g key={kind} className={styles.zoneHandle} transform={'translate('+(kind==='inner'?-inner:outer)+' 0)'}
            onPointerDown={e=>{
              if(e.button!==0 || !e.isPrimary || e.currentTarget.closest('fieldset[disabled]'))return;
              e.preventDefault();
              e.stopPropagation();
              drag.current=kind;
              e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
            }}>
            <circle r="13" fill="transparent"/>
            <circle r="6" stroke="var(--bg-1)" strokeWidth="2" fill={kind==='inner'?'var(--edge-inner)':'var(--edge-outer)'}/>
          </g>)}
      </svg>
      <div className={styles.zoneLegend}>
        {(['center','inner','normal','outer'] as const).map(zone=>
          zone==='normal' && linked ? null :
          <span key={zone} data-zone={zone} aria-current={reading?.region===zone}>{t(regionNames[zone])}</span>
        )}
      </div>
      {reading ? <strong>{percent(radius)}% · {t(regionNames[reading.region])} {direction}</strong> : <span>等待手柄输入</span>}
      {onMap&&<button type="button" className="ghost-btn" onClick={onMap}>{left?'设置左摇杆映射':'设置右摇杆映射'} ↗</button>}
    </div>
    <div className={styles.zoneSliders}>
      {deadzone}
      {children}
      <Range label={left?'左摇杆内圈上限':'右摇杆内圈上限'} settingPath={'stick_zones.'+innerKey}
        min={percent(dz)} max={percent(outer/100)} step={0.1} unit="%" value={percent(inner/100)}
        onChange={v=>setRadius('inner',v)}/>
      <Range label={left?'左摇杆外圈阈值':'右摇杆外圈阈值'} settingPath={'stick_zones.'+outerKey}
        min={Math.max(linked?0:percent(inner/100),percent(physical(.1)/100))} max={100} step={0.1} unit="%" value={percent(outer/100)}
        onChange={v=>setRadius('outer',v)}/>
      <small>{linked?'内圈跟随外圈，调低内圈上限可分开。':'两圈之间不触发区域动作。'}</small>
    </div>
  </>;
}
