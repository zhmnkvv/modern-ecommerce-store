import { MAX_QUANTITY } from "../lib/cart";
import { MinusIcon, PlusIcon, TrashIcon } from "./Icons";

interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  /** При min = 0 кнопка «−» на единице удаляет товар (показывается корзина). */
  min?: number;
  label: string;
  size?: "sm" | "md";
}

export function QuantityStepper({ value, onChange, min = 1, label, size = "md" }: QuantityStepperProps) {
  const willRemove = min === 0 && value === 1;
  const iconSize = size === "sm" ? 15 : 16;
  return (
    <div className={`stepper stepper-${size}`} role="group" aria-label={label}>
      <button
        type="button"
        className="stepper-btn"
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        aria-label={willRemove ? "Убрать из корзины" : "Уменьшить количество"}
      >
        {willRemove ? <TrashIcon width={iconSize} height={iconSize} /> : <MinusIcon width={iconSize} height={iconSize} />}
      </button>
      <output className="stepper-value" aria-live="polite">
        {value}
      </output>
      <button
        type="button"
        className="stepper-btn"
        onClick={() => onChange(value + 1)}
        disabled={value >= MAX_QUANTITY}
        aria-label="Увеличить количество"
      >
        <PlusIcon width={iconSize} height={iconSize} />
      </button>
    </div>
  );
}
