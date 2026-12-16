import { FREE_DELIVERY_FROM } from "../lib/cart";
import { formatPrice } from "../lib/format";
import { FlameIcon, ReturnIcon, TruckIcon } from "./Icons";

const features = [
  {
    icon: FlameIcon,
    title: "Свежая обжарка",
    text: "Обжариваем небольшими партиями и отправляем не позже чем через неделю после обжарки.",
  },
  {
    icon: TruckIcon,
    title: "Быстрая доставка",
    text: `Доставка 1–3 дня. Бесплатно при заказе от ${formatPrice(FREE_DELIVERY_FROM)}.`,
  },
  {
    icon: ReturnIcon,
    title: "Лёгкий возврат",
    text: "Оборудование и посуду можно вернуть в течение 14 дней, если не подошло.",
  },
];

export function About() {
  return (
    <section id="about" className="section container" aria-labelledby="about-title">
      <div className="section-head">
        <h2 id="about-title">О магазине</h2>
        <p className="muted">Как мы работаем</p>
      </div>
      <ul className="feature-grid">
        {features.map(({ icon: Icon, title, text }) => (
          <li key={title} className="feature">
            <span className="feature-icon">
              <Icon width={20} height={20} />
            </span>
            <h3>{title}</h3>
            <p className="muted">{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
