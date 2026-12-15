import {type KeyboardEvent as ReactKeyboardEvent, useLayoutEffect, useEffect, useId, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {t} from '../i18n';
import type {CommunityProfile} from '../profile-sharing';
import {communityProfilesEnabled} from '../profile-sharing';
import {CommunityProfiles} from './CommunityProfiles';
import {Dialog, gamepadNames} from './Controls';
import {StudioIcon} from './StudioIcon';
import type {GamepadTarget, LibraryGame, Snapshot} from '../types';
import {gameOf, groupProfiles} from '../game-library';
import styles from './CurrentProfilePicker.module.css';

export type PickerProfileItem = {
  id: string;
  name: string;
  virtual_gamepad: GamepadTarget;
  gyroEnabled: boolean;
  unboundCount: number;
};

type QuickDialog = 'rename' | 'duplicate' | 'community' | null;

type PickerProps = {
  profiles: PickerProfileItem[];
  games: LibraryGame[];
  value: string;
  activeId?: string | null;
  detectedGame?: Snapshot['detected_game'];
  disabled: boolean;
  onSelect: (id: string) => void;
  onChooseCommunity: (profile: CommunityProfile, gameId: string) => void;
  onCreate: (gameId: string) => void;
  onOpenLibrary?: (gameId: string) => void;
  onRenameCurrent?: (name: string) => void;
  onDuplicateCurrent?: (name: string) => Promise<void> | void;
  onCopyCurrentCode?: () => void;
  onExportCurrent?: () => void;
  onImportConfig: (gameId: string) => void;
};

type BrowserProps = Pick<PickerProps, 'profiles' | 'games' | 'value' | 'activeId' | 'detectedGame' | 'disabled' | 'onSelect' | 'onCreate' | 'onImportConfig' | 'onOpenLibrary'> & {
  anchor: HTMLButtonElement | null;
  initialGame: string;
  onClose: () => void;
  onCommunity: (gameId: string) => void;
};

function ProfileBrowser({anchor, initialGame, profiles, games, value, activeId, detectedGame, disabled,
  onSelect, onCreate, onImportConfig, onCommunity, onOpenLibrary, onClose}: BrowserProps) {
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState(initialGame);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const groups = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const byGame = useMemo(() => groupProfiles(profiles, games), [profiles, games]);
  const sections = [...games, {id: '', name: t('桌面'), default_profile: null}];
  const group = sections.find(game => game.id === browse) ?? sections[sections.length - 1];
  const terms = query.trim().toLowerCase();
  const split = games.length > 0 && !terms;
  const matches = (terms ? sections : [group]).flatMap(game =>
    (byGame.get(game.id) ?? []).filter(item => !terms || (game.name + ' ' + item.name).toLowerCase().includes(terms))
      .map(item => ({game, item})));

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    function position() {
      const rect = anchor?.getBoundingClientRect();
      node.style.left = Math.max(12, Math.min(rect?.left ?? 12, window.innerWidth - node.offsetWidth - 12)) + 'px';
      node.style.top = (rect?.bottom ?? 0) + 6 + 'px';
    }
    position();
    window.addEventListener('resize', position);
    search.current?.focus();
    return () => {
      window.removeEventListener('resize', position);
      node.close();
    };
  }, [anchor]);

  useLayoutEffect(() => {
    groups.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({block: 'nearest'});
    if (results.current) results.current.scrollTop = 0;
    if (!terms) results.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block: 'nearest'});
  }, [terms, group.id]);

  function navigate(event: ReactKeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || disabled) return;
    const target = event.target as HTMLElement;
    const inGames = groups.current?.contains(target);
    const list = inGames ? groups.current : results.current;
    const items = Array.from(list?.querySelectorAll('button') ?? []);
    const index = items.findIndex(button => button === target);
    if (target === search.current && event.key === 'Enter' && terms) {
      event.preventDefault();
      items[0]?.click();
      return;
    }
    if (index < 0 && target !== search.current) return;
    let next: HTMLElement | null | undefined;
    if (event.key === 'ArrowDown') next = items[index + 1];
    if (event.key === 'ArrowUp' && index >= 0) next = index === 0 ? search.current : items[index - 1];
    if (event.key === 'ArrowLeft' && !inGames && index >= 0) next = groups.current?.querySelector('[aria-pressed="true"]');
    if (event.key === 'ArrowRight' && inGames) {
      target.click();
      event.preventDefault();
      requestAnimationFrame(() => results.current?.querySelector('button')?.focus());
      return;
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <dialog className={styles.popover} ref={dialog} aria-label="切换配置" data-compact={!games.length || undefined}
      onCancel={event => {event.preventDefault(); onClose();}} onKeyDown={navigate}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <label className={styles.searchRow} data-pad-zone="profile-search">
        <StudioIcon name="search" size={16} />
        <input ref={search} type="search" aria-label="搜索游戏或配置" placeholder="搜索配置或游戏…"
          value={query} onChange={event => setQuery(event.currentTarget.value)} />
      </label>
      <div className={styles.columns} data-split={split || undefined}>
        {split && <section className={styles.gameColumn} data-pad-zone="profile-games">
          <div className={styles.heading}>游戏</div>
          <div ref={groups} className={styles.list}>
            {sections.map(game => (
              <button type="button" key={game.id} className={styles.game} aria-pressed={group.id === game.id}
                onClick={() => setBrowse(game.id)}>
                <StudioIcon name={game.id ? 'games' : 'monitor'} size={16} />
                <span className={styles.name} translate="no" title={game.name}>{game.name}</span>
                {detectedGame?.id === game.id
                  ? <span className={styles.live}>{detectedGame.foreground ? '前台' : '已识别'}</span>
                  : <span className={styles.count}>{byGame.get(game.id)?.length}</span>}
              </button>
            ))}
          </div>
        </section>}
        <section className={styles.profileColumn} data-pad-zone="dialog-body">
          <div className={styles.heading}>
            <span className={styles.name} translate="no">{terms ? t('搜索结果') : group.name}</span>
            <span>{t('{0} 个配置').replace('{0}', String(matches.length))}</span>
          </div>
          <div ref={results} className={styles.list}>
            {matches.map(({item, game}) => (
              <button type="button" key={item.id} className={styles.item} aria-current={item.id === value || undefined}
                disabled={disabled} onClick={() => {onClose(); onSelect(item.id);}}>
                <span className={styles.details}>
                  <span className={styles.itemMain}>
                    <span className={styles.name} translate="no" title={item.name}>{item.name}</span>
                    {game.default_profile === item.id && <span className={styles.defaultLabel}>默认</span>}
                  </span>
                  <span className={styles.itemMeta}>
                    {terms && games.length > 0 && <span translate="no" title={game.name}>{game.name} · </span>}
                    {t(gamepadNames[item.virtual_gamepad])}{item.gyroEnabled && <span> · {t('体感')}</span>}
                  </span>
                </span>
                {item.unboundCount > 0 && <span className={styles.pending}>
                  {t('{0} 待绑').replace('{0}', String(item.unboundCount))}
                </span>}
                {item.id === activeId && <span className={styles.live}>运行中</span>}
                {item.id === value && <StudioIcon name="check" size={17} />}
              </button>
            ))}
            {!matches.length && <p className={styles.empty}>
              {terms ? '没有匹配的配置。' : '还没有配置，点下方新建一份吧。'}
            </p>}
          </div>
        </section>
      </div>
      <div className={styles.popoverFoot} data-pad-zone="profile-actions">
        {terms && games.length > 0 && <span className={styles.destination}>
          {t('新建和导入到')} <b translate="no">{group.name}</b>
        </span>}
        <button type="button" disabled={disabled} onClick={() => {onClose(); onCreate(group.id);}}>
          <StudioIcon name="add" size={15} />新建配置
        </button>
        <button type="button" disabled={disabled} onClick={() => {onClose(); onImportConfig(group.id);}}>导入配置</button>
        {communityProfilesEnabled && <button type="button" disabled={disabled}
          onClick={() => {onClose(); onCommunity(group.id);}}>社区配置</button>}
        {onOpenLibrary && <button type="button" className={styles.library} onClick={() => {onClose(); onOpenLibrary(group.id);}}>
          游戏与配置<StudioIcon name="arrow" size={14} />
        </button>}
      </div>
    </dialog>
  );
}

export function CurrentProfilePicker(props: PickerProps) {
  const {profiles, games, value, activeId, disabled, onChooseCommunity, onCreate, onOpenLibrary,
    onRenameCurrent, onDuplicateCurrent, onCopyCurrentCode, onExportCurrent} = props;
  const [openMenu, setOpenMenu] = useState<'list' | 'actions' | null>(null);
  const [dialog, setDialog] = useState<QuickDialog>(null);
  const [communityGame, setCommunityGame] = useState('');
  const [draftName, setDraftName] = useState('');
  const [dialogError, setDialogError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const valueId = useId();

  const currentProfile = profiles.find(profile => profile.id === value);
  const currentGame = gameOf(games, value);
  const name = currentProfile?.name ?? t('选择配置');
  const gameName = games.length ? currentGame?.name ?? t('桌面') : '';
  const shown = gameName ? gameName + ' / ' + name : name;
  const isCurrentRunning = !!value && activeId === value;

  useEffect(() => {
    if (openMenu !== 'actions') return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenMenu(null);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const destination = currentGame?.id ?? '';

  function openQuickDialog(kind: 'rename' | 'duplicate') {
    setOpenMenu(null);
    setDialogError('');
    setDraftName(
      kind === 'rename'
        ? currentProfile?.name ?? ''
        : `${(currentProfile?.name ?? '').slice(0, 87)} · ${t('副本')}`,
    );
    setDialog(kind);
  }

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-label="当前配置"
        aria-describedby={valueId}
        aria-haspopup="dialog"
        aria-expanded={openMenu === 'list'}
        disabled={disabled}
        onClick={() => setOpenMenu('list')}
      >
        <span className={styles.icon} data-live={isCurrentRunning || undefined}>
          <StudioIcon name={currentGame ? 'games' : 'monitor'} size={17} />
        </span>
        <span id={valueId} className={styles.triggerLabel} title={shown} translate="no">
          {gameName && <><span className={styles.gameName}>{gameName}</span><span className={styles.slash}>/</span></>}
          <span className={styles.name}>{name}</span>
        </span>
        <svg className={styles.caret} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {currentProfile && (onRenameCurrent || onDuplicateCurrent || onExportCurrent || onCopyCurrentCode) && (
        <button
          type="button"
          className={styles.moreBtn}
          aria-label="当前配置快捷操作"
          aria-haspopup="menu"
          aria-expanded={openMenu === 'actions'}
          title={t('当前配置快捷操作')}
          disabled={disabled}
          onClick={() => setOpenMenu(current => (current === 'actions' ? null : 'actions'))}
        >
          <StudioIcon name="more" size={15} />
        </button>
      )}

      {openMenu === 'list' && (
        <ProfileBrowser {...props} anchor={triggerRef.current} initialGame={destination} onClose={() => setOpenMenu(null)}
          onCommunity={id => {setCommunityGame(id); setDialog('community');}} />
      )}

      {openMenu === 'actions' && (
        <div className={styles.quickMenu} role="menu" aria-label="当前配置快捷操作">
          {onRenameCurrent && (
            <button type="button" role="menuitem" disabled={disabled} onClick={() => openQuickDialog('rename')}>
              重命名当前配置
            </button>
          )}
          {onDuplicateCurrent && (
            <button type="button" role="menuitem" disabled={disabled} onClick={() => openQuickDialog('duplicate')}>
              另存为副本
            </button>
          )}
          {onExportCurrent && (
            <button type="button" role="menuitem" disabled={disabled}
              onClick={() => { setOpenMenu(null); onExportCurrent(); }}>
              导出配置
            </button>
          )}
          {onCopyCurrentCode && (
            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setOpenMenu(null);
                onCopyCurrentCode();
              }}
            >
              分享配置
            </button>
          )}
          <div className={styles.menuDivider} />
          <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={() => {
              setOpenMenu(null);
              onCreate(destination);
            }}
          >
            新建配置
          </button>
          {onOpenLibrary && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpenMenu(null);
                onOpenLibrary(destination);
              }}
            >
              游戏与配置
            </button>
          )}
        </div>
      )}

      {dialog === 'community' &&
        createPortal(
          <Dialog
            title="社区配置"
            className={styles.dialog}
            onClose={() => setDialog(null)}
            actions={
              <button type="button" className="secondary-btn" onClick={() => setDialog(null)}>
                关闭
              </button>
            }
          >
            <CommunityProfiles
              embedded
              blocked={disabled}
              onChoose={profile => {
                setDialog(null);
                onChooseCommunity(profile, communityGame);
              }}
            />
          </Dialog>,
          document.body,
        )}

      {(dialog === 'rename' || dialog === 'duplicate') &&
        createPortal(
          <Dialog
            title={dialog === 'rename' ? '重命名当前配置' : '另存为副本'}
            error={dialogError}
            onClose={() => setDialog(null)}
            onSubmit={async () => {
              const trimmed = draftName.trim();
              if (!trimmed) return;
              try {
                if (dialog === 'rename') {
                  onRenameCurrent?.(trimmed);
                } else {
                  await onDuplicateCurrent?.(trimmed);
                }
                setDialog(null);
              } catch (err) {
                setDialogError(String(err));
              }
            }}
            actions={
              <>
                <button type="button" className="secondary-btn" onClick={() => setDialog(null)}>
                  取消
                </button>
                <button type="submit" className="primary-btn" disabled={disabled || !draftName.trim()}>
                  {dialog === 'rename' ? '确定重命名' : '创建副本'}
                </button>
              </>
            }
          >
            <label className={styles.renameField}>
              <span>配置名称</span>
              <input
                autoFocus
                required
                maxLength={100}
                value={draftName}
                onChange={event => setDraftName(event.currentTarget.value)}
              />
            </label>
          </Dialog>,
          document.body,
        )}
    </div>
  );
}
