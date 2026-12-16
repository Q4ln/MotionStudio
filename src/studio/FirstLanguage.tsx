import {useId,useLayoutEffect,useRef} from 'react';
import type {Language} from '../i18n';
import {StudioIcon} from './StudioIcon';
import {useDialogMotion} from './useStudioMotion';
import styles from './FirstLanguage.module.css';

export function WorkspaceOpening() {
  return <div role="status" className={styles.opening}>
    <StudioIcon name="games" size={23}/>Motion Studio
    <span lang="en">Opening workspace…</span><span lang="zh-CN" translate="no">正在打开工作区…</span>
  </div>;
}

// Keep both language names readable regardless of the previous WebView locale.
export function FirstLanguage({busy,error,onChoose}:{busy:boolean;error:string;onChoose:(language:Language)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useId();
  const first:Language=navigator.language.toLowerCase().startsWith('zh')?'zh-CN':'en';
  const languages:Language[]=first==='en'?['en','zh-CN']:['zh-CN','en'];
  useLayoutEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  useDialogMotion(dialog,true,()=>{});
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={title} aria-busy={busy}
    onCancel={event=>event.preventDefault()}>
    <header><StudioIcon name="games" size={23}/>Motion Studio</header>
    <h2 id={title}><span lang="en">Choose your language</span><span lang="zh-CN" translate="no">选择语言</span></h2>
    <div className={styles.choices} data-pad-zone="dialog-body">
      {languages.map(language=><button key={language} lang={language} translate="no" type="button"
        disabled={busy} onClick={()=>onChoose(language)}>
        {language==='en'?'English':'简体中文'}<StudioIcon name="arrow" size={18}/>
      </button>)}
    </div>
    {error&&<p role="alert" className={styles.error}>
      <span lang="en">Could not save the language. Please try again.</span>
      <span lang="zh-CN" translate="no">无法保存语言设置，请重试。</span>
      <span translate="no">{error}</span>
    </p>}
    <footer><span lang="en">Change this later in More → Language.</span>
      <span lang="zh-CN" translate="no">之后可在「更多 → Language」中更改。</span>
    </footer>
  </dialog>;
}
