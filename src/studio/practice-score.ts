// Streaks are hits for discrete targets and uninterrupted seconds for tracking.
export type Points = {points: number; streak: number; bestStreak: number};
export function createPoints() {
  let points=0, streak=0, bestStreak=0;
  return {
    hit(success: boolean) {
      const delta=success ? 100+10*Math.min(streak,10) : -Math.min(50,points);
      points+=delta;
      streak=success?streak+1:0;
      bestStreak=Math.max(bestStreak,streak);
      return delta;
    },
    track(seconds: number, distanceInRadii: number) {
      if(seconds<=0)return;
      if(distanceInRadii>1){streak=0;return}
      streak+=seconds;
      bestStreak=Math.max(bestStreak,streak);
      // Integrate fractional points. Rounding each frame would reward some refresh rates.
      points+=seconds*(1000-500*Math.max(0,distanceInRadii));
    },
    snapshot():Points {
      return {points:Math.round(points),streak,bestStreak};
    },
  };
}

type Round = {
  profile:string; mode:string; time:number; input:string; source:string;
  fov:number; date:number; points?:number; finished:boolean;
};

export function matchingRounds<T extends Round>(current:T, history:T[]) {
  return history.filter(r=>r.finished && Number.isFinite(r.points) &&
    r.date<current.date && r.profile===current.profile && r.mode===current.mode &&
    r.time===current.time && r.fov===current.fov &&
    r.input===current.input && r.source===current.source)
    .sort((a,b)=>b.date-a.date);
}

export function compareScores(current:Round, history:Round[]) {
  const previous=matchingRounds(current,history);
  const last=previous[0]?.points;
  const best=previous.length?Math.max(...previous.map(r=>r.points!)):undefined;
  const record=current.points!==undefined && best!==undefined && current.points>best;
  return {last,best,record};
}
