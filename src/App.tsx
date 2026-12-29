import { useCallback, useEffect, useRef, useState } from "react";
import { About } from "./components/About";
import { CartDrawer } from "./components/CartDrawer";
import { ConsultantDrawer } from "./components/ConsultantDrawer";
import { Catalog } from "./components/Catalog";
import { CategoryTiles } from "./components/CategoryTiles";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { MiniCartBar } from "./components/MiniCartBar";
import { ProductModal } from "./components/ProductModal";
import { StudioPage } from "./components/StudioPage";
import { Toast, type ToastMessage } from "./components/Toast";
import { products } from "./data/products";
import { useRoute } from "./hooks/useRoute";
import { useTheme } from "./hooks/useTheme";
import type { CatalogQuery } from "./lib/catalog";
import type { CategoryId, Product } from "./types";

export default function App() {
  const { theme, toggle } = useTheme();
  const route = useRoute();
  const [query, setQuery] = useState<CatalogQuery>({ search: "", category: "all", sort: "popular" });
  const [openProduct, setOpenProduct] = useState<Product | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [consultantOpen, setConsultantOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const updateQuery = useCallback((patch: Partial<CatalogQuery>) => setQuery((q) => ({ ...q, ...patch })), []);

  const selectCategory = (category: CategoryId) => {
    updateQuery({ category, search: "" });
    document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const showAdded = useCallback((product: Product, quantity = 1) => {
    clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text: `«${product.name}»${quantity > 1 ? ` × ${quantity}` : ""} в корзине` });
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Смена страницы: фотостудия открывается сверху, а ссылки магазина (#catalog)
  // прокручивают к разделу, когда он уже отрисован.
  useEffect(() => {
    if (route.page === "studio") {
      window.scrollTo({ top: 0 });
      return;
    }
    const target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
    target?.scrollIntoView({ block: "start" });
  }, [route.page]);

  const studioProduct = route.page === "studio" ? (products.find((p) => p.id === route.productId) ?? products[0]) : null;

  const closeProduct = useCallback(() => setOpenProduct(null), []);
  const closeCart = useCallback(() => setCartOpen(false), []);
  const closeConsultant = useCallback(() => setConsultantOpen(false), []);
  const openCart = () => {
    setToast(null);
    setCartOpen(true);
  };

  return (
    <>
      <a href="/#catalog" className="skip-link">
        Перейти к каталогу
      </a>
      <Header
        theme={theme}
        onToggleTheme={toggle}
        onOpenCart={openCart}
        onOpenConsultant={() => setConsultantOpen(true)}
        onStudio={route.page === "studio"}
      />
      <main id="top">
        {studioProduct ? (
          <StudioPage product={studioProduct} tab={route.page === "studio" ? (route.tab ?? "versions") : "versions"} />
        ) : (
          <>
            <Hero />
            <CategoryTiles onSelect={selectCategory} />
            <Catalog query={query} onQueryChange={updateQuery} onOpenProduct={setOpenProduct} onAdded={showAdded} />
            <About />
          </>
        )}
      </main>
      <Footer />
      <MiniCartBar onOpenCart={openCart} hidden={cartOpen} />

      <ProductModal product={openProduct} onClose={closeProduct} onAdded={showAdded} onOpenProduct={setOpenProduct} />
      <CartDrawer open={cartOpen} onClose={closeCart} />
      <ConsultantDrawer open={consultantOpen} onClose={closeConsultant} />
      <Toast message={toast} onOpenCart={openCart} />
    </>
  );
}
