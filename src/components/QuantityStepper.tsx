import { MAX_QUANTITY } from "../lib/cart";
import { MinusIcon, PlusIcon } from "./Icons";

interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  label: string;
  size?: "sm" | "md";
}

export function QuantityStepper({ value, onChange, min = 1, label, size = "md" }: QuantityStepperProps) {
  return (
    <div className={`stepper stepper-${size}`} role="group" aria-label={label}>
      <button
        type="button"
        className="stepper-btn"
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        aria-label="Уменьшить количество"
      >
        <MinusIcon width={16} height={16} />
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
        <PlusIcon width={16} height={16} />
      </button>
    </div>
  );
}
