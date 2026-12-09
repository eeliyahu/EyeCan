import { Icon } from './Icon.jsx';

export function DwellButton({
  id,
  label,
  className = '',
  icon,
  fast = false,
  extraDelay,
  control = false,
  tracking,
  chosen,
  progress = 0,
  remaining = '',
  onKeyboardActivate,
  onMouseActivate,
  pressed,
  ariaLabel,
  disabled = false,
  unavailable = false,
}) {
  const classes = ['dwell', className, tracking && 'tracking', chosen && 'chosen']
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={classes}
      data-dwell-id={id}
      data-fast={fast ? 'true' : undefined}
      data-extra-delay={extraDelay}
      data-control={control ? 'true' : undefined}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      aria-disabled={unavailable || undefined}
      disabled={disabled}
      style={{ '--progress': `${chosen ? 100 : progress}%` }}
      onClick={(event) => {
        if (event.detail === 0) onKeyboardActivate?.(id);
        else onMouseActivate?.(id);
      }}
    >
      {icon && <Icon name={icon} />}
      {label && <span className="label">{label}</span>}
      {(tracking || chosen) && (
        <>
          <span className="fill" aria-hidden="true" />
          <span className="ring" aria-hidden="true">
            <span>{chosen ? <Icon name="check" className="ring-check" /> : remaining}</span>
          </span>
        </>
      )}
    </button>
  );
}
