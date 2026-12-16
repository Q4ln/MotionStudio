import {useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent} from 'react';
import {entireCurve,panBy,pointerFraction,reveal,unproject,zoomAt,type CurveView} from './curve-viewport';

export type CurveCoordinate = {readonly 0: number; readonly 1: number};
export type PlotRange = readonly [xMax: number, yMax: number];
type Picked<P> = {points: P[]; index: number};
type Options<P> = {
  points: P[];
  range: PlotRange;
  move: (points: P[], index: number, x: number, y: number) => P[];
  insert?: (points: P[], x: number, y: number) => Picked<P>;
  onEmptyPress?: (x: number, y: number) => void;
  onEmptyDoubleClick?: (x: number, y: number) => void;
  removePoint?: (points: P[], index: number) => Picked<P>;
  fixed?: (index: number, points: P[]) => boolean;
  removable?: (index: number, points: P[]) => boolean;
  onChange: (points: P[]) => void;
  keyStep?: (index: number, fine: boolean,zoom:number) => PlotRange;
  initialSelection?: number;
  contextKey?: string;
  zoomable?: boolean;
};
type Gesture<P> = Picked<P> & {
  pointer: number;
  startedAt: number;
  key: string;
  previous: number;
  start: PlotRange;
  startClient: readonly [number, number];
  moved: boolean;
  range: PlotRange;
};
type PlotEvent = PointerEvent<HTMLDivElement>;

function position(event: {currentTarget: HTMLDivElement; clientX: number; clientY: number}, [width, height]: PlotRange,view:CurveView): PlotRange {
  const box = event.currentTarget.getBoundingClientRect();
  const [x,y]=unproject(view,...pointerFraction(box,event.clientX,event.clientY));
  return [x*width,y*height];
}

/** Keep a drag local until release, including a point inserted by the same gesture. */
export function useCurveHandles<P extends CurveCoordinate>(options: Options<P>) {
  const {points, move, insert, fixed, removable, onChange} = options;
  const key = JSON.stringify([options.contextKey, points]);
  const [selection, setSelection] = useState(options.initialSelection ?? 0);
  const [working, setWorking] = useState<P[]>();
  const surface = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture<P> | null>(null);
  const pan=useRef<{pointer:number;key:string;view:CurveView;start:PlotRange;client:PlotRange;moved:boolean}|null>(null);
  const [panning,setPanning]=useState(false);
  const [view,setView]=useState(entireCurve);
  const frame = useRef<number>();
  const active = gesture.current?.key === key ? gesture.current : null;
  const visible = active && working ? working : points;
  const range = active?.range ?? options.range;
  const selected = active?.index ?? Math.min(selection, visible.length-1);

  function revealPoint(p:CurveCoordinate) {
    setView(old=>reveal(old,p[0]/range[0],p[1]/range[1]));
  }
  function selectAndFocus(index: number, next:readonly CurveCoordinate[]=visible) {
    if(next[index])revealPoint(next[index]);
    setSelection(index);
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      surface.current?.querySelector<HTMLButtonElement>('[data-curve-point="'+index+'"]')?.focus({preventScroll:true});
    });
  }
  function end() {
    const old = gesture.current??pan.current;
    pan.current=null;
    setPanning(false);
    gesture.current = null;
    setWorking(undefined);
    if (old && surface.current?.hasPointerCapture(old.pointer)) surface.current.releasePointerCapture(old.pointer);
  }
  function cancel() {
    if(pan.current){setView(pan.current.view);end();return;}
    if (!gesture.current) return;
    if (frame.current !== undefined) { cancelAnimationFrame(frame.current); frame.current = undefined; }
    setSelection(gesture.current.previous);
    end();
  }
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    };
  }, []);
  useEffect(() => {
    const current=gesture.current??pan.current;
    if(current&&current.key!==key) cancel();
  }, [key]);

  useEffect(()=>{
    const node=surface.current;
    if(!node||!options.zoomable)return;
    function wheel(e:WheelEvent){
      if(!(e.ctrlKey||e.metaKey)||!e.deltaY)return;
      e.preventDefault();
      if(gesture.current||pan.current||!node||node.closest('fieldset:disabled'))return;
      const anchor=pointerFraction(node.getBoundingClientRect(),e.clientX,e.clientY);
      const factor=e.deltaY<0?2:0.5;
      setView(old=>zoomAt(old,old.zoom*factor,anchor));
    }
    node.addEventListener('wheel',wheel,{passive:false});
    return ()=>node.removeEventListener('wheel',wheel);
  },[options.zoomable]);

  function remove(index: number) {
    if (!removable?.(index, points)) return;
    const next = options.removePoint?.(points,index) ?? {points:points.filter((_,i)=>i!==index), index:Math.min(index,points.length-2)};
    onChange(next.points);
    selectAndFocus(next.index,next.points);
  }
  function nearestPoint(container: HTMLDivElement, start: PlotRange, maxPx: number): number {
    const box = container.getBoundingClientRect();
    const distanceSq = (p: P) => ((p[0] - start[0]) * box.width / range[0]) ** 2 + ((p[1] - start[1]) * box.height / range[1]) ** 2;
    const buttons = container.querySelectorAll<HTMLButtonElement>('[data-curve-point]');
    let best = -1;
    let bestDist = (maxPx/view.zoom) ** 2;
    for (const button of Array.from(buttons)) {
      const i = Number(button.dataset.curvePoint);
      if (!points[i]) continue;
      const d = distanceSq(points[i]);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  function start(event: PlotEvent) {
    if (gesture.current || pan.current || !event.isPrimary || event.button !== 0 || event.currentTarget.closest('fieldset:disabled')) return;
    const start = position(event, range,view);
    const hit = (event.target as Element).closest<HTMLButtonElement>('[data-curve-point]');
    let picked: Picked<P> | undefined;
    if (hit) {
      const nearest = nearestPoint(event.currentTarget, start, Infinity);
      picked = {points, index: nearest >= 0 ? nearest : Number(hit.dataset.curvePoint)};
    } else {
      const nearby = nearestPoint(event.currentTarget, start, 20);
      if (nearby >= 0) picked = {points, index: nearby};
      else if(view.zoom>1){
        event.preventDefault();
        pan.current={pointer:event.pointerId,key,view,start,client:[event.clientX,event.clientY],moved:false};
        event.currentTarget.focus({preventScroll:true});
        event.currentTarget.setPointerCapture(event.pointerId);
        setPanning(true);
        return;
      }
      else if (insert) picked = insert(points, ...start);
      else if (options.onEmptyPress) { event.preventDefault(); options.onEmptyPress(...start); return; }
    }
    if (!picked || picked.index < 0) return;
    event.preventDefault();
    selectAndFocus(picked.index,picked.points);
    if (fixed?.(picked.index, picked.points)) return;
    gesture.current = {
      ...picked,
      start,
      startClient: [event.clientX, event.clientY],
      moved: false,
      range,
      key,
      pointer: event.pointerId,
      startedAt: event.timeStamp,
      previous: selected,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setWorking(picked.points);
  }
  function track(event: PlotEvent, finish: boolean) {
    const drag=pan.current;
    if(drag&&drag.pointer===event.pointerId){
      if(drag.key!==key||event.currentTarget.closest('fieldset:disabled')){cancel();return;}
      const dx=event.clientX-drag.client[0],dy=event.clientY-drag.client[1];
      if(Math.hypot(dx,dy)>=4)drag.moved=true;
      if(drag.moved){
        const box=event.currentTarget.getBoundingClientRect();
        setView(panBy(drag.view,dx/box.width,-dy/box.height));
      }
      if(finish){
        end();
        // A click without motion still inserts a knot in the linear editors.
        if(!drag.moved&&insert){
          const next=insert(points,...drag.start);
          if(next.index>=0){
            if(next.points.length!==points.length)onChange(next.points);
            selectAndFocus(next.index,next.points);
          }
        }
      }
      return;
    }
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    if (g.key !== key || event.currentTarget.closest('fieldset:disabled')) { cancel(); return; }
    if (!g.moved) {
      const movedPx = Math.hypot(event.clientX - g.startClient[0], event.clientY - g.startClient[1]);
      if (movedPx < 4) {
        if (finish) {
          end();
          if(g.points.length!==points.length)onChange(g.points);
        }
        return;
      }
      g.moved = true;
    }
    const [x,y] = position(event, g.range,view);
    const p = g.points[g.index];
    const nx = Math.max(view.x*g.range[0],Math.min((view.x+1/view.zoom)*g.range[0],p[0]+(x-g.start[0])));
    const ny = Math.max(view.y*g.range[1],Math.min((view.y+1/view.zoom)*g.range[1],p[1]+(y-g.start[1])));
    const next = move(g.points, g.index, nx, ny);
    if (finish) {
      end();
      if (JSON.stringify(next) !== JSON.stringify(points)) onChange(next);
    } else setWorking(next);
  }
  function doubleClick(event: MouseEvent<HTMLDivElement>) {
    if (!options.onEmptyDoubleClick || gesture.current || event.currentTarget.closest('fieldset:disabled')) return;
    const hit = (event.target as Element).closest<HTMLButtonElement>('[data-curve-point]');
    if (hit) return;
    const pos = position(event, range,view);
    if (nearestPoint(event.currentTarget, pos, 18) >= 0) return;
    event.preventDefault();
    options.onEmptyDoubleClick(...pos);
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if ((gesture.current||pan.current) && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); cancel(); return;
    }
    const hit = (event.target as Element).closest<HTMLButtonElement>('[data-curve-point]');
    if (!hit || hit.matches(':disabled') || gesture.current || pan.current || event.ctrlKey || event.altKey || event.metaKey) return;
    const index = Number(hit.dataset.curvePoint);
    const p = points[index];
    const increment = (event.shiftKey ? 0.001 : 0.01)/view.zoom;
    const [dx,dy] = options.keyStep?.(index, event.shiftKey,view.zoom) ?? [range[0]*increment, range[1]*increment];
    let next = points;
    switch (event.key) {
      case 'ArrowLeft': next = move(points, index, p[0]-dx, p[1]); break;
      case 'ArrowRight': next = move(points, index, p[0]+dx, p[1]); break;
      case 'ArrowDown': next = move(points, index, p[0], p[1]-dy); break;
      case 'ArrowUp': next = move(points, index, p[0], p[1]+dy); break;
      case 'Delete': case 'Backspace': remove(index); break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
    if (next !== points) {revealPoint(next[index]);onChange(next);}
  }
  return {
    visible, selected, range, dragging: !!active||panning, dragId:active?.startedAt, surface, setSelection, selectAndFocus, remove,
    view,panning,setView,zoomable:options.zoomable,revealPoint,
    handlers: {
      onPointerDown: start,
      onPointerMove: (e: PlotEvent) => track(e, false),
      onPointerUp: (e: PlotEvent) => track(e, true),
      onDoubleClick: doubleClick,
      onPointerCancel: (e: PlotEvent) => { if ((gesture.current??pan.current)?.pointer === e.pointerId) cancel(); },
      onLostPointerCapture: (e: PlotEvent) => { if ((gesture.current??pan.current)?.pointer === e.pointerId && !e.currentTarget.hasPointerCapture(e.pointerId)) cancel(); },
      onKeyDown: keys,
    },
  };
}
