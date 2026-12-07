import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { formatTenge, formatTiyn } from '@jso/shared';
import { cx } from './cx';
import { Icon, type IconName } from './icons';

/**
 * Base components of the «Протокол» design system (design handoff 02.12.2026, handoff/HANDOFF.md):
 * calm bank/exchange look, depth drawn with 1px lines, one accent («печать» #1E4A9C), status never by colour alone.
 */

/** Set by Modal: a danger button inside a confirmation dialog is the only place where it is filled red. */
const InModal = createContext(false);

type Variant = 'primary' | 'secondary' | 'danger' | 'danger-solid' | 'ghost' | 'demo' | 'link';
const variants: Record<Variant, string> = {
  primary: 'bg-seal text-white hover:bg-seal-hover active:bg-seal-press',
  secondary: 'bg-white text-ink shadow-btn-sec hover:bg-row-hover hover:shadow-line-hover',
  danger: 'j-danger bg-white text-bad shadow-btn-danger hover:bg-bad-bg hover:shadow-[inset_0_0_0_1px_#A8321F]',
  'danger-solid': 'j-danger bg-bad text-white hover:bg-bad-hover',
  ghost: 'text-ink-2 hover:bg-well hover:text-ink',
  demo: 'bg-demo text-demo-ink shadow-[inset_0_0_0_1px_#E5C54B] hover:brightness-95',
  link: 'text-seal underline-offset-4 hover:underline',
};
const disabledCls =
  'disabled:cursor-not-allowed disabled:bg-well disabled:text-ink-4 disabled:shadow-none disabled:hover:bg-well disabled:active:scale-100';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** sm 36 (dense admin tables), md 44, lg 56 (bid, deposit) */
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, className, children, disabled, ...rest },
  ref,
) {
  const inModal = useContext(InModal);
  const v: Variant = variant === 'danger' && inModal ? 'danger-solid' : variant;
  const sizes = {
    sm: 'min-h-btn-sm px-3 py-1.5 text-sm',
    md: 'min-h-btn px-5 py-2.5 text-btn',
    lg: 'min-h-btn-lg px-6 py-3 text-base font-semibold',
  };
  const off = disabled || loading;
  return (
    <button
      ref={ref}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md text-center font-medium transition-[transform,background-color,box-shadow] duration-press ease-out active:scale-[.97]',
        v === 'link' ? 'min-h-0 px-0 py-0' : sizes[size],
        variants[v],
        v !== 'link' && disabledCls,
        className,
      )}
      disabled={off}
      aria-disabled={off || undefined}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <Spinner className="h-4 w-4 shrink-0" />
      ) : (
        (v === 'danger' || v === 'danger-solid') && <Icon name="triangle" className="shrink-0" />
      )}
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx('animate-spin text-seal', className ?? 'h-5 w-5')} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-xl bg-white p-4 shadow-line sm:p-6', className)}>{children}</div>;
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-label text-ink">{label}</span>
      {children}
      {hint && !error && <span className="block text-[13px] leading-[18px] text-ink-3">{hint}</span>}
      {error && (
        <span className="flex items-start gap-1.5 text-[13px] leading-[18px] text-bad">
          <Icon name="triangle" size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </span>
      )}
    </label>
  );
}

const inputCls =
  'block w-full min-h-input rounded-md border-0 bg-field px-3 py-2.5 text-[15px] leading-[22px] text-ink shadow-input placeholder:text-ink-4 transition-shadow duration-press hover:shadow-[inset_0_0_0_1px_rgba(18,26,43,.30)] focus:outline-none focus:shadow-[inset_0_0_0_1px_#1E4A9C,0_0_0_3px_rgba(61,107,196,.25)] focus-visible:shadow-[inset_0_0_0_1px_#1E4A9C,0_0_0_3px_rgba(61,107,196,.25)] disabled:bg-well disabled:text-ink-3 [&[readonly]]:bg-well aria-[invalid=true]:shadow-[inset_0_0_0_1px_#A8321F]';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cx(inputCls, className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={cx(inputCls, 'min-h-24', className)} {...rest} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      className={cx(
        inputCls,
        'cursor-pointer appearance-none bg-[length:16px_16px] bg-[right_12px_center] bg-no-repeat pr-9',
        "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%235D6779' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")]",
        className,
      )}
      {...rest}
    />
  );
});

/**
 * Status tones. Meaning by the brief: green = good, yellow = waiting, red = deadline/ban/penalty,
 * seal (blue) = happening now, info = scheduled, gray = neutral.
 */
export type Tone = 'gray' | 'green' | 'yellow' | 'red' | 'blue' | 'purple' | 'seal';
const toneCls: Record<Tone, string> = {
  gray: 'bg-neutral-bg text-neutral shadow-[inset_0_0_0_1px_#C9CED6]',
  green: 'bg-ok-bg text-ok shadow-[inset_0_0_0_1px_#9BCDB3]',
  yellow: 'bg-warn-bg text-warn shadow-[inset_0_0_0_1px_#E9C77A]',
  red: 'bg-bad-bg text-bad shadow-[inset_0_0_0_1px_#E5AFA4]',
  blue: 'bg-info-bg text-info shadow-[inset_0_0_0_1px_#A9C6DE]',
  purple: 'bg-seal-tint text-seal shadow-[inset_0_0_0_1px_#9DB3DB]',
  seal: 'bg-seal-tint text-seal shadow-[inset_0_0_0_1px_#9DB3DB]',
};
const toneIcon: Record<Tone, IconName> = {
  gray: 'dot',
  green: 'checkCircle',
  yellow: 'clock',
  red: 'triangle',
  blue: 'info',
  purple: 'play',
  seal: 'play',
};

/** Status label: 24px high, own icon + text (never colour only); wraps instead of truncating. */
export function Badge({
  tone = 'gray',
  icon,
  children,
  className,
}: {
  tone?: Tone;
  icon?: IconName | false;
  children: ReactNode;
  className?: string;
}) {
  const name = icon === false ? null : (icon ?? toneIcon[tone]);
  return (
    <span
      className={cx(
        'inline-flex min-h-badge max-w-full items-center gap-1.5 rounded-xs py-0.5 pl-1.5 pr-2 text-[13px] font-medium leading-[18px]',
        toneCls[tone],
        className,
      )}
    >
      {name && <Icon name={name} size={14} strokeWidth={2.2} className="shrink-0" />}
      <span className="min-w-0">{children}</span>
    </span>
  );
}

const alertCls: Record<Tone, string> = {
  gray: 'bg-white text-ink-2 shadow-line',
  green: 'bg-ok-bg text-ok shadow-[inset_0_0_0_1px_#9BCDB3]',
  yellow: 'bg-warn-bg text-warn shadow-[inset_0_0_0_1px_#E9C77A]',
  red: 'bg-bad-bg text-bad shadow-[inset_0_0_0_1px_#E5AFA4]',
  blue: 'bg-info-bg text-info shadow-[inset_0_0_0_1px_#A9C6DE]',
  purple: 'bg-seal-tint text-seal shadow-[inset_0_0_0_1px_#9DB3DB]',
  seal: 'bg-seal-tint text-seal shadow-[inset_0_0_0_1px_#9DB3DB]',
};
const alertIcon: Record<Tone, IconName> = { ...toneIcon, gray: 'info', blue: 'info' };

export function Alert({
  tone = 'blue',
  title,
  children,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div role="alert" className={cx('flex gap-3 rounded-xl px-4 py-3 text-sm leading-5', alertCls[tone])}>
      <Icon name={alertIcon[tone]} size={18} className="mt-px shrink-0" />
      <div className="min-w-0 flex-1 [&_a]:font-medium">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={cx(title ? 'mt-0.5' : undefined, 'text-ink-2 [&_*]:text-inherit')}>{children}</div>}
      </div>
    </div>
  );
}

/** Money display. `tenge` for lot prices, `tiyn` for wallet amounts. Tabular digits, NBSP before ₸. */
export function Money({
  tenge,
  tiyn,
  className,
}: {
  tenge?: number | bigint;
  tiyn?: number | bigint;
  className?: string;
}) {
  const text = tenge !== undefined ? formatTenge(BigInt(tenge)) : formatTiyn(BigInt(tiyn ?? 0));
  return <span className={cx('tnum whitespace-nowrap', className)}>{text}</span>;
}

/** «Денежная строка»: ink line on top, soft separators, label left, amount right. */
export function MoneyRows({
  rows,
  total,
  className,
}: {
  rows: Array<[ReactNode, ReactNode]>;
  total?: [ReactNode, ReactNode];
  className?: string;
}) {
  return (
    <dl className={cx('j-money', className)}>
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
      {total && (
        <div className="!py-3">
          <dt className="!font-semibold !text-ink">{total[0]}</dt>
          <dd className="text-[20px] leading-7">{total[1]}</dd>
        </div>
      )}
    </dl>
  );
}

/**
 * Yellow strip above the header on every screen in demo mode. It cannot be closed. `action` (the demo panel) sits at
 * its right end on a phone, so nothing floats over the page there; from `md` up the panel floats in the corner.
 */
export function DemoBanner({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div
      role="note"
      className={cx(
        'flex min-h-[36px] items-center gap-2.5 bg-demo px-4 py-1.5 text-[13px] font-medium leading-[18px] text-demo-ink shadow-[inset_0_-1px_0_#E5C54B] sm:min-h-demo sm:text-sm',
        action ? 'justify-between text-left md:justify-center md:text-center' : 'justify-center text-center',
      )}
      data-testid="demo-banner"
    >
      <span className="flex items-center gap-2.5">
        <Icon name="flask" className="shrink-0" />
        <span>{text}</span>
      </span>
      {action}
    </div>
  );
}

export const LANGS = [
  { v: 'kk', l: 'ҚАЗ' },
  { v: 'ru', l: 'РУС' },
  { v: 'en', l: 'ENG' },
  { v: 'zh-Hans', l: '中文' },
] as const;

/** Language segments on a well: ҚАЗ · РУС · ENG · 中文. `wide` stretches them (phone menu, 40px high). */
export function LanguageSwitcher({
  value,
  onChange,
  label,
  wide,
}: {
  value: string;
  onChange: (lang: string) => void;
  label: string;
  wide?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx('gap-0.5 rounded-lg bg-well p-[3px]', wide ? 'grid grid-cols-4' : 'inline-flex')}
      data-testid="lang-switcher"
    >
      {LANGS.map((o) => {
        const on = value === o.v || (o.v === 'zh-Hans' && value.startsWith('zh'));
        return (
          <button
            key={o.v}
            type="button"
            lang={o.v}
            aria-pressed={on}
            onClick={() => onChange(o.v)}
            className={cx(
              'rounded-[5px] px-2.5 text-xs font-semibold transition-colors duration-press',
              wide ? 'min-h-tab-m text-[13px]' : 'min-h-[30px]',
              on ? 'bg-white text-ink shadow-[0_0_0_1px_rgba(18,26,43,.07)]' : 'text-ink-2 hover:text-ink',
            )}
            data-testid={`lang-${o.v}`}
          >
            {o.l}
          </button>
        );
      })}
    </div>
  );
}

/** Segmented filter on a well (selected segment is a white sheet). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: ReactNode; count?: number }>;
  label?: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cx('inline-flex flex-wrap gap-0.5 rounded-lg bg-well p-[3px]', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cx(
              'inline-flex min-h-[34px] items-center gap-1.5 rounded-[5px] px-3 text-sm font-medium',
              on ? 'bg-white text-ink shadow-[0_0_0_1px_rgba(18,26,43,.07)]' : 'text-ink-2 hover:text-ink',
            )}
          >
            {o.label}
            {o.count !== undefined && <span className="tnum text-xs text-ink-3">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Table({
  head,
  children,
  empty,
}: {
  head: ReactNode[];
  children: ReactNode;
  empty?: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-xl bg-white shadow-line">
      <table className="min-w-full text-sm">
        <thead className="bg-field">
          <tr className="shadow-[inset_0_-1px_0_rgba(18,26,43,.12)]">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-semibold text-ink-3">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[rgba(18,26,43,.07)] [&>tr:hover]:bg-row-hover">{children}</tbody>
      </table>
      {empty}
    </div>
  );
}

export function Td({
  children,
  className,
  colSpan,
}: {
  children?: ReactNode;
  className?: string;
  colSpan?: number;
}) {
  return (
    <td colSpan={colSpan} className={cx('h-11 px-3 py-2.5 align-middle text-ink', className)}>
      {children}
    </td>
  );
}

export function PageTitle({
  children,
  actions,
  eyebrow,
  lead,
}: {
  children: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
  lead?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <div className="j-eyebrow mb-1.5">{eyebrow}</div>}
        <h1 className="text-[26px] font-semibold leading-[34px] tracking-[-0.01em] text-ink sm:text-h1">{children}</h1>
        {lead && <p className="mt-2 max-w-2xl text-body text-ink-2">{lead}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * Dialog: 440 (or 640 for forms), radius 14, buttons on the right. On phones it slides up from the bottom.
 * `danger` adds the 4px red strip on top; a `danger` Button inside it is drawn filled.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  size = 'md',
  danger,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  size?: 'md' | 'form';
  danger?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex animate-jso-fade items-end justify-center bg-overlay sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cx(
          'relative max-h-[92vh] w-full animate-jso-in overflow-y-auto rounded-t-2xl bg-white p-5 shadow-modal sm:rounded-2xl sm:p-6',
          size === 'form' ? 'sm:max-w-modal-form' : 'sm:max-w-[520px]',
          danger && 'pt-6 sm:pt-7',
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {danger && <div className="absolute inset-x-0 top-0 h-1 bg-bad" aria-hidden />}
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-h3 text-ink">{title}</h2>
          <button
            onClick={onClose}
            className="-mr-2 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-well hover:text-ink"
            aria-label="close"
          >
            <Icon name="x" size={18} />
          </button>
        </div>
        <InModal.Provider value={true}>{children}</InModal.Provider>
      </div>
    </div>
  );
}

/**
 * Six-digit one-time code: six 48×56 cells over a single real input (numeric keyboard, SMS autofill,
 * paste and screen readers keep working).
 */
export const CodeInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & { onValue: (v: string) => void }
>(function CodeInput({ onValue, className, value, ...rest }, ref) {
  const v = String(value ?? '');
  return (
    <span className={cx('group relative inline-grid grid-cols-6 gap-2', className)}>
      {Array.from({ length: 6 }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className={cx(
            'tnum flex h-14 w-11 items-center justify-center rounded-md bg-field text-code-cell text-ink shadow-input sm:w-12',
            i === Math.min(v.length, 5) &&
              'group-focus-within:shadow-[inset_0_0_0_1px_#1E4A9C,0_0_0_3px_rgba(61,107,196,.25)]',
          )}
        >
          {v[i] ?? ''}
        </span>
      ))}
      <input
        ref={ref}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        pattern="\d{6}"
        value={v}
        className="code-input absolute inset-0 h-full w-full cursor-text rounded-md border-0 bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent focus:shadow-none focus-visible:shadow-none"
        onChange={(e) => onValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
        {...rest}
      />
    </span>
  );
});

/**
 * One component for «loading / empty / error / no access» on any cabinet or admin screen:
 * icon in a 56 circle + 20/600 title + one sentence (≤ 420) + one action.
 */
export function ScreenState({
  kind,
  title,
  text,
  action,
  className,
}: {
  kind: 'loading' | 'empty' | 'error' | 'denied';
  title?: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  if (kind === 'loading') {
    return (
      <div className={cx('space-y-3', className)} aria-busy="true">
        <div className="h-8 w-1/3 rounded-md bg-well" />
        <div className="h-24 rounded-xl bg-well" />
        <div className="h-24 rounded-xl bg-well" />
      </div>
    );
  }
  const look = {
    empty: { icon: 'search', cls: 'bg-well text-ink-3' },
    error: { icon: 'triangle', cls: 'bg-bad-bg text-bad' },
    denied: { icon: 'lock', cls: 'bg-warn-bg text-warn' },
  }[kind] as { icon: IconName; cls: string };
  return (
    <div className={cx('flex flex-col items-center rounded-xl bg-white px-5 py-12 text-center shadow-line sm:px-8 sm:py-16', className)}>
      <span className={cx('flex h-14 w-14 items-center justify-center rounded-full', look.cls)}>
        <Icon name={look.icon} size={26} />
      </span>
      {title && <h2 className="mt-4 text-h3 text-ink">{title}</h2>}
      {text && <p className="mt-2 max-w-measure text-[15px] leading-[22px] text-ink-2">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
