import {lazy} from 'react';
import {PluginRuntime} from './PluginRuntime';

// Share the host's controller renderer and model assets with the device preview.
const Model=lazy(()=>import('./FloatingControllerModel'));
export function OverlayWindow({view}:{view:'obs'|'desktop'|'map'|'tune'}){
  return <PluginRuntime id="overlay" surface={view==='obs'?'obs':'window'}>
    {Overlay=><Overlay view={view} Model={Model}/>}
  </PluginRuntime>;
}
