const UNSPLASH = "https://images.unsplash.com";

/** URL фото Unsplash нужной ширины (CDN сам подберёт формат WebP/AVIF). */
export function unsplashUrl(photoId: string, width: number): string {
  return `${UNSPLASH}/${photoId}?auto=format&fit=crop&w=${width}&q=75`;
}

/** srcset для адаптивной загрузки: браузер выберет подходящий размер. */
export function unsplashSrcSet(photoId: string, widths: number[]): string {
  return widths.map((w) => `${unsplashUrl(photoId, w)} ${w}w`).join(", ");
}
