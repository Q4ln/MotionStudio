import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.27.0';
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
            <li>左右摇杆可分别设置死区形状和虚拟摇杆输出边界，支持圆形、圆角矩形、矩形和 0% 到 100% 微调。</li>
            <li>对照实时输入与输出预览，或用鼠标拖动试推。旧配置保留原始输出。</li>
            <li>映射 WASD 时，在「方向按键判定」选择八向重叠并调整斜向角度。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>便携版更新修复</h3>
          <p>旧副本无法覆盖当前版本和回滚记录。请从便携版根目录的 Motion Studio.exe 启动。</p>
        </section>
      </div>
    </Dialog>
  );
}
