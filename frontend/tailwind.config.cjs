/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Instrument Serif', 'Georgia', 'serif'],
        sans: ['Public Sans', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'SF Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        // Surface hierarchy
        'bg-base': 'var(--surface)',
        surface: 'var(--surface-container)',
        'surface-lowest': 'var(--surface-container-lowest)',
        'surface-low': 'var(--surface-container-low)',
        'surface-high': 'var(--surface-container-high)',
        'surface-highest': 'var(--surface-container-highest)',
        'surface-bright': 'var(--surface-bright)',

        // Text
        'text-main': 'var(--on-surface)',
        'text-muted': 'var(--on-surface-variant)',
        'text-dim': 'var(--on-surface-dim)',

        // Primary Accent (Ember / Terracotta)
        accent: 'var(--primary)',
        'accent-strong': 'var(--primary-strong)',
        'accent-container': 'var(--primary-container)',
        'accent-dim': 'var(--primary-dim)',
        'accent-amber': 'var(--tertiary)',

        // Secondary (Verdigris / Jade — AI & Connections)
        teal: 'var(--secondary)',
        'teal-container': 'var(--secondary-container)',
        'teal-dim': 'var(--secondary-dim)',

        // Legacy compat
        border: 'var(--outline)',
        'bg-highlight': 'var(--surface-container-low)',

        // Error
        error: 'var(--error)',
      },
      borderRadius: {
        organic: '1.25rem',
        'md-lg': '0.75rem',
      },
      boxShadow: {
        ambient: 'var(--shadow-ambient)',
        float: 'var(--shadow-float)',
        glow: 'var(--shadow-glow)',
      },
      transitionTimingFunction: {
        'ease-out-custom': 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [],
};
