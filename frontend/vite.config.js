import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import frappeui from "frappe-ui/vite";

export default defineConfig({
	plugins: [
		frappeui({
			// index.html is the page's Jinja template: the build writes the hashed file names into it and
			// copies it to www. It hands the app its values itself, so frappe-ui adds no boot script.
			buildConfig: { indexHtmlPath: "../omniquery/www/omniquery.html" },
			jinjaBootData: false,
		}),
		vue(),
	],
	build: {
		rollupOptions: {
			// one script, so an app that opened offline never needs a file it does not have
			output: { inlineDynamicImports: true },
		},
	},
});
