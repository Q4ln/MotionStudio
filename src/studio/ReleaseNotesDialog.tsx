import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.21.0';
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
            <li>「我的手感」可以保存体感和摇杆参数，跨游戏复用，并查看配置历史。</li>
            <li>体感训练场、手柄实验室、滤波实验室和「悬浮显示与 OBS」可在「系统设置 → 插件」按需安装并固定到侧栏。</li>
            <li>在「插件 → 开发者」创建示例项目，复制开发提示词后，可用自己的 AI 工具编写和调试插件。</li>
            <li>便携版支持自动更新，数据保存在程序目录。可在「系统集成」导入安装版配置、创建快捷方式和备份。</li>
          </ul>
        </section>
        <section className={styles.breaking}>
          <h3>升级后如何继续使用原有功能</h3>
          <p>使用桌面悬浮窗或 OBS 的用户，请安装「悬浮显示与 OBS」。原有显示设置会保留。已保存的滤波脚本会继续运行，编辑或预览时再安装滤波实验室。</p>
        </section>
      </div>
    </Dialog>
  );
}
