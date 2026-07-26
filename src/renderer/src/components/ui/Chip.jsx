import "./Chip.css";

const Chip = ({ children, active = false, reset = false, onClick, onContextMenu, title }) => (
  <button
    type="button"
    className={`chip ${active ? "chip--active" : ""} ${reset ? "chip--reset" : ""}`}
    onClick={onClick}
    onContextMenu={onContextMenu}
    title={title}
    aria-pressed={active}
  >
    {children}
  </button>
);

export default Chip;
