import { createContext, type ReactNode, useContext, useEffect, useRef } from 'react';

const Depth = createContext(0);

export interface SheetProps {
  title: string;
  open: boolean;
  onClose?: () => void;
  children?: ReactNode;
}
// Owns focus, Escape and nesting depth. Whether it is open is not its
// decision: that arrives as a prop.
export function Sheet({ title, open, onClose, children }: SheetProps) {
  const depth = useContext(Depth);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = root.current;
    if (!open || !node) return;
    const previous = document.activeElement;
    node.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose?.();
    };
    node.addEventListener('keydown', onKeyDown);
    return () => {
      node.removeEventListener('keydown', onKeyDown);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <Depth.Provider value={depth + 1}>
      <section ref={root} tabIndex={-1} aria-label={title} data-depth={depth}>
        <h2>{title}</h2>
        {children}
      </section>
    </Depth.Provider>
  );
}
