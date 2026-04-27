/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        gh: {
          bg:      '#0d1117',
          canvas:  '#161b22',
          overlay: '#21262d',
          border:  '#30363d',
          text:    '#e6edf3',
          muted:   '#8b949e',
          blue:    '#2f81f7',
          green:   '#3fb950',
          red:     '#f85149',
          yellow:  '#d29922',
          orange:  '#f0883e',
        },
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Helvetica', 'Arial', 'sans-serif'],
        mono: ['"SFMono-Regular"', 'Consolas', '"Liberation Mono"', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
