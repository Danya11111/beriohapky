/**
 * CHANGE: Telegram-style button with color variants (primary, blue, purple, gray, orange).
 * Supports dark mode via WebApp.colorScheme + prefers-color-scheme. Hover/press effects only — no business logic.
 */

import { useMemo } from 'react';

export type TGButtonVariant = 'primary' | 'blue' | 'purple' | 'gray' | 'orange';

const VARIANT_STYLES: Record<
  TGButtonVariant,
  { bg: string; bgHover: string; bgActive: string; text: string; border?: string }
> = {
  primary: { bg: '#2e7d32', bgHover: '#388e3c', bgActive: '#1b5e20', text: '#fff' },
  blue: { bg: '#1976d2', bgHover: '#1e88e5', bgActive: '#1565c0', text: '#fff' },
  purple: { bg: '#7b1fa2', bgHover: '#8e24aa', bgActive: '#6a1b9a', text: '#fff' },
  gray: { bg: '#616161', bgHover: '#757575', bgActive: '#424242', text: '#fff' },
  orange: { bg: '#e65100', bgHover: '#ef6c00', bgActive: '#bf360c', text: '#fff' },
};

// CHANGE: dark mode — slightly dimmer for contrast in dark theme
const VARIANT_STYLES_DARK: Record<
  TGButtonVariant,
  { bg: string; bgHover: string; bgActive: string; text: string; border?: string }
> = {
  primary: { bg: '#388e3c', bgHover: '#43a047', bgActive: '#2e7d32', text: '#fff' },
  blue: { bg: '#1e88e5', bgHover: '#2196f3', bgActive: '#1976d2', text: '#fff' },
  purple: { bg: '#8e24aa', bgHover: '#9c27b0', bgActive: '#7b1fa2', text: '#fff' },
  gray: { bg: '#757575', bgHover: '#9e9e9e', bgActive: '#616161', text: '#fff' },
  orange: { bg: '#ef6c00', bgHover: '#ff9800', bgActive: '#e65100', text: '#fff' },
};

export interface TGButtonProps {
  variant?: TGButtonVariant;
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  /** Use as nav item (no border-radius, full width in flex) */
  asNavItem?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export function TGButton({
  variant = 'primary',
  children,
  onClick,
  disabled,
  asNavItem,
  className = '',
  style = {},
}: TGButtonProps) {
  const isDark = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const tg = (window as unknown as { Telegram?: { WebApp?: { colorScheme?: string } } }).Telegram?.WebApp;
    const scheme = tg?.colorScheme;
    if (scheme === 'dark') return true;
    if (scheme === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false;
  }, []);
  const s = useMemo(() => (isDark ? VARIANT_STYLES_DARK[variant] : VARIANT_STYLES[variant]), [variant, isDark]);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={className}
      style={{
        backgroundColor: s.bg,
        color: s.text,
        border: s.border ?? 'none',
        borderRadius: asNavItem ? 0 : 12,
        padding: asNavItem ? '8px 12px' : '10px 20px',
        fontSize: 14,
        fontWeight: 600,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        transition: 'transform 0.15s ease, background-color 0.2s ease, box-shadow 0.2s ease',
        ...style,
      }}
      onMouseDown={(e) => {
        if (disabled) return;
        e.currentTarget.style.backgroundColor = s.bgActive;
        e.currentTarget.style.transform = 'scale(0.98)';
      }}
      onMouseUp={(e) => {
        e.currentTarget.style.backgroundColor = s.bg;
        e.currentTarget.style.transform = '';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.backgroundColor = s.bg;
        e.currentTarget.style.transform = '';
      }}
      onMouseEnter={(e) => {
        if (disabled) return;
        e.currentTarget.style.backgroundColor = s.bgHover;
      }}
    >
      {children}
    </button>
  );
}
