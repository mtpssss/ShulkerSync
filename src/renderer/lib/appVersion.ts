import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import pkg from '../../../package.json';

export const APP_VERSION: string = pkg.version || '2.0.3';

export function useAppVersion(): string {
  const [version, setVersion] = useState<string>(APP_VERSION);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    getVersion()
      .then(v => {
        if (active && v && v.trim()) {
          setVersion(v.trim());
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return version;
}
