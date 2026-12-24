import { useState } from "react";
import { unsplashSrcSet, unsplashUrl } from "../lib/images";
import { useMainPhoto } from "../state/PhotoContext";
import { ImageOffIcon } from "./Icons";

interface ProductImageProps {
  photoId: string;
  alt: string;
  sizes: string;
  widths?: number[];
  className?: string;
  priority?: boolean;
  /** Товар, чьё основное фото могли заменить в фотостудии. */
  productId?: string;
}

/** Фото товара с ленивой загрузкой, плавным появлением и fallback при ошибке. */
export function ProductImage(props: ProductImageProps) {
  const override = useMainPhoto(props.productId);
  // key сбрасывает состояние загрузки, когда фото заменили.
  return <ImageView key={override ?? props.photoId} {...props} src={override} />;
}

function ImageView({
  photoId,
  alt,
  sizes,
  widths = [320, 480, 640, 900],
  className = "",
  priority = false,
  src,
}: ProductImageProps & { src?: string }) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");

  if (status === "error") {
    return (
      <div className={`img-frame img-fallback ${className}`} role="img" aria-label={`${alt} — фото не загрузилось`}>
        <ImageOffIcon width={28} height={28} />
        <span>Фото временно недоступно</span>
      </div>
    );
  }

  return (
    <div className={`img-frame ${status === "loaded" ? "is-loaded" : ""} ${className}`}>
      <img
        src={src ?? unsplashUrl(photoId, widths[widths.length - 1])}
        srcSet={src ? undefined : unsplashSrcSet(photoId, widths)}
        sizes={src ? undefined : sizes}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={priority ? "high" : "auto"}
        onLoad={() => setStatus("loaded")}
        onError={() => setStatus("error")}
      />
    </div>
  );
}
