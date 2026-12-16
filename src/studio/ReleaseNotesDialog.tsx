import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.29.0';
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
          <h3>曲线编辑与手柄连接</h3>
          <ul>
            <li>按住 Ctrl 滚动滚轮，最多放大 32 倍。拖动空白处平移，悬停查看输入和输出。</li>
            <li>点击手柄卡片打开连接助手，按型号查看连接步骤并测试背键。</li>
            <li>指令编排的时间轴和播放预览现在会显示连发的每次按下与松开。</li>
            <li>首次启动时可先选择简体中文或 English，升级后沿用原有语言。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
