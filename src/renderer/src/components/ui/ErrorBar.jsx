import { IoMdClose } from "react-icons/io";

import "./ErrorBar.css";

/** A bar at the top of the window with the exact error and an X to close it. */
const ErrorBar = ({ message, onClose }) =>
  message ? (
    <div className="error-bar" role="alert">
      <span className="error-bar__message" title={message}>
        {message}
      </span>
      <button type="button" className="error-bar__close" aria-label="Close" onClick={onClose}>
        <IoMdClose size={16} aria-hidden="true" />
      </button>
    </div>
  ) : null;

export default ErrorBar;
