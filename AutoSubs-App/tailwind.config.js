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
  			serif: ['var(--font-serif)'],
  			mono: ['var(--font-mono)']
  		},
  		transitionDuration: {
  			DEFAULT: '100ms',
  			'250': '250ms'
  		},
  		transitionTimingFunction: {
  			smooth: 'cubic-bezier(0.32, 0.72, 0, 1)'
  		},
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)',
  			slab: 'var(--radius-slab)',
  			row: 'var(--radius-row)'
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
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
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
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			chart: {
  				'1': 'hsl(var(--chart-1))',
  				'2': 'hsl(var(--chart-2))',
  				'3': 'hsl(var(--chart-3))',
  				'4': 'hsl(var(--chart-4))',
  				'5': 'hsl(var(--chart-5))'
  			},
  			sidebar: {
  				DEFAULT: 'hsl(var(--sidebar-background))',
  				foreground: 'hsl(var(--sidebar-foreground))',
  				primary: 'hsl(var(--sidebar-primary))',
  				'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
  				accent: 'hsl(var(--sidebar-accent))',
  				'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
  				border: 'hsl(var(--sidebar-border))',
  				ring: 'hsl(var(--sidebar-ring))'
  			}
  		},
  		keyframes: {
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			},
  			'highlight-fade': {
  				'0%': {
  					backgroundColor: 'rgb(254 240 138)',
  					borderColor: 'rgb(250 204 21)'
  				},
  				'100%': {
  					backgroundColor: 'transparent',
  					borderColor: 'transparent'
  				}
  			},
  			'highlight-fade-dark': {
  				'0%': {
  					backgroundColor: 'rgb(113 63 18 / 0.3)',
  					borderColor: 'rgb(161 98 7)'
  				},
  				'100%': {
  					backgroundColor: 'transparent',
  					borderColor: 'transparent'
  				}
  			},
  			'slide-up': {
  				from: {
  					transform: 'translateY(100%)',
  					opacity: '0'
  				},
  				to: {
  					transform: 'translateY(0)',
  					opacity: '1'
  				}
  			}
  		},
  		animation: {
  			'accordion-down': 'accordion-down 0.2s ease-out',
  			'accordion-up': 'accordion-up 0.2s ease-out',
  			'highlight-fade': 'highlight-fade 1s ease-out forwards',
  			'highlight-fade-dark': 'highlight-fade-dark 1s ease-out forwards',
  			'slide-up': 'slide-up 0.3s ease-out'
  		}
  	}
  },
  plugins: [tailwindcssAnimate],
}
