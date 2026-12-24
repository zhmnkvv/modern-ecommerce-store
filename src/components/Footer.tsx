import { FREE_DELIVERY_FROM } from "../lib/cart";
import { formatPrice } from "../lib/format";
import { Logo } from "./Header";

export function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <div>
          <Logo />
          <p className="muted small footer-note">
            Небольшая обжарочная и магазин для тех, кто любит заваривать сам. Демонстрационный проект — заказы не
            обрабатываются.
          </p>
        </div>

        <nav className="footer-col" aria-labelledby="footer-shop">
          <h2 id="footer-shop">Магазин</h2>
          <ul>
            <li>
              <a href="/#catalog">Каталог</a>
            </li>
            <li>
              <a href="/#categories">Категории</a>
            </li>
            <li>
              <a href="/#about">О магазине</a>
            </li>
            <li>
              <a href="/studio">Фотостудия</a>
            </li>
          </ul>
        </nav>

        <div className="footer-col">
          <h2>Покупателям</h2>
          <ul className="muted">
            <li>Доставка 1–3 дня</li>
            <li>Бесплатно от {formatPrice(FREE_DELIVERY_FROM)}</li>
            <li>Возврат оборудования — 14 дней</li>
          </ul>
        </div>

        <div className="footer-bottom">
          <span>© 2026 Зерно · учебный проект</span>
          <span>
            Фотографии:{" "}
            <a href="https://unsplash.com" target="_blank" rel="noreferrer">
              Unsplash
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}
