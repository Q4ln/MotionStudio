import {useId,type ReactNode} from 'react';
import {StudioIcon,type StudioIconName} from './StudioIcon';
import s from './PreferenceGroup.module.css';

export function PreferenceGroup({id,title,icon,children,aside}:{
  id?:string;title:ReactNode;icon:StudioIconName;children:ReactNode;aside?:ReactNode
}){
  const label=useId();
  return <section id={id} className={s.group} aria-labelledby={label}>
    <div className={s.title}>
      <h2 id={label}><StudioIcon name={icon} size={18}/>{title}</h2>
      {aside}
    </div>
    <div className={s.body}>{children}</div>
  </section>;
}
