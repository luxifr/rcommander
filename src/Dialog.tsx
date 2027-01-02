import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton, TipProvider } from "./Tip";

// The backdrop belongs to the dialog element, so only the position tells them apart.
function outside(e: MouseEvent) {
  const box = e.currentTarget.getBoundingClientRect();
  return e.target === e.currentTarget &&
    (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
}

export function Dialog({ title, close, children, error }: {
  title: string; close: () => void; children: ReactNode; error: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // Browsers would focus the close button and may draw a focus ring on it.
    (element.querySelector<HTMLElement>("[data-autofocus]") ?? element).focus();
  }, []);
  return <dialog ref={dialog} tabIndex={-1} onCancel={e => { e.preventDefault(); close(); }} aria-label={title}
    onPointerDown={e => { pressedOutside.current = outside(e); }}
    onClick={e => { if (pressedOutside.current && outside(e)) close(); }}>
    <TipProvider>
      <header><h2>{title}</h2><IconButton tip="Close (Esc)" onClick={close}><X /></IconButton></header>
      {error && <div role="alert" className="problem">{error}</div>}
      <div className="body">{children}</div>
    </TipProvider>
  </dialog>;
}

export function Confirm({ children, busy, disabled, danger, confirm, cancel, cancelLabel = "Cancel" }: {
  children: ReactNode; busy: boolean; disabled?: boolean; danger?: boolean;
  confirm: () => void; cancel: () => void; cancelLabel?: string;
}) {
  return <div className="actions">
    <button className="eu-btn" disabled={busy} onClick={cancel}>{cancelLabel}</button>
    <button className="eu-btn" data-variant={danger ? "emergency" : "primary"} disabled={busy || disabled}
      onClick={confirm}>{children}</button>
  </div>;
}
