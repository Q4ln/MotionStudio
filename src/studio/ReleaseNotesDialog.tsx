import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.25.0';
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
            <li>打开左下角「快捷键」，可分别为开启和关闭映射设置两个手柄按键。</li>
            <li>两项选同一组按键，按一次开启，松开再按即可关闭。</li>
            <li>开启和关闭映射时，屏幕右下角会显示通知。可在「软件通知」中调整显示时长或关闭提示。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>手柄启停组合键默认未绑定</h3>
          <p>原有的手柄操控组合键保持不变。F12 仍可紧急停止映射并释放输出。</p>
        </section>
      </div>
    </Dialog>
  );
}
