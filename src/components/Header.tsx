import { useEffect, useState } from "react";
import type { Theme } from "../hooks/useTheme";
import { useCart } from "../state/CartContext";
import { BagIcon, ChatIcon, CloseIcon, MenuIcon, MoonIcon, SunIcon } from "./Icons";

const navLinks = [
  { href: "/#catalog", label: "Каталог" },
  { href: "/#categories", label: "Категории" },
  { href: "/#about", label: "О магазине" },
  { href: "/studio", label: "Фотостудия" },
];

interface HeaderProps {
  theme: Theme;
  onToggleTheme: () => void;
  onOpenCart: () => void;
  onOpenConsultant: () => void;
  onStudio: boolean;
}

export function Logo() {
  return (
    <a href="/#top" className="logo" aria-label="Зерно — на главную">
      <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <rect width="32" height="32" rx="9" className="logo-bg" />
        <ellipse cx="16" cy="16" rx="7" ry="10" fill="none" className="logo-mark" strokeWidth="2.4" transform="rotate(30 16 16)" />
        <path d="M12.5 9.5c3 3.5 3.5 9.5 7 13" fill="none" className="logo-mark" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <span className="logo-text">Зерно</span>
    </a>
  );
}

export function Header({ theme, onToggleTheme, onOpenCart, onOpenConsultant, onStudio }: HeaderProps) {
  const { count } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [bump, setBump] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Короткая анимация счётчика при изменении количества товаров.
  useEffect(() => {
    if (count === 0) return;
    setBump(true);
    const t = setTimeout(() => setBump(false), 300);
    return () => clearTimeout(t);
  }, [count]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <header className={`header ${scrolled ? "is-scrolled" : ""}`}>
      <div className="container header-inner">
        <Logo />

        <nav className={`nav ${menuOpen ? "is-open" : ""}`} id="main-nav" aria-label="Основная навигация">
          {navLinks.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="nav-link"
              aria-current={onStudio && l.href === "/studio" ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
            >
              {l.label}
            </a>
          ))}
        </nav>

        <div className="header-actions">
          <button type="button" className="consultant-btn" onClick={onOpenConsultant} aria-haspopup="dialog">
            <ChatIcon />
            <span>Консультант</span>
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
            title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>

          <button
            type="button"
            className="icon-btn cart-btn"
            onClick={onOpenCart}
            aria-label={`Корзина, товаров: ${count}`}
          >
            <BagIcon />
            {count > 0 && <span className={`cart-badge ${bump ? "is-bump" : ""}`}>{count > 99 ? "99+" : count}</span>}
          </button>

          <button
            type="button"
            className="icon-btn menu-btn"
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}
          >
            {menuOpen ? <CloseIcon /> : <MenuIcon />}
          </button>
        </div>
      </div>
    </header>
  );
}
