/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        surface: {
          0: '#0b0d10',
          1: '#111418',
          2: '#171b20',
          3: '#1e242b'
        },
        accent: {
          DEFAULT: '#7c9cff',
          soft: '#4b5e99'
        }
      }
    }
  },
  plugins: []
}
