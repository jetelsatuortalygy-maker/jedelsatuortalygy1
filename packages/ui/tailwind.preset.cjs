// ЖСО, design system «Протокол» (design handoff 02.12.2026, handoff/tailwind.tokens.js).
// Shared by apps/web and apps/admin: `presets: [require('@jso/ui/tailwind.preset.cjs')]`.
//
// Besides the named tokens (paper, sheet, ink, seal, ok, warn, bad, info, neutral, demo…) the legacy Tailwind
// palettes used across the pages (slate, brand, red, green, amber, blue) are remapped onto the same tokens, so
// every screen speaks one colour language even where its markup was not rewritten by hand.

const ink = { DEFAULT: '#121A2B', 2: '#3C4659', 3: '#5D6779', 4: '#8A93A3' };

const slate = {
  50: '#F5F6F8', // paper
  100: '#EEF1F4', // well
  200: '#E2E5EA', // ≈ line .12 on white
  300: '#D1D5DC', // ≈ line .18 (inputs, secondary buttons)
  400: '#8A93A3', // ink-4, only inactive
  500: '#5D6779', // ink-3, captions
  600: '#3C4659', // ink-2
  700: '#3C4659',
  800: '#1F2738',
  900: '#121A2B', // ink
  950: '#0B111E',
};

const seal = {
  DEFAULT: '#1E4A9C',
  hover: '#173C82',
  press: '#12316B',
  tint: '#E8EEF8',
  line: '#9DB3DB',
  focus: '#3D6BC4',
};

const brand = {
  50: '#E8EEF8',
  100: '#DCE5F4',
  200: '#BFD0EC',
  300: '#9DB3DB',
  400: '#6A8CCB',
  500: '#3D6BC4',
  600: '#1E4A9C',
  700: '#173C82',
  800: '#12316B',
  900: '#0E2754',
};

const green = {
  50: '#F1F8F4', 100: '#E6F3EC', 200: '#C8E4D4', 300: '#9BCDB3', 400: '#5FA883',
  500: '#2E8A5C', 600: '#1B6B45', 700: '#165A3A', 800: '#1B6B45', 900: '#0F3F27',
};
const amber = {
  50: '#FFF9EA', 100: '#FFF3D6', 200: '#F6E0A8', 300: '#E9C77A', 400: '#D9A640',
  500: '#B07A12', 600: '#8A5300', 700: '#8A5300', 800: '#8A5300', 900: '#5C3700', 950: '#3D2E00',
};
const red = {
  50: '#FDF5F3', 100: '#FBECE8', 200: '#F2CFC7', 300: '#E5AFA4', 400: '#D0705F',
  500: '#B8442F', 600: '#A8321F', 700: '#8E2918', 800: '#8E2918', 900: '#5E1A0F',
};
const blue = {
  50: '#F2F7FB', 100: '#E7F0F7', 200: '#CBDDEC', 300: '#A9C6DE', 400: '#6C9BC2',
  500: '#2F6E9C', 600: '#1F5A85', 700: '#1F5A85', 800: '#1F5A85', 900: '#143B57',
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  theme: {
    extend: {
      colors: {
        paper: '#F5F6F8',
        sheet: '#FFFFFF',
        well: '#EEF1F4',
        field: '#FBFCFD',
        photo: '#E3E7ED',
        ink,
        seal,
        line: {
          DEFAULT: 'rgba(18,26,43,.12)',
          soft: 'rgba(18,26,43,.07)',
          input: 'rgba(18,26,43,.16)',
          button: 'rgba(18,26,43,.18)',
          strong: 'rgba(18,26,43,.24)',
          hover: 'rgba(18,26,43,.30)',
          ink: '#121A2B',
        },
        row: { hover: '#F7F8FA' },
        ok: { DEFAULT: '#1B6B45', bg: '#E6F3EC', line: '#9BCDB3' },
        warn: { DEFAULT: '#8A5300', bg: '#FFF3D6', line: '#E9C77A' },
        bad: { DEFAULT: '#A8321F', bg: '#FBECE8', line: '#E5AFA4', hover: '#8E2918' },
        info: { DEFAULT: '#1F5A85', bg: '#E7F0F7', line: '#A9C6DE' },
        neutral: { DEFAULT: '#4A5568', bg: '#EEF0F3', line: '#C9CED6' },
        demo: { DEFAULT: '#FFE27A', ink: '#3D2E00', line: '#E5C54B' },
        overlay: 'rgba(18,26,43,.48)',
        // legacy palettes → design tokens
        slate,
        gray: slate,
        brand,
        green,
        emerald: green,
        amber,
        yellow: amber,
        red,
        blue,
      },
      borderColor: { DEFAULT: 'rgba(18,26,43,.12)' },
      fontFamily: {
        sans: ['"IBM Plex Sans"', '"Noto Sans SC"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        caption: ['12px', { lineHeight: '16px', fontWeight: '500' }],
        'body-sm': ['14px', { lineHeight: '20px' }],
        label: ['14px', { lineHeight: '20px', fontWeight: '500' }],
        btn: ['15px', { lineHeight: '22px', fontWeight: '500' }],
        body: ['16px', { lineHeight: '24px' }],
        h4: ['18px', { lineHeight: '26px', fontWeight: '600' }],
        h3: ['20px', { lineHeight: '28px', fontWeight: '600' }],
        h2: ['24px', { lineHeight: '32px', fontWeight: '600', letterSpacing: '-0.01em' }],
        h1: ['32px', { lineHeight: '40px', fontWeight: '600', letterSpacing: '-0.015em' }],
        display: ['40px', { lineHeight: '48px', fontWeight: '600', letterSpacing: '-0.02em' }],
        'price-xl': ['56px', { lineHeight: '60px', fontWeight: '600', letterSpacing: '-0.02em' }],
        'code-cell': ['24px', { lineHeight: '32px', fontWeight: '600' }],
      },
      spacing: {
        'screen-m': '16px',
        'screen-t': '32px',
        'screen-d': '80px',
        cell: '12px',
        'sidebar-admin': '240px',
        'sidebar-cabinet': '248px',
      },
      maxWidth: { content: '1280px', modal: '440px', 'modal-form': '640px', toast: '400px', measure: '420px' },
      borderRadius: {
        // design: xs 4 (badges), sm 6 (buttons, fields), md 10 (cards, tables), lg 14 (modals)
        xs: '4px',
        sm: '4px',
        DEFAULT: '4px',
        md: '6px',
        lg: '6px',
        xl: '10px',
        '2xl': '14px',
        card: '10px',
        modal: '14px',
      },
      boxShadow: {
        // depth is drawn with lines; shadows only for floating layers
        sm: 'none',
        DEFAULT: 'none',
        line: 'inset 0 0 0 1px rgba(18,26,43,.12)',
        'line-hover': 'inset 0 0 0 1px rgba(18,26,43,.30)',
        input: 'inset 0 0 0 1px rgba(18,26,43,.16)',
        'btn-sec': 'inset 0 0 0 1px rgba(18,26,43,.18)',
        'btn-danger': 'inset 0 0 0 1px #E5AFA4',
        focus: '0 0 0 2px #FFFFFF, 0 0 0 4px #3D6BC4',
        'focus-danger': '0 0 0 2px #FFFFFF, 0 0 0 4px #A8321F',
        pop: '0 0 0 1px rgba(18,26,43,.08), 0 4px 12px -2px rgba(18,26,43,.10)',
        md: '0 0 0 1px rgba(18,26,43,.08), 0 4px 12px -2px rgba(18,26,43,.10)',
        float: '0 0 0 1px rgba(18,26,43,.08), 0 8px 24px -4px rgba(18,26,43,.14)',
        lg: '0 0 0 1px rgba(18,26,43,.08), 0 8px 24px -4px rgba(18,26,43,.14)',
        modal: '0 0 0 1px rgba(18,26,43,.08), 0 24px 48px -12px rgba(18,26,43,.24)',
        xl: '0 0 0 1px rgba(18,26,43,.08), 0 24px 48px -12px rgba(18,26,43,.24)',
        '2xl': '0 0 0 1px rgba(18,26,43,.08), 0 24px 48px -12px rgba(18,26,43,.24)',
      },
      height: { 'btn-sm': '36px', btn: '44px', 'btn-lg': '56px', input: '44px', badge: '24px', demo: '40px', 'tab-m': '40px' },
      minHeight: { 'btn-sm': '36px', btn: '44px', 'btn-lg': '56px', input: '44px', badge: '24px', demo: '40px', 'tab-m': '40px' },
      transitionDuration: { press: '120ms', pop: '180ms', modal: '240ms' },
      transitionTimingFunction: { out: 'cubic-bezier(.23,1,.32,1)' },
      keyframes: {
        'jso-in': { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'none' } },
        'jso-fade': { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: {
        'jso-in': 'jso-in 240ms cubic-bezier(.23,1,.32,1)',
        'jso-fade': 'jso-fade 180ms cubic-bezier(.23,1,.32,1)',
      },
    },
  },
};
