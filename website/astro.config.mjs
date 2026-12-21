// The TMS website (tms.tums.se). Feature pages are in src/pages, the docs are Markdown files in
// src/content/docs/docs. `npm run build` writes the finished site to dist/.
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { count } from './src/count.mjs';

export default defineConfig({
  site: 'https://tms.tums.se',
  integrations: [
    starlight({
      title: 'TMS',
      description: 'A media server for your home.',
      logo: { src: './src/assets/tms-logo-on-dark.svg', replacesTitle: true },
      favicon: '/favicon.svg',
      head: [{ tag: 'script', content: count }],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/Tumas2/tms' }],
      editLink: { baseUrl: 'https://github.com/Tumas2/tms/edit/main/website/' },
      customCss: ['@fontsource-variable/figtree', './src/styles/tokens.css', './src/styles/docs.css'],
      // The site is dark only, like TMS itself.
      components: {
        ThemeSelect: './src/components/Empty.astro',
        SocialIcons: './src/components/DocsLinks.astro',
      },
      expressiveCode: { themes: ['github-dark-default'] },
      sidebar: [
        { label: 'Getting started', items: [{ autogenerate: { directory: 'docs/getting-started' } }] },
        { label: 'Your library', items: [{ autogenerate: { directory: 'docs/library' } }] },
        { label: 'Apps and devices', items: [{ autogenerate: { directory: 'docs/apps' } }] },
        { label: 'Running the server', items: [{ autogenerate: { directory: 'docs/server' } }] },
      ],
    }),
  ],
});
