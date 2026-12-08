import { Icon } from './Icon.jsx';

export function DwellButton({
  id,
  label,
  className = '',
  icon,
  fast = false,
  control = false,
  tone,
  surface,
  tracking,
  chosen,
  progress = 0,
  remaining = '',
  onKeyboardActivate,
  onMouseActivate,
  pressed,
  ariaLabel,
  tabIndex,
  ariaDisabled,
  disabled = false,
}) {
  const classes = [className, tracking && 'tracking', chosen && 'chosen']
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={classes}
      data-dwell-id={id}
      data-fast={fast ? 'true' : undefined}
      data-control={control ? 'true' : undefined}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      aria-disabled={ariaDisabled}
      tabIndex={tabIndex}
      disabled={disabled}
      data-unavailable={disabled ? 'true' : undefined}
      style={{ '--tone': tone, '--tile-bg': surface }}
      onClick={(event) => {
        if (event.detail === 0) onKeyboardActivate?.(id);
        else onMouseActivate?.(id);
      }}
    >
      {icon && <Icon name={icon} />}
      <span>{label}</span>
      <span
        className="ring"
        hidden={!tracking && !chosen}
        aria-hidden="true"
        style={{ '--progress': `${chosen ? 100 : progress}%` }}
      >
        <span>{chosen ? '✓' : remaining}</span>
      </span>
    </button>
  );
}
