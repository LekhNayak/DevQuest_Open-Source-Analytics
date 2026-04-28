export type ToastType = 'error' | 'success' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

type Listener = (items: ToastItem[]) => void;

let items: ToastItem[] = [];
const listeners = new Set<Listener>();

function notify() {
  listeners.forEach((l) => l([...items]));
}

export const toast = {
  show(message: string, type: ToastType = 'info', durationMs = 4500) {
    const id = Math.random().toString(36).slice(2, 9);
    items = [...items, { id, message, type }];
    notify();
    setTimeout(() => {
      items = items.filter((t) => t.id !== id);
      notify();
    }, durationMs);
  },
  error(message: string) { this.show(message, 'error'); },
  success(message: string) { this.show(message, 'success'); },
  info(message: string) { this.show(message, 'info'); },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
