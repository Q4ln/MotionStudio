import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.21.1';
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
            <li>单份配置或整个游戏都可以导出为一个 .msconfig 文件。正在编辑的修改也会一起分享。</li>
            <li>把文件拖进主窗口即可预览。安装版还支持双击文件，窗口在托盘时也能打开。</li>
            <li>收到配置码时，在「导入配置」中选择「粘贴并预览」。旧版配置文件仍可导入。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>原有配置继续保留</h3>
          <p>暂时移除「我的手感」和游戏适配库入口。已保存的游戏配置和配置层不受影响。</p>
        </section>
      </div>
    </Dialog>
  );
}
