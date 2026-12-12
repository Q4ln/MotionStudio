import type {Profile} from './types';

// Only values that characterize a game's camera belong here. In particular,
// neither the controller's deadzones nor personal thumb curves are portable.
export function gameTuning(profile:Profile) {
  const g=profile.gyro,r=g.jsm_response;
  return {
    counts:g.counts_per_degree,maxSpeed:g.stick_full_scale_dps,
    curve:structuredClone(g.right_stick_curve??null),
    inner:r?.right_undeadzone_inner??0,outer:r?.right_undeadzone_outer??0,power:r?.right_unpower??0,
  };
}
export type GameCard={id:string;name:string;game:string;date:number;fov:number;notes:string;
  source:string;values:ReturnType<typeof gameTuning>};
export function withGame(profile:Profile,card:GameCard,mouse:boolean,pad:boolean){
  const next=structuredClone(profile),g=next.gyro,v=card.values;
  if(mouse)g.counts_per_degree=v.counts;
  if(pad){
    g.stick_full_scale_dps=v.maxSpeed;
    if(v.curve)g.right_stick_curve=structuredClone(v.curve);
    else delete g.right_stick_curve;
    g.jsm_response={...g.jsm_response,right_undeadzone_inner:v.inner,right_undeadzone_outer:v.outer,right_unpower:v.power};
  }
  return next;
}
