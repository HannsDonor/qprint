import { useEffect, type RefObject } from "react";

export function usePrintDialog(dialog: RefObject<HTMLDialogElement | null>, focusTarget: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const opener = document.activeElement;
    const startScroll = window.scrollY;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modal.showModal();
    focusTarget.current?.focus({ preventScroll: true });
    if (window.scrollY !== startScroll) window.scrollTo({ top: startScroll, behavior: "instant" });
    return () => {
      if (modal.open) modal.close();
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
      if (window.scrollY !== startScroll) window.scrollTo({ top: startScroll, behavior: "instant" });
    };
  }, [dialog, focusTarget]);
}
