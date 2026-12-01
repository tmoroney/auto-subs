/** @type {import('tailwindcss').Config} */

import tailwindcssAnimate from "tailwindcss-animate";

export default {
    darkMode: ["class"],
    content: [
    "./src/**/*.{html,js,jsx,ts,tsx,css}"
  ],
  theme: {
  	extend: {
  		fontFamily: {
  			sans: ['var(--font-sans)'],
  			mono: ['var(--font-mono)']
  		},
  		transitionDuration: {
  			DEFAULT: '100ms'
  		},
  		transitionTimingFunction: {
  			smooth: 'cubic-bezier(0.32, 0.72, 0, 1)'
  		},
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)',
  			slab: 'var(--radius-slab)'
  		},
  		colors: {
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			signal: 'hsl(var(--signal))',
  			action: 'hsl(var(--action))',
  			slab: {
  				DEFAULT: 'hsl(var(--slab))',
  				raised: 'hsl(var(--slab-raised))'
  			},
  			ink: 'hsl(var(--ink))',
  			pane: 'hsl(var(--pane))',
  			'tick-off': 'hsl(var(--tick-off))',
  			border: 'hsl(var(--border))',
  			ring: 'hsl(var(--ring))'
  		}
  	}
  },
  plugins: [tailwindcssAnimate],
}
