import { useState, useEffect } from 'react';
import { X, CheckCircle, AlertCircle, Info } from 'lucide-react';
import { toast, type ToastItem } from '../../lib/toast';
import { cn } from '../../utils/cn';

const ICONS = {
  error:   AlertCircle,
  success: CheckCircle,
  info:    Info,
};

const STYLES = {
  error:   'border-[#f85149] bg-[#f8514912] text-[#f85149]',
  success: 'border-[#3fb950] bg-[#3fb95012] text-[#3fb950]',
  info:    'border-gh-blue  bg-[#388bfd12] text-gh-blue',
};

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const Icon = ICONS[item.type];
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-3 px-4 py-3 rounded-md border text-sm shadow-lg',
        STYLES[item.type],
      )}
    >
      <Icon className="h-4 w-4 mt-0.5 flex-shrink-0" />
      <p className="flex-1 text-gh-text">{item.message}</p>
      <button
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex-shrink-0 opacity-60 hover:opacity-100 transition-opacity"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export default function ToastContainer() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => toast.subscribe(setItems), []);

  if (items.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]">
      {items.map((item) => (
        <ToastCard
          key={item.id}
          item={item}
          onDismiss={() => setItems((prev) => prev.filter((t) => t.id !== item.id))}
        />
      ))}
    </div>
  );
}
