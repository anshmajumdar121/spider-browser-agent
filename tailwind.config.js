/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{ts,tsx,html}', './public/**/*.html'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        // Display: premium product-grade sans. Warm enough for Spider, steadier than a serif.
        display: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        // Body: clean grotesk with a little warmth.
        body: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        // Mono: for selectors, code snippets, tool args.
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        // Light-first warm palette — feels like sun on frosted glass, not a startup template.
        ink: {
          50:  '#fafaf7',
          100: '#f4f3ee',
          200: '#e9e6dd',
          300: '#d4cfc1',
          400: '#a8a193',
          500: '#7a7368',
          600: '#56504a',
          700: '#3a3530',
          800: '#252220',
          900: '#15130f',
        },
        // Single restrained accent — deep amber. NOT purple, NOT blue. Stands out.
        amber: {
          50:  '#fef9ec',
          100: '#fdefc9',
          200: '#fadc8d',
          300: '#f6c34f',
          400: '#f1a826',
          500: '#d9870f',
          600: '#b0640a',
          700: '#7e470a',
          800: '#5a3409',
          900: '#3a2207',
        },
      },
      backdropBlur: {
        glass: '24px',
        'glass-lg': '40px',
      },
      backdropSaturate: {
        glass: '180%',
      },
      boxShadow: {
        // Layered shadows for real glass depth — not the lazy single drop-shadow.
        glass: '0 1px 0 0 rgba(255, 255, 255, 0.55) inset, 0 0 0 1px rgba(0, 0, 0, 0.04), 0 8px 24px -8px rgba(20, 16, 10, 0.18)',
        'glass-strong': '0 1px 0 0 rgba(255, 255, 255, 0.65) inset, 0 0 0 1px rgba(0, 0, 0, 0.06), 0 20px 40px -16px rgba(20, 16, 10, 0.25)',
        'glass-dark': '0 1px 0 0 rgba(255, 255, 255, 0.08) inset, 0 0 0 1px rgba(255, 255, 255, 0.06), 0 12px 32px -8px rgba(0, 0, 0, 0.45)',
      },
      keyframes: {
        // Soft entrance for cards — used sparingly.
        'glass-rise': {
          '0%':   { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        // Aurora drift for the background — slow, peripheral, never distracting.
        'aurora':  {
          '0%, 100%': { transform: 'translate(0, 0) rotate(0deg)' },
          '50%':      { transform: 'translate(4%, -3%) rotate(2deg)' },
        },
      },
      animation: {
        'glass-rise': 'glass-rise 360ms cubic-bezier(0.16, 1, 0.3, 1) both',
        'aurora':     'aurora 24s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
