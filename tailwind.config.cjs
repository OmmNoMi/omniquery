const { default: frappeUIPreset } = require("frappe-ui/tailwind");
const colors = require("tailwindcss/colors");

module.exports = {
	presets: [frappeUIPreset],
	// relative: the globs are read from this file's folder, not from wherever the build or the tests
	// run (test/guards/template_classes.test.js builds from the bench root too)
	content: {
		relative: true,
		files: [
			"./src/**/*.{vue,js,ts,jsx,tsx}",
			"./omniquery/www/omniquery.html",
			// only the parts of frappe-ui the PWA draws with. Its own `content` list adds the editor,
			// calendar and charts, which more than doubles the stylesheet a phone downloads.
			"./node_modules/frappe-ui/src/{components,composables,utils}/**/*.{vue,js,ts,jsx,tsx}",
			"!./node_modules/frappe-ui/src/**/{stories,__tests__}/**",
		],
	},
	darkMode: "class",
	theme: {
		extend: {
			colors: {
				slate: colors.slate,
				emerald: colors.emerald,
				amber: colors.amber,
				rose: colors.rose,
				brand: {
					blue: '#4285F4',
					green: '#34A853',
					red: '#EA4335',
					yellow: '#FBBC05',
					purple: '#673AB7',
				}
			},
			fontFamily: {
				sans: ['"Google Sans"', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
				mono: ['"JetBrains Mono"', 'monospace'],
			}
		}
	}
};
