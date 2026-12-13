import { Logo } from "./Header";

export function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <div>
          <Logo />
          <p className="muted small footer-note">
            Демонстрационный интернет-магазин — учебный проект. Заказы не обрабатываются.
          </p>
        </div>
        <nav className="footer-nav" aria-label="Навигация в подвале">
          <a href="#catalog">Каталог</a>
          <a href="#categories">Категории</a>
          <a href="#about">О магазине</a>
        </nav>
        <p className="muted small">
          Фотографии:{" "}
          <a href="https://unsplash.com" target="_blank" rel="noreferrer">
            Unsplash
          </a>
        </p>
      </div>
    </footer>
  );
}
