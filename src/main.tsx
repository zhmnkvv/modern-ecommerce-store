import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Шрифты хранятся в проекте (пакеты @fontsource, лицензия SIL OFL 1.1),
// браузер скачивает только нужные наборы символов (кириллица, латиница).
import "@fontsource-variable/literata";
import "@fontsource-variable/golos-text";
import App from "./App";
import { CartProvider } from "./state/CartContext";
import { PhotoProvider } from "./state/PhotoContext";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CartProvider>
      <PhotoProvider>
        <App />
      </PhotoProvider>
    </CartProvider>
  </StrictMode>,
);
