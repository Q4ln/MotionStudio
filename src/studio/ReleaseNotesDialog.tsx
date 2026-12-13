import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.21.3';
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
            <li>在「按键映射」选择输出时，可搜索并绑定「游戏动作」。已绑定的动作可复制到其他按键，原按键保持不变。</li>
            <li>左右摇杆都能单独调整内圈和外圈。在「摇杆」的圆形预览中拖动蓝点和绿点即可调整范围。</li>
            <li>选择摇杆并展开「内圈与外圈」，可为轻推和重推的上下左右分别设置动作。</li>
            <li>修复分享分布图预览破图和 PNG 导出失败，优化弹窗布局与长文字显示。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>旧配置保留原触发位置</h3>
          <p>旧配置的内圈仍跟随外圈。现在按包含死区的完整行程显示百分比，数值可能与旧版不同。</p>
        </section>
      </div>
    </Dialog>
  );
}
