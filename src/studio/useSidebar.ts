import {useEffect,useState} from 'react';

export type SidebarMode='auto'|'expanded'|'dock';
const storageKey='motion-studio-sidebar';
const narrow='(max-width: 1279px)';

function initialMode(): SidebarMode|'first' {
  try {
    const saved=localStorage.getItem(storageKey);
    if(saved==='expanded'||saved==='dock'||saved==='auto')return saved;
    return 'first';
  } catch {return 'auto';}
}

export function useSidebar(){
  const [mode,setMode]=useState(initialMode);
  const [compact,setCompact]=useState(()=>window.matchMedia?.(narrow).matches??false);
  useEffect(()=>{
    const media=window.matchMedia(narrow);
    const resize=()=>{
      setCompact(media.matches);
      setMode(current=>current==='first'?'auto':current);
    };
    media.addEventListener('change',resize);
    return ()=>media.removeEventListener('change',resize);
  },[]);
  const preference=mode==='first'?'auto':mode;
  useEffect(()=>{
    try {localStorage.setItem(storageKey,preference);} catch { /* Retain the session preference. */ }
  },[preference]);
  const dock=mode==='dock'||(mode==='auto'&&compact);
  const toggle=()=>setMode(dock?'expanded':'dock');
  return {dock,toggle,preference,setMode};
}
