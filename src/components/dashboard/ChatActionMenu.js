import { useId, useRef, useState } from "react";
import { X } from "lucide-react";
import styles from "./ChatActionMenu.module.css";

export default function ChatActionMenu({ label, icon: Icon, subtitle, actions, disabled, above = false }) {
  const dialog = useRef(null);
  const id = useId();
  const [open, setOpen] = useState(false);

  function show(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const panel = dialog.current;
    panel.style.setProperty("--anchor-x", `${above ? bounds.left : window.innerWidth - bounds.right}px`);
    panel.style.setProperty("--anchor-y", `${above ? window.innerHeight - bounds.top : bounds.bottom}px`);
    panel.showModal();
    panel.scrollTop = 0;
    setOpen(true);
  }

  return (
    <>
      <button
        type="button"
        className={`${styles.trigger} ${above ? "" : styles.more}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onClick={show}
      >
        <Icon size={23} aria-hidden="true" />
        {!above && <span className={styles.caption}>{label}</span>}
      </button>
      <dialog
        ref={dialog}
        id={id}
        aria-label={label}
        className={styles.panel}
        data-above={above}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className={styles.content}>
          <div className={styles.heading}>
            <div>
              <h3>{label}</h3>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <button type="button" className={styles.trigger} aria-label="Close" onClick={() => dialog.current.close()}>
              <X size={19} aria-hidden="true" />
            </button>
          </div>
          {actions.filter(Boolean).map(({ key, label: text, icon: Glyph, onSelect, disabled, danger, divider }) => (
            <button
              type="button"
              key={key || text}
              className={styles.action}
              data-danger={danger}
              data-divider={divider}
              disabled={disabled}
              onClick={() => {
                dialog.current.close();
                onSelect();
              }}
            >
              <Glyph size={18} aria-hidden="true" />
              {text}
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}
