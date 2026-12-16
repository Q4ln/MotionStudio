import {useId, type ReactNode} from 'react';
import {useLanguage} from '../i18n';
import type {useCurveHandles} from './useCurveHandles';
import {CurveReadout} from './CurveReadout';
import {entireCurve,project,inView,maxZoom,zoomAt} from './curve-viewport';
import styles from './MotionControls.module.css';

const ticks = [0, 0.25, 0.5, 0.75, 1];
export const plotNumber = (value: number) => String(Number(value.toPrecision(5)));
type Plot = ReturnType<typeof useCurveHandles>;

export function CurvePlot({plot, title, xLabel, yLabel, formatX=plotNumber, formatY=plotNumber,
  label, valueText, fixed, showPoint, tangent, hint, legend, children, parameters=false, sample, readout}: {
  plot: Plot; title: string; xLabel: string; yLabel: string;
  formatX?: (value: number) => string; formatY?: (value: number) => string;
  sample?: (x:number)=>number|undefined; readout?:(x:number,y:number)=>string;
  label: (index: number) => string; valueText: (index: number) => string;
  showPoint?: (index: number) => boolean; tangent?: (index: number) => boolean;
  fixed?: (index: number) => boolean; hint: string; legend?: ReactNode; children: ReactNode; parameters?: boolean;
}) {
  useLanguage();
  const id = useId();
  const {visible, selected, range:[maxX,maxY], surface, dragging, handlers, setSelection,view,setView,zoomable,panning} = plot;
  const active = visible[selected];
  const location=(p:typeof active)=>project(view,p[0]/maxX,p[1]/maxY);
  const left=(p:typeof active)=>location(p)[0]*100;
  const top=(p:typeof active)=>(1-location(p)[1])*100;
  const {zoom}=view;
  function magnify(level:number){
    const center=location(active);
    const useSelected=inView(center)&&!fixed?.(selected)&&selected!==0;
    setView(zoomAt(view,level,useSelected?center:[0.5,0.5]));
  }
  return <figure className={styles.stickPlot} data-parameters={parameters || undefined} data-zoomed={zoom>1}>
    <figcaption className={styles.stickPlotCaption}><strong id={id}>{title}</strong>{legend}
      {zoomable&&<div className={styles.curveZoom} role="group" aria-label="曲线缩放">
        <button type="button" aria-label="缩小曲线" disabled={dragging||zoom===1} onClick={()=>magnify(zoom/2)}>−</button>
        <output aria-live="polite">{zoom}×</output>
        <button type="button" aria-label="放大曲线" disabled={dragging||zoom===maxZoom} onClick={()=>magnify(zoom*2)}>+</button>
        <button type="button" disabled={dragging||zoom===1} onClick={()=>setView(entireCurve)}>还原视图</button>
      </div>}
    </figcaption>
    <div className={styles.stickAxisTitle}>{yLabel}</div>
    <div className={styles.stickPlotFrame}>
      <div className={styles.stickYAxis} aria-hidden="true">{ticks.map(v=><span key={v} style={{bottom:v*100+'%'}}>{formatY((view.y+v/zoom)*maxY)}</span>)}</div>
      <div ref={surface} role="group" tabIndex={zoom>1?-1:undefined} aria-labelledby={id} aria-describedby={id+'-hint'} className={styles.stickPlotSurface}
        data-zoom={zoom} data-dragging={dragging} {...handlers}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className={styles.curveGrid} d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100"/>
          <g transform={zoom===1?undefined:'scale('+zoom+') translate('+(-100*view.x)+' '+(100*(view.y+1/zoom-1))+')'}>{children}</g>
        </svg>
        {visible.map((p,i)=>(!showPoint || showPoint(i)) && inView(location(p)) && <button key={i} type="button" className={styles.stickPlotPoint}
          style={{left:left(p)+'%', top:top(p)+'%'}} data-curve-point={i} data-fixed={fixed?.(i)} data-tangent={tangent?.(i) || undefined}
          aria-label={label(i)} title={tangent?.(i)||parameters?label(i):undefined} aria-pressed={i===selected}
          aria-keyshortcuts={parameters?'ArrowUp ArrowDown ArrowLeft ArrowRight':'ArrowUp ArrowDown ArrowLeft ArrowRight Delete'}
          onClick={e=>{if (e.detail===0) setSelection(i);}} onFocus={()=>setSelection(i)}/>)}
        {!dragging&&sample&&<CurveReadout view={view}
          anchors={parameters?undefined:visible.filter((_,i)=>!tangent?.(i)).map(p=>[p[0]/maxX,p[1]/maxY])}
          sample={x=>{
          const y=sample(x*maxX);
          return y==null?undefined:y/maxY;
        }} format={(x,y)=>readout?readout(x*maxX,y*maxY):formatX(x*maxX)+' → '+formatY(y*maxY)}/>}
        {dragging && !panning && active && <span aria-hidden="true" className={styles.stickPlotValue}
          data-edge={left(active)<15?'left':left(active)>85?'right':undefined} data-below={top(active)<18}
          style={{left:left(active)+'%', top:top(active)+'%'}}>{valueText(selected)}</span>}
      </div>
      <div className={styles.stickXAxis} aria-hidden="true">{ticks.map(v=><span key={v} style={{left:v*100+'%'}}>{formatX((view.x+v/zoom)*maxX)}</span>)}</div>
    </div>
    <div className={styles.stickAxisTitle}>{xLabel}</div>
    <p id={id+'-hint'} className={styles.hint}>{hint}{zoomable&&<>{' '}<span>Ctrl + 滚轮在光标处缩放，放大后拖动空白处平移。</span></>}</p>
  </figure>;
}
