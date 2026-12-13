import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.22.0';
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
            <li>在「当前配置 → … → 分享配置」生成 12 位分享码。可分享单份配置、整组游戏或滤波器。</li>
            <li>在「导入配置」中粘贴短码、链接或整段消息，预览后再导入。旧版离线码和配置文件仍可使用。</li>
            <li>在「配置列表 → 我的分享」查看到期时间、重新复制或撤销分享。</li>
            <li>点击「图文教程」可跳转到当前功能的使用说明。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>分享前请检查内容</h3>
          <p>生成短码会上传所选内容，包括草稿和脚本。任何持码人都能下载。若不希望上传，可选择「复制离线码」或导出文件。</p>
        </section>
      </div>
    </Dialog>
  );
}
