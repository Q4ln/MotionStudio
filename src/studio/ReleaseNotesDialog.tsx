import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.28.0';
const RELEASE_NOTES_STORAGE_KEY = 'motion-studio-seen-release-notes';

export function hasSeenReleaseNotes(): boolean {
  try {
    return localStorage.getItem(RELEASE_NOTES_STORAGE_KEY) === RELEASE_NOTES_VERSION;
  } catch {
    return true;
  }
}

export function markReleaseNotesSeen(): void {
  try {
    localStorage.setItem(RELEASE_NOTES_STORAGE_KEY, RELEASE_NOTES_VERSION);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function ReleaseNotesDialog({onClose}: {onClose: () => void}) {
  return (
    <Dialog
      title="本次更新说明"
      description={'Motion Studio v' + RELEASE_NOTES_VERSION}
      className={styles.dialog}
      onClose={onClose}
      actions={
        <button type="button" className="primary-btn" onClick={onClose}>
          我知道了
        </button>
      }
    >
      <div className={styles.content}>
        <section className={styles.highlights} aria-label="体验升级亮点">
          <h3>本次更新亮点</h3>
          <ul>
            <li>顶栏按游戏浏览和搜索配置。「配置列表」更名为「游戏与配置」。</li>
            <li>在「自动切换」关联游戏，进入游戏时自动选择配置。游戏识别默认关闭。</li>
            <li>选中实体按键，打开「指令编排」，拖动时间条设置每条指令的按下和松开延迟。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>便携版更新与回滚</h3>
          <p>请从根目录的 Motion Studio.exe 启动。更新成功后，自动保留当前版本和上一版，供回滚使用。</p>
        </section>
      </div>
    </Dialog>
  );
}
