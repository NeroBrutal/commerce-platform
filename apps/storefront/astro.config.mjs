import node from '@astrojs/node';
import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  security: { csp: { directives: ["default-src 'none'", "font-src 'self'", "base-uri 'none'", "form-action 'self'"] } },
  devToolbar: { enabled: false },
});
