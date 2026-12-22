'use client';

import { useEffect, useState } from 'react';
import { apiBlob } from './api';

/**
 * Loads an image that needs the Authorization header (driver photo, signature) and returns an
 * object URL for <img src>. Null while loading, when the path is null, or when there is no image.
 * Change `version` to load it again (e.g. after a new capture).
 */
export function useAuthImage(path: string | null, version: unknown = 0) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) {
      setUrl(null);
      return;
    }
    let alive = true;
    let made: string | null = null;
    apiBlob(path, { timeoutMs: 30_000 })
      .then(({ blob }) => {
        if (!alive || !blob.size || !blob.type.startsWith('image/')) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => alive && setUrl(null));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path, version]);
  return url;
}
