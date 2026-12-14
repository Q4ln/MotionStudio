import {SegmentedControl} from './SegmentedControl';
import {useMemo, useState} from 'react';
import {invoke, isTauri} from '@tauri-apps/api/core';
import {t} from '../i18n';
import type {Profile} from '../types';
import {
  actionMapImageUrl,
  buildActionMapSvg,
  renderActionMapPng,
  type ActionMapCardLayout,
  type ActionMapCardTheme,
} from './action-map-card';
import type {ControllerLayout} from './controller-layout';
import {Dialog} from './Controls';
import styles from './ActionMapShareDialog.module.css';

export type ActionMapShareDialogProps = {
  profile: Profile;
  layerName?: string;
  initialLayout: ControllerLayout;
  split?: boolean;
  onClose: () => void;
};

export function ActionMapShareDialog({
  profile,
  layerName,
  initialLayout,
  split = false,
  onClose,
}: ActionMapShareDialogProps) {
  const [theme, setTheme] = useState<ActionMapCardTheme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );
  const [layout, setLayout] = useState<ActionMapCardLayout>(initialLayout);
  const [showOutputs, setShowOutputs] = useState(true);
  const [busy, setBusy] = useState<'copy' | 'download' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const svg = useMemo(
    () => buildActionMapSvg(profile, {layout, theme, showOutputs, layerName, split}),
    [profile, layout, theme, showOutputs, layerName, split],
  );

  const preview = useMemo(() => actionMapImageUrl(svg), [svg]);
  const [failedPreview, setFailedPreview] = useState<string>();
  const failed = failedPreview === preview;

  async function handleCopy() {
    if (busy) return;
    setBusy('copy');
    setError('');
    setStatus('');
    try {
      const png = await renderActionMapPng(svg, 2);
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error(t('当前环境不支持直接复制图片，请点击「下载图片」。'));
      }
      await navigator.clipboard.write([new ClipboardItem({'image/png': png})]);
      setStatus(t('已复制高清图片到剪贴板'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  }

  async function handleDownload() {
    if (busy) return;
    setBusy('download');
    setError('');
    setStatus('');
    try {
      const safeName = (profile.name || 'motion-studio').replace(/[<>:"/\\|?*]/g, '-');
      const filename = `${safeName}-动作分布图.png`;
      if (isTauri()) {
        const png = await renderActionMapPng(svg, 2);
        const saved = await invoke<boolean>('save_action_map_png', {
          filename, png: Array.from(new Uint8Array(await png.arrayBuffer())),
        });
        if (saved) setStatus(t('已导出 PNG 图片'));
        return;
      }
      const browser = window as Window & {showSaveFilePicker?: (options: {
        suggestedName: string; types: {description: string; accept: Record<string,string[]>}[];
      }) => Promise<{createWritable(): Promise<FileSystemWritableFileStream>}>};
      if (browser.showSaveFilePicker) {
        const handle = await browser.showSaveFilePicker({suggestedName: filename,
          types: [{description:'PNG',accept:{'image/png':['.png']}}]});
        const png = await renderActionMapPng(svg, 2);
        const stream = await handle.createWritable();
        await stream.write(png);
        await stream.close();
        setStatus(t('已导出 PNG 图片'));
        return;
      }
      const png = await renderActionMapPng(svg, 2);
      const url = URL.createObjectURL(png);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setStatus(t('已导出 PNG 图片'));
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      title="分享手柄动作分布图"
      className={styles.dialog}
      error={failed ? t('分布图生成失败，请检查配置内容后重试。') : error}
      onClose={onClose}
      actions={
        <>
          {status && <span className={styles.statusText} role="status">{status}</span>}
          <button type="button" className="secondary-btn" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="secondary-btn"
            disabled={!!busy || failed}
            onClick={() => void handleDownload()}
          >
            {busy === 'download' ? '正在生成…' : '下载 PNG 图片'}
          </button>
          <button
            type="button"
            className="primary-btn"
            disabled={!!busy || failed}
            onClick={() => void handleCopy()}
          >
            {busy === 'copy' ? '正在复制…' : '复制图片'}
          </button>
        </>
      }
    >
      <fieldset disabled={!!busy} className={styles.controls}>
        <div className={styles.controlGroup}>
          <span>主题风格</span>
          <SegmentedControl compact value={theme} aria-label="主题风格">
            <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>
              深色
            </button>
            <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
              浅色
            </button>
          </SegmentedControl>
        </div>

        <div className={styles.controlGroup}>
          <span>手柄布局</span>
          <SegmentedControl compact value={layout} aria-label="手柄布局">
            {([
              ['xbox', 'Xbox'],
              ['ps', 'PlayStation'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={layout === value}
                onClick={() => setLayout(value)}
              >
                {label}
              </button>
            ))}
          </SegmentedControl>
        </div>

        <button type="button" className={styles.outputToggle} aria-pressed={showOutputs}
          onClick={() => setShowOutputs(value => !value)}>
          <span aria-hidden="true">{showOutputs ? '✓' : ''}</span>
          显示对应输出键位
        </button>
      </fieldset>

      <div className={styles.previewFrame}>
        <img
          src={preview}
          onLoad={()=>setFailedPreview(undefined)}
          onError={()=>setFailedPreview(preview)}
          hidden={failed}
          alt={t('手柄动作分布图预览')}
          className={styles.previewImg}
        />
      </div>
    </Dialog>
  );
}
