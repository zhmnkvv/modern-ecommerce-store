import { CheckIcon } from "./Icons";

export interface ToastMessage {
  id: number;
  text: string;
}

export function Toast({ message, onOpenCart }: { message: ToastMessage | null; onOpenCart: () => void }) {
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {message && (
        <div key={message.id} className="toast">
          <CheckIcon width={18} height={18} />
          <span className="toast-text">{message.text}</span>
          <button type="button" className="toast-action" onClick={onOpenCart}>
            Корзина
          </button>
        </div>
      )}
    </div>
  );
}
