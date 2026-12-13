import {getLanguage,t} from '../i18n';
import messages from '../locales/en-training-score.json';
import {compareScores} from './practice-score';
import type {Result} from './PracticeReport';
import {modes,trackingMode,type Score} from './range';
import styles from './TrainingScore.module.css';

// The signed plugin can also be installed on hosts predating these messages.
export function label(text:keyof typeof messages) {
  return getLanguage()==='en'?messages[text]:text;
}
const format=new Intl.NumberFormat('en-US');
const seconds=(duration:number)=>duration.toFixed(1)+' s';
const streak=(n:number,tracking:boolean)=>tracking?seconds(n):'×'+n;
const percent=(n:number)=>Math.round(100*n)+'%';

export function ScoreHud({score,tracking,duration}:{score:Score;tracking:boolean;duration:number}) {
  const left=Math.max(0,duration-score.time);
  return <div className={styles.hud}>
    <div><small>{label('得分')}</small><strong>{format.format(score.points)}</strong></div>
    <div className={left<=5?styles.ending:undefined}>
      <small>{label('剩余时间')}</small>
      <strong>{Math.floor(Math.ceil(left)/60)}:{String(Math.ceil(left)%60).padStart(2,'0')}</strong>
    </div>
    <div><small>{tracking?label('连续跟踪'):label('连击')}</small><strong>{streak(score.streak,tracking)}</strong></div>
    <i style={{transform:'scaleX('+(left/duration)+')'}}/>
  </div>;
}

export function ScoreSummary({result:r,history,retry,reset}:{
  result:Result;history:Result[];retry?:()=>void;reset:()=>void;
}) {
  const tracking=trackingMode(r.mode);
  const {last,best,record}=compareScores(r,history);
  const delta=last===undefined?undefined:r.points-last;
  return <div className={styles.overlay}>
    <div className={styles.card}>
      <header>
        <span>{t(modes[r.mode])} · {r.time} s</span>
        <b>{record?label('刷新最佳成绩'):t('本轮完成')}</b>
      </header>
      <div className={styles.points}>
        <strong>{format.format(r.points)}</strong>
        <span>{label('得分')}</span>
      </div>
      <div className={styles.comparison}>
        {delta===undefined?label('首轮成绩'):<>
          <span>{label('较上轮')} <b data-negative={delta<0}>{delta>0?'+':''}{format.format(delta)}</b></span>
          <span>{label('此前最佳')} {format.format(best!)}</span>
        </>}
      </div>
      <div className={styles.stats}>
        <div><small>{tracking?t('跟踪占比'):t('命中率')}</small>
          <b>{percent(tracking?r.tracking:r.hits/Math.max(1,r.attempts))}</b></div>
        <div><small>{tracking?label('最长跟踪'):label('最高连击')}</small><b>{streak(r.bestStreak,tracking)}</b></div>
        <div><small>{tracking?t('平均偏差'):t('平均定位')}</small>
          <b>{tracking?r.error.toFixed(2)+'°':r.hits?Math.round(r.meanMs)+' ms':'—'}</b></div>
      </div>
      <div className={styles.buttons}>
        <button onClick={reset}>{label('返回练习')}</button>
        {retry&&<button className={styles.retry} onClick={retry}>{label('再来一轮')}</button>}
      </div>
    </div>
  </div>;
}
