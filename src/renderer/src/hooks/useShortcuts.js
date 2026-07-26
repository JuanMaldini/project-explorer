import { useEffect, useRef } from "react";

const isTypingTarget = (target) => {
  const tag = target?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable;
};

/**
 * Global keyboard shortcuts.
 *
 * Everything except Escape is ignored while a text field has focus, so typing
 * "n" in the search box never opens a dialog.
 */
export const useShortcuts = ({ onUndo, onRedo, onAdd, onEscape }) => {
  const handlers = useRef({});
  handlers.current = { onUndo, onRedo, onAdd, onEscape };

  useEffect(() => {
    const onKeyDown = (event) => {
      const { onUndo: undo, onRedo: redo, onAdd: add, onEscape: escape } =
        handlers.current;

      if (event.key === "Escape") {
        if (escape?.()) event.preventDefault();
        return;
      }

      if (isTypingTarget(event.target)) return;
      if (!event.ctrlKey && !event.metaKey) return;

      const key = event.key.toLowerCase();

      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo?.();
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        redo?.();
      } else if (key === "n") {
        event.preventDefault();
        add?.();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
};
