import "./IconButton.css";

const IconButton = ({
  icon: Icon,
  label,
  title,
  onClick,
  size = 18,
  variant = "",
  disabled = false,
  className = "",
  ...rest
}) => (
  <button
    type="button"
    className={`icon-btn ${variant ? `icon-btn--${variant}` : ""} ${className}`}
    aria-label={label}
    title={title ?? label}
    onClick={onClick}
    disabled={disabled}
    {...rest}
  >
    <Icon size={size} aria-hidden="true" />
  </button>
);

export default IconButton;
