import React from 'react';
import { ButtonVariant, getButtonStyles } from './styles';

interface MenuItem {
  label: string;
  onClick: () => Promise<void> | void;
}

interface SplitButtonProps {
  children: React.ReactNode;
  variant?: ButtonVariant;
  onClick: () => Promise<void> | void;
  /** Dropdown items. Ignored when onChevronClick is provided. */
  menuItems?: MenuItem[];
  /** When set, the side part is a plain button (no dropdown): it calls this instead of
      opening the menu. The queue's Open uses it for its new-tab part. */
  onChevronClick?: () => void;
  /** Marks the side part as "its panel is open" (the default glyph flips to ▲). */
  chevronActive?: boolean;
  /** FORK (2026-11-21): what the side part shows instead of ▼ / ▲ — Open's ↗ icon. */
  chevronContent?: React.ReactNode;
  /** FORK (2026-11-21): the side part's tooltip (default "More scheduling options"). */
  chevronTitle?: string;
  /** FORK (2026-11-21): greys out and blocks the side part — for a side part that acts,
      like Open's new tab, rather than opening a panel. */
  chevronDisabled?: boolean;
  style?: React.CSSProperties;
  title?: string;
  /** Greys out and blocks the main click area (the side part follows `chevronDisabled`). */
  disabled?: boolean;
}

const CHEVRON_WIDTH = 28;

export function SplitButton({
  children,
  variant = 'secondary',
  onClick,
  menuItems = [],
  onChevronClick,
  chevronActive = false,
  chevronContent,
  chevronTitle = 'More scheduling options',
  chevronDisabled = false,
  style,
  title,
  disabled = false,
}: SplitButtonProps) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (menuOpen) {
      // Force iframe to expand to fit the absolute dropdown
      document.body.style.paddingBottom = '150px';
    } else {
      document.body.style.paddingBottom = '';
      return;
    }

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.body.style.paddingBottom = '';
    };
  }, [menuOpen]);

  const styles = getButtonStyles();
  const variantStyles =
    variant === 'primary'
      ? styles.primary
      : variant === 'danger'
        ? styles.danger
        : styles.secondary;

  const chevronBorderColor =
    style?.backgroundColor
      ? 'rgba(255,255,255,0.3)'
      : variant === 'primary'
      ? 'rgba(255,255,255,0.3)'
      : 'var(--rn-clr-border-primary)';

  // b01355e sync: upstream's buttons went flat (components/buttons/styles.ts lost hoverShadow
  // and defaultShadow): no lift and no shadow on hover, but a tint for a bordered button and a
  // slight brightening for a filled one — as Button.tsx does, so a split button and the plain
  // buttons beside it answer the pointer the same way.
  const filled = variant === 'primary' || !!style?.backgroundColor;
  const hoverOn = (el: HTMLElement) => {
    if (filled) el.style.filter = styles.hoverFilter;
    else el.style.backgroundColor = styles.hoverBackground;
  };
  const hoverOff = (el: HTMLElement) => {
    el.style.filter = 'none';
    if (!filled) el.style.backgroundColor = 'var(--rn-clr-background-secondary)';
  };

  return (
    <div ref={containerRef} style={{ position: 'relative', display: 'inline-flex' }}>
      {/* Main button */}
      <button
        onClick={async () => { if (!disabled) await onClick(); }}
        disabled={disabled}
        title={title}
        style={{
          ...styles.base,
          ...variantStyles,
          ...(disabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
          borderTopRightRadius: 0,
          borderBottomRightRadius: 0,
          borderRight: 'none',
          ...style,
        }}
        onMouseEnter={(e) => {
          if (!disabled) hoverOn(e.currentTarget);
        }}
        onMouseLeave={(e) => hoverOff(e.currentTarget)}
      >
        {children}
      </button>

      {/* Side part: the chevron toggle, or what `chevronContent` puts there */}
      <button
        onClick={() => {
          if (chevronDisabled) return;
          if (onChevronClick) onChevronClick();
          else setMenuOpen((v) => !v);
        }}
        disabled={chevronDisabled}
        title={chevronTitle}
        style={{
          ...styles.base,
          ...variantStyles,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          ...style,
          minWidth: 'unset',
          width: `${CHEVRON_WIDTH}px`,
          padding: '0 4px',
          borderTopLeftRadius: 0,
          borderBottomLeftRadius: 0,
          borderLeft: `1px solid ${chevronBorderColor}`,
          ...(chevronDisabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
        }}
        onMouseEnter={(e) => {
          if (!chevronDisabled) hoverOn(e.currentTarget);
        }}
        onMouseLeave={(e) => hoverOff(e.currentTarget)}
      >
        {chevronContent ?? <span style={{ fontSize: '10px', lineHeight: 1 }}>{chevronActive ? '▲' : '▼'}</span>}
      </button>

      {/* Dropdown menu */}
      {menuOpen && !onChevronClick && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: '4px',
            minWidth: '100%',
            backgroundColor: 'var(--rn-clr-background-primary)',
            border: '1px solid var(--rn-clr-border-primary)',
            borderRadius: '8px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            zIndex: 100,
            overflow: 'hidden',
          }}
        >
          {menuItems.map((item, i) => (
            <button
              key={i}
              onClick={async () => {
                setMenuOpen(false);
                await item.onClick();
              }}
              style={{
                display: 'block',
                width: '100%',
                padding: '8px 14px',
                fontSize: '12px',
                fontWeight: 500,
                color: 'var(--rn-clr-content-primary)',
                backgroundColor: 'transparent',
                border: 'none',
                cursor: 'pointer',
                textAlign: 'left',
                whiteSpace: 'nowrap',
                transition: 'background-color 0.15s',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--rn-clr-background-tertiary)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
