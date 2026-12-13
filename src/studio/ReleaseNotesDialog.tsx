import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.21.2';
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
            <li>体感训练场新增 20 秒和 60 秒计分挑战，实时显示得分，结束后可对比相同条件下的历史成绩。</li>
            <li>按键和组合键可以输出 LT / RT 或 L2 / R2，左右扳机的输出力度可分别设置为 1% 到 100%。</li>
            <li>保留实体扳机直通时，多个输入同时生效取最大力度，松开按键后恢复其余输入的力度。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>如何开启计分</h3>
          <p>在插件列表中点击「检查插件更新」，将「体感训练场」安装或更新至 v1.1.0，再进入训练场点击「开始计分」。</p>
        </section>
      </div>
    </Dialog>
  );
}
