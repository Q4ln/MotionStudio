import {useLayoutEffect,useRef,type RefObject} from 'react';

const ease='cubic-bezier(.2,.75,.25,1)';
export const reduceMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Move only the active marker, leaving the buttons and their focus targets in place.
export function useNavigationMotion<T extends HTMLElement=HTMLElement>(key:string, horizontal=false){
  const nav=useRef<T>(null);
  const content=useRef<HTMLDivElement>(null);
  const last=useRef<HTMLElement|null>(null);
  const previous=useRef(key);
  useLayoutEffect(()=>{
    const active=nav.current?.querySelector<HTMLElement>('button[aria-current="page"],button[aria-pressed="true"]')??null;
    const from=last.current;
    const changed=previous.current!==key;
    previous.current=key;
    last.current=active;
    if(!changed || reduceMotion()) return;
    let marker:Animation|undefined;
    let direction=0;
    if(active && from?.isConnected && from!==active){
      const a=from.getBoundingClientRect(), b=active.getBoundingClientRect();
      const delta=horizontal?a.left-b.left:a.top-b.top;
      direction=-Math.sign(delta);
      const scale=horizontal?a.width/b.width:a.height/b.height;
      if(Number.isFinite(scale) && (!horizontal || Math.abs(a.top-b.top)<2)){
        const axis=horizontal?'X':'Y';
        marker=active.animate([
          {transform:'translate'+axis+'('+delta+'px) scale'+axis+'('+scale+')'},
          {transform:'none'}
        ],{pseudoElement:'::before',duration:220,easing:ease});
      }
    }
    const fade=content.current?.animate([
      {opacity:.55,translate:(direction*10)+'px 0'}, {opacity:1,translate:'none'}
    ],{duration:165,easing:ease});
    return ()=>{marker?.cancel();fade?.cancel();};
  },[key,horizontal]);
  return {nav,content};
}

// Dismissal via Escape, gamepad Back and the close button shares a single
// transition. Submitting an action or navigating never waits for animation.
export function useDialogMotion(ref:RefObject<HTMLDialogElement>,open:boolean,onClose:()=>void){
  const closing=useRef<Animation>();
  const latest=useRef(onClose);
  latest.current=onClose;
  useLayoutEffect(()=>{
    const dialog=ref.current;
    if(!open || !dialog)return;
    const enter=reduceMotion()?undefined:dialog.animate([{opacity:0,scale:'.965',translate:'0 8px'},{opacity:1,scale:'1',translate:'0 0'}],
      {duration:175,easing:ease});
    return ()=>{
      enter?.cancel();
      delete dialog.dataset.dismissing;
      closing.current?.cancel();
      closing.current=undefined;
    };
  },[ref,open]);
  return ()=>{
    const dialog=ref.current;
    if(!dialog || closing.current)return;
    if(reduceMotion()){latest.current();return;}
    const exit=dialog.animate([{opacity:0,scale:'.975',translate:'0 5px'}],{duration:120,easing:'ease-in',fill:'forwards'});
    dialog.dataset.dismissing='';
    closing.current=exit;
    exit.onfinish=()=>{
      closing.current=undefined;
      delete dialog.dataset.dismissing;
      exit.cancel();
      latest.current();
    };
  };
}
