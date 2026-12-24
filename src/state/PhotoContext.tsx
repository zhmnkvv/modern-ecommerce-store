import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MainPhotos } from "../lib/studio";

/*
 * Основные фото товаров, заменённые в фотостудии. Список приходит с сервера
 * при каждой загрузке страницы, поэтому замена видна после обновления и всем
 * покупателям. Пока ответа нет или сервер недоступен, показываются фото каталога.
 */

interface PhotoContextValue {
  photos: Record<string, string>;
  setPhoto: (productId: string, url: string | null) => void;
}

const PhotoContext = createContext<PhotoContextValue>({ photos: {}, setPhoto: () => {} });

export function PhotoProvider({ children }: { children: ReactNode }) {
  const [photos, setPhotos] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/photos/main", { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<MainPhotos>) : null))
      .then((data) => data && setPhotos(data.photos))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const setPhoto = useCallback((productId: string, url: string | null) => {
    setPhotos((prev) => {
      const next = { ...prev };
      if (url) next[productId] = url;
      else delete next[productId];
      return next;
    });
  }, []);

  const value = useMemo(() => ({ photos, setPhoto }), [photos, setPhoto]);
  return <PhotoContext.Provider value={value}>{children}</PhotoContext.Provider>;
}

export const usePhotos = () => useContext(PhotoContext);

/** Адрес фото из фотостудии, если оно заменило фото каталога. */
export const useMainPhoto = (productId: string | undefined) => {
  const { photos } = usePhotos();
  return productId ? photos[productId] : undefined;
};
