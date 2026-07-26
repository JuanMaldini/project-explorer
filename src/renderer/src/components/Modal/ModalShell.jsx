import { useEffect, useRef } from "react";
import { IoMdClose } from "react-icons/io";

import IconButton from "@/components/ui/IconButton";

import "./ModalShell.css";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Overlay, header and focus management shared by both modals.
 * Escape is handled globally in `useShortcuts`; here we only trap Tab so
 * keyboard focus cannot wander behind the dialog.
 */
const ModalShell = ({ title, onClose, variant = "", children }) => {
  const cardRef = useRef(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement;

    const onKeyDown = (event) => {
      if (event.key !== "Tab") return;

      const focusable = [...(cardRef.current?.querySelectorAll(FOCUSABLE) ?? [])];
      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const card = cardRef.current;
    card?.addEventListener("keydown", onKeyDown);

    return () => {
      card?.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
    };
  }, []);

  return (
    <div
      className="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={cardRef}
        className={`modal-card ${variant ? `modal-card--${variant}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-card__header">
          <h2 className="modal-card__title">{title}</h2>

          <IconButton
            icon={IoMdClose}
            label="Close"
            title="Close  (Esc)"
            onClick={onClose}
          />
        </div>

        {children}
      </div>
    </div>
  );
};

export default ModalShell;
