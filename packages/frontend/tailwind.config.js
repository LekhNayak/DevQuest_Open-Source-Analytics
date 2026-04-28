/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand:        '#4F8DF5',
        'brand-dark': '#3873DD',
        black:        '#000000',
        white:        '#FFFFFF',
        surface:      '#F8F8F8',
        danger:       '#EF4444',
        success:      '#22C55E',
        warning:      '#EAB308',
        orange:       '#F97316',
      },
      boxShadow: {
        neo:    '4px 4px 0px #000000',
        'neo-lg': '6px 6px 0px #000000',
        'neo-sm': '2px 2px 0px #000000',
      },
      borderWidth: {
        neo:       '2px',
        'neo-thick': '3px',
      },
      borderRadius: {
        neo: '12px',
      },
      fontFamily: {
        display: ['Space Grotesk', 'sans-serif'],
        body:    ['Inter', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
