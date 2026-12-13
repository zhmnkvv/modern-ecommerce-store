export type CategoryId = "coffee" | "brewing" | "tableware" | "tea";

export interface Category {
  id: CategoryId;
  name: string;
  description: string;
  /** ID фотографии на Unsplash (часть URL images.unsplash.com). */
  image: string;
}

export interface Product {
  id: string;
  name: string;
  category: CategoryId;
  /** Цена в тенге. */
  price: number;
  /** Старая цена — показывается зачёркнутой, если есть скидка. */
  oldPrice?: number;
  shortDescription: string;
  description: string;
  details: string[];
  /** ID фотографии на Unsplash. */
  image: string;
  imageAlt: string;
  rating: number;
  reviews: number;
  /** Чем больше, тем выше товар в сортировке «Популярные». */
  popularity: number;
  badge?: "Хит" | "Новинка" | "Скидка";
}

export type SortOption = "popular" | "price-asc" | "price-desc" | "rating" | "name";

export interface CartItem {
  productId: string;
  quantity: number;
}
