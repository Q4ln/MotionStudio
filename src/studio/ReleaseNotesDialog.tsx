import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.26.0';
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
            <li>DualSense 控制中心支持蓝牙测音、录音回放、扬声器和耳机左右声道测试。</li>
            <li>点击左上角手柄卡片即可查看实时输入、连接状态与电量。</li>
            <li>快捷键和软件通知已集中到系统设置，停止映射快捷键可修改或解除。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>自定义曲线修复</h3>
          <p>调低最后一个锚点的倍率后，高速加速曲线会保留原来的编辑模式和坐标。</p>
        </section>
      </div>
    </Dialog>
  );
}
