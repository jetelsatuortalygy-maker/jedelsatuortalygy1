/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}', '../../packages/ui/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef7ff', 100: '#d9edff', 200: '#bce0ff', 300: '#8ecdff', 400: '#59b0ff',
          500: '#338dfd', 600: '#1d6ef2', 700: '#1558df', 800: '#1848b4', 900: '#1a408e',
        },
      },
    },
  },
  plugins: [],
};
