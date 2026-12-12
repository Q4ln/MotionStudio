import {useCallback, useEffect, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {getCurrentWebview} from '@tauri-apps/api/webview';

const supported = (path: string) => /\.(msconfig|toml)$/i.test(path);

export function useConfigFiles(native: boolean, notify: (message: string, error?: boolean) => void) {
  const [files, setFiles] = useState<string[]>([]);
  const [ready, setReady] = useState(!native);
  const [dragging, setDragging] = useState(false);
  const claim = useCallback((file: string) => setFiles(all => all.filter(path => path !== file)), []);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    const add = (paths: string[]) => {
      if (disposed || !paths.length) return;
      const accepted = paths.filter(supported);
      if (accepted.length !== paths.length) notify('仅支持拖入 Motion Studio 配置文件。', true);
      if (accepted.length) setFiles(all => [...new Set([...all, ...accepted])]);
    };
    const receive = async () => {
      if (disposed) return;
      try {
        add(await invoke<string[]>('take_config_files'));
      } catch (error) {
        if (!disposed) notify(String(error), true);
      } finally {
        if (!disposed) setReady(true);
      }
    };
    // Subscribe before draining the cold-start queue to avoid losing a second launch.
    const webview = getCurrentWebview();
    const opens = webview.listen('studio-config-ready', receive);
    void opens.then(receive, receive);
    const drops = webview.onDragDropEvent(({payload}) => {
      if (disposed || payload.type === 'over') return;
      setDragging(payload.type === 'enter' && payload.paths.some(supported));
      if (payload.type === 'drop') add(payload.paths);
    });
    void drops.catch(error => { if (!disposed) notify(String(error), true); });
    return () => {
      disposed = true;
      for (const listener of [opens, drops]) void listener.then(stop => stop(), () => {});
    };
  }, [native, notify]);

  return {ready, dragging, next: files[0], claim};
}
