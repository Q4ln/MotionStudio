import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.23.0';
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
            <li>在「扳机 → DualSense 自适应扳机」分别设置 L2 和 R2。七种手感预设也适用于键鼠映射。</li>
            <li>点击「试用扳机效果」即可体验未保存的调整。预览期间暂停映射输入，切换窗口或 30 秒后自动结束。</li>
            <li>让阻力位置跟随轻拉和全拉阈值。实时行程条会标出实际反馈位置。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>适用于 DualSense 和 DualSense Edge</h3>
          <p>旧配置默认跟随游戏。反馈位置会对齐到硬件支持的档位，原有的动作触发位置保持不变。</p>
        </section>
      </div>
    </Dialog>
  );
}
