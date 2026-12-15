import {useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {gameOf} from '../game-library';
import {t} from '../i18n';
import type {Entry, GameDetection, GameLink, LibraryGame, Settings} from '../types';
import launchers from '../../crates/engine/src/game_launchers.json';
import {Dialog} from './Controls';
import {PreferenceGroup} from './PreferenceGroup';
import {StudioIcon} from './StudioIcon';
import prefs from './PreferenceGroup.module.css';
import tabs from './SystemTabs.module.css';
import s from './GameDetectionSettings.module.css';

const defaults:GameDetection = {enabled:false, auto_start:false, on_blur:'keep', on_exit:'restore', desktop_profile:'', links:[]};
const entryLabels = {default:'游戏默认配置', last:'上次手动选择的配置', specific:'指定配置'};
const filename = (path:string) => path.split(/[\\/]/).pop() ?? '';
const normalize = (path:string) => path.trim().replace(/^"(.*)"$/, '$1').replaceAll('/', '\\')
  .replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
const identity = (path:string) => normalize(path).toLowerCase();

function LinkDialog({game,choices,current,entries,detection,busy,onClose,onSave}:{
  game:LibraryGame; choices:LibraryGame[]; current?:GameLink; entries:Entry[]; detection:GameDetection;
  busy:boolean; onClose:()=>void; onSave:(detection:GameDetection)=>Promise<void>;
}) {
  const [draft,setDraft] = useState<GameLink>(current ?? {game_id:game.id,executables:[],entry:'default',profile_id:''});
  const [pending,setPending] = useState('');
  const [windows,setWindows] = useState<string[]>();
  const [working,setWorking] = useState(false);
  const [error,setError] = useState('');
  const locked = busy || working;
  const selected = choices.find(item=>item.id===draft.game_id);
  const profiles = entries.filter(entry=>selected?.profile_ids.includes(entry.id));
  const validProfile = profiles.length>0 && (draft.entry!=='specific' || profiles.some(entry=>entry.id===draft.profile_id));
  const withProgram = (input:string) => {
    const path = normalize(input);
    const key = identity(path);
    const name = filename(key);
    if (!/^.+\.exe$/.test(name) || /[<>"|?*]/.test(key) ||
        (key.includes('\\') && !/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+\\)/.test(key)) || key.replace(/^[a-z]:\\/,'').includes(':')) {
      setError('请输入以 .exe 结尾的程序名或完整路径。'); return;
    }
    if (launchers.includes(name)) {
      setError('请选择游戏本身的程序，跳过平台启动器和系统进程。'); return;
    }
    if (draft.executables.some(value=>identity(value)===key)) {
      setError('已添加此程序。'); return;
    }
    if (detection.links.some(link=>link.game_id!==draft.game_id && link.executables.some(value=>identity(value)===key))) {
      setError('此程序已关联其他游戏，请先解除原关联。'); return;
    }
    setError('');
    return {...draft,executables:[...draft.executables,path]};
  };
  function add(input:string,fromField=false) {
    const next = withProgram(input);
    if (!next) return;
    setDraft(next);
    if (fromField) setPending('');
    setWindows(undefined);
  }
  async function choose(source:'windows'|'file') {
    setError(''); setWorking(true);
    try {
      if (source==='windows') {
        const paths = await invoke<string[]>('list_game_windows');
        setWindows(paths.filter(path=>!launchers.includes(filename(identity(path)))));
      } else {
        const path = await invoke<string|null>('choose_game_executable');
        if (path) add(path);
      }
    } catch (e) { setError(String(e)); }
    finally { setWorking(false); }
  }
  async function save() {
    if (locked || !validProfile) return;
    const next = pending.trim() ? withProgram(pending) : draft;
    if (!next?.executables.length) return;
    const links = current ? detection.links.map(link=>link.game_id===current.game_id ? next : link) : [...detection.links,next];
    setError(''); setWorking(true);
    try { await onSave({...detection,links}); onClose(); }
    catch (e) { setError(String(e)); }
    finally { setWorking(false); }
  }
  return <Dialog title={current ? '编辑游戏关联' : '关联游戏'} onClose={()=>{if(!locked)onClose();}} error={error}
    onSubmit={()=>void save()} actions={<>
      <button type="button" className="secondary-btn" disabled={locked} onClick={onClose}>取消</button>
      <button type="submit" className="primary-btn" disabled={locked || !validProfile || (!draft.executables.length && !pending.trim())}>保存</button>
    </>}>
    <div className={s.editor}>
      <label className={prefs.field}>游戏分组<select value={draft.game_id} disabled={locked || choices.length===1}
        onChange={event=>setDraft({...draft,game_id:event.target.value,entry:'default',profile_id:''})}>
        {choices.map(item=><option key={item.id} value={item.id} translate="no">{item.name}</option>)}
      </select></label>
      <label className={prefs.field}>进入游戏时<select value={draft.entry} disabled={locked}
        onChange={event=>setDraft({...draft,entry:event.target.value as GameLink['entry'],
          profile_id:event.target.value==='specific' ? profiles[0]?.id ?? '' : ''})}>
        <option value="default">{entryLabels.default}</option>
        <option value="last">{entryLabels.last}</option>
        <option value="specific">{entryLabels.specific}</option>
      </select></label>
      {draft.entry==='specific' && <label className={prefs.field}>指定配置<select value={draft.profile_id} disabled={locked}
        onChange={event=>setDraft({...draft,profile_id:event.target.value})}>
        {profiles.map(entry=><option key={entry.id} value={entry.id} translate="no">{entry.profile.name}</option>)}
      </select></label>}
      <h3>游戏程序</h3>
      <p>优先匹配完整路径。只填写程序名时，任何目录下的同名程序都会匹配。</p>
      {draft.executables.map(path=><div key={path} className={s.program}>
        <span translate="no">{path}</span>
        <button className="ghost-btn" type="button" disabled={locked} onClick={()=>{
          setDraft({...draft,executables:draft.executables.filter(value=>path!==value)});setError('');
        }}>移除</button>
      </div>)}
      <div className={s.sources}>
        <button type="button" className="secondary-btn" disabled={locked} onClick={()=>void choose('windows')}>
          <StudioIcon name={windows?'refresh':'overview'} size={15}/>{windows?'刷新窗口列表':'从运行中的窗口选择'}
        </button>
        <button type="button" className="secondary-btn" disabled={locked} onClick={()=>void choose('file')}>
          <StudioIcon name="folder" size={15}/>选择 .exe 文件
        </button>
      </div>
      {windows && <>
        {!!windows.length && <div className={s.windows}>{windows.map(path=><button type="button" key={path} disabled={locked}
          onClick={()=>add(path)}><strong translate="no">{filename(path)}</strong><span translate="no">{path}</span></button>)}</div>}
        <p>找不到游戏窗口时，可选择游戏文件或手动输入程序名。</p>
      </>}
      <div className={s.manual}>
        <input type="text" aria-label="程序名或完整路径" placeholder="输入程序名或完整路径，例如 Game.exe" disabled={locked}
          value={pending} onChange={event=>{setPending(event.target.value);setError('');}}
          onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();if(pending.trim())add(pending,true);}}}/>
        <button type="button" className="secondary-btn" disabled={locked || !pending.trim()} onClick={()=>add(pending,true)}>添加</button>
      </div>
      {!detection.enabled && <p>保存后请开启「根据前台游戏自动切换配置」。</p>}
    </div>
  </Dialog>;
}

export function GameDetectionSettings({entries,settings,busy,onChange,onSave,preferredGame,linkGame,setLinkGame}:{
  entries:Entry[]; settings:Settings; busy:boolean; onChange:(patch:Partial<Settings>)=>void;
  onSave:(detection:GameDetection)=>Promise<void>; preferredGame:string; linkGame?:string; setLinkGame:(id?:string)=>void;
}) {
  const games = settings.games ?? [];
  const detection = settings.game_detection ?? defaults;
  const [remove,setRemove] = useState<LibraryGame>();
  const [error,setError] = useState('');
  const available = games.filter(game=>entries.some(entry=>game.profile_ids.includes(entry.id)));
  const unlinked = available.filter(game=>!detection.links.some(link=>link.game_id===game.id));
  const initial = unlinked.find(game=>game.id===preferredGame) ?? unlinked[0];
  const editing = games.find(game=>game.id===linkGame);
  const current = detection.links.find(link=>link.game_id===linkGame);
  const desktop = detection.on_blur==='desktop' || detection.on_exit==='desktop';
  const update = (patch:Partial<GameDetection>) => {
    const next = {...detection,...patch};
    if ((next.on_blur==='desktop' || next.on_exit==='desktop') && !next.desktop_profile) {
      next.desktop_profile = (entries.find(entry=>!gameOf(games,entry.id)) ?? entries[0])?.id ?? '';
    }
    onChange({game_detection:next});
  };
  const unlink = async () => {
    if (!remove || busy) return;
    try {
      await onSave({...detection,links:detection.links.filter(link=>link.game_id!==remove.id)});
      setRemove(undefined);
    } catch (e) { setError(String(e)); }
  };
  return <div className={tabs.surface}>
    <div className={prefs.preferences}>
      <PreferenceGroup title="游戏识别" icon="games">
        <label className={prefs.toggle}><input type="checkbox" checked={detection.enabled} disabled={busy}
          onChange={event=>update({enabled:event.target.checked})}/>根据前台游戏自动切换配置</label>
        <p>照常从游戏平台启动游戏。游戏窗口在前台停留约半秒后，切换到关联的配置。</p>
        <label className={prefs.toggle}><input type="checkbox" checked={detection.auto_start} disabled={busy || !detection.enabled}
          onChange={event=>update({auto_start:event.target.checked})}/>进入已关联游戏时自动开启映射</label>
        <p>{detection.auto_start ? '手动停止映射后，本次游戏不会再次自动开启。' : '映射未运行时只选择配置。'}</p>
      </PreferenceGroup>
      <PreferenceGroup title="关联游戏" icon="folder" aside={<p>关联仅保存在本机，不随配置分享。</p>}>
        {detection.links.map(link=>{
          const game = games.find(item=>item.id===link.game_id);
          if (!game) return null;
          const profile = entries.find(entry=>entry.id===link.profile_id);
          return <div key={game.id} className={prefs.row+' '+s.link}>
            <div><strong translate="no">{game.name}</strong>
              <p translate="no" title={link.executables.join('\n')}>{link.executables.map(filename).join(' · ')}</p></div>
            <span className={s.entry}>{link.entry==='specific' && profile ? <span translate="no">{profile.profile.name}</span> : entryLabels[link.entry]}</span>
            <div className={prefs.actions}>
              <button type="button" className="secondary-btn" disabled={busy} onClick={()=>setLinkGame(game.id)}>编辑</button>
              <button type="button" className="ghost-btn" disabled={busy} onClick={()=>{setRemove(game);setError('');}}>解除关联</button>
            </div>
          </div>;
        })}
        {initial ? <div className={prefs.row}>
          <p>选择游戏分组，添加一个或多个游戏程序。</p>
          <button type="button" className="primary-btn" disabled={busy} onClick={()=>setLinkGame(initial.id)}>关联游戏</button>
        </div> : !available.length && <p>请先在「游戏与配置」中创建游戏分组，并为它添加配置。</p>}
      </PreferenceGroup>
      <PreferenceGroup title="切出与退出" icon="profiles">
        <label className={prefs.field}>切出游戏时<select disabled={busy} value={detection.on_blur}
          onChange={event=>update({on_blur:event.target.value as GameDetection['on_blur']})}>
          <option value="keep">保留当前配置</option>
          <option value="desktop" disabled={!entries.length}>切换到桌面配置</option>
          <option value="pause">暂停映射</option>
        </select></label>
        <label className={prefs.field}>退出游戏后<select disabled={busy} value={detection.on_exit}
          onChange={event=>update({on_exit:event.target.value as GameDetection['on_exit']})}>
          <option value="restore">恢复进入游戏前的配置</option>
          <option value="desktop" disabled={!entries.length}>切换到桌面配置</option>
          <option value="stop">停止映射</option>
          <option value="keep">保留当前配置</option>
        </select></label>
        {desktop && <label className={prefs.field}>桌面配置<select disabled={busy} value={detection.desktop_profile}
          onChange={event=>update({desktop_profile:event.target.value})}>
          {entries.map(entry=><option key={entry.id} value={entry.id} translate="no">
            {gameOf(games,entry.id)?.name ?? t('桌面')} / {entry.profile.name}
          </option>)}
        </select></label>}
      </PreferenceGroup>
    </div>
    {editing && <LinkDialog game={editing} choices={current ? [editing] : unlinked} current={current}
      entries={entries} detection={detection} busy={busy} onClose={()=>setLinkGame(undefined)} onSave={onSave}/>}
    {remove && <Dialog title="解除关联" error={error} onClose={()=>{if(!busy)setRemove(undefined);}} onSubmit={()=>void unlink()}
      actions={<><button type="button" className="secondary-btn" disabled={busy} onClick={()=>setRemove(undefined)}>取消</button>
        <button type="submit" className="primary-btn" disabled={busy}>解除关联</button></>}>
      <strong translate="no">{remove.name}</strong><p>将移除该游戏的所有程序关联，保留游戏分组和配置。</p>
    </Dialog>}
  </div>;
}
