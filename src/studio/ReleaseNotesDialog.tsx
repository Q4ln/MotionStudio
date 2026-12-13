import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.24.0';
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
            <li>在「扳机」页点选左侧或右侧。选「短行程」后，默认扣到 10% 即可输出满值，DualSense 还会在该位置增加阻力。</li>
            <li>数字扳机和轻拉阈值可左右独立设置。选择「双阶段」可直接编辑轻拉和全拉动作。</li>
            <li>顶部可对照实际行程与草稿预计输出。启动虚拟手柄映射后，还能查看当前的虚拟手柄输出。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>左右同步会复制当前设置</h3>
          <p>开启同步时，本侧扳机参数会复制到另一侧，动作绑定各自保留。旧配置继续使用原有设置。</p>
        </section>
      </div>
    </Dialog>
  );
}
