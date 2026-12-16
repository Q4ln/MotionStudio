import {useEffect,useRef,useState} from 'react';
import {entireCurve,hoverAnchor,inView,pointerFraction,project,unproject,type CurveView,type Fraction} from './curve-viewport';
import styles from './MotionControls.module.css';

// Query the plotted function at the cursor's input, not the mouse's height.
// Track the pointer here so moving it does not re-render the editable handles.
export function CurveReadout({sample,format,view=entireCurve,anchors}:{
  sample:(x:number)=>number|undefined;
  format:(x:number,y:number)=>string;
  view?:CurveView;
  anchors?:readonly Fraction[];
}) {
  const layer=useRef<HTMLDivElement>(null);
  const [cursor,setCursor]=useState<{point:Fraction;width:number;height:number}>();
  useEffect(()=>{
    const area=layer.current!.parentElement!;
    const clear=()=>setCursor(undefined);
    function track(e:PointerEvent) {
      if(e.pointerType==='touch'||e.buttons)return clear();
      const box=layer.current!.getBoundingClientRect();
      const point=pointerFraction(box,e.clientX,e.clientY);
      setCursor(inView(point)?{point,width:box.width,height:box.height}:undefined);
    }
    area.addEventListener('pointermove',track);
    area.addEventListener('pointerleave',clear);
    area.addEventListener('pointerdown',clear);
    window.addEventListener('blur',clear);
    return ()=>{
      area.removeEventListener('pointermove',track);
      area.removeEventListener('pointerleave',clear);
      area.removeEventListener('pointerdown',clear);
      window.removeEventListener('blur',clear);
    };
  },[]);
  const hit=cursor&&anchors&&hoverAnchor(view,anchors,cursor.point,cursor.width,cursor.height);
  const x=hit?hit[0]:cursor?unproject(view,...cursor.point)[0]:0;
  const y=hit?hit[1]:cursor?sample(x):undefined;
  const p=y==null?null:project(view,x,y);
  const left=p?100*p[0]:0,top=p?100*(1-p[1]):0;
  return <div className={styles.curveHover} ref={layer} aria-hidden="true">
    {p&&inView(p)&&y!=null&&<>
      <i style={{left:left+'%'}}/><i style={{top:top+'%'}}/>
      <b style={{left:left+'%',top:top+'%'}}/>
      <span data-curve-readout className={styles.stickPlotValue} translate="no"
        data-edge={left<30?'left':left>70?'right':undefined} data-below={top<25}
        style={{left:left+'%',top:top+'%'}}>{format(x,y)}</span>
    </>}
  </div>;
}
