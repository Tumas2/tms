# The TMS website

The website at [tms.tums.se](https://tms.tums.se), built with [Astro](https://astro.build) and
[Starlight](https://starlight.astro.build) to plain HTML.

## Changing it

- **Docs:** Markdown files in `src/content/docs/docs/`. Each folder is a group in the sidebar; `sidebar.order` at the
  top of a file sets its place. A new file shows up by itself.
- **Feature pages:** `src/pages/index.astro` (home) and `src/pages/devices.astro`. The tiles' words are in the lists
  at the top of each file.
- **Text pages:** `src/pages/faq.md`, `privacy.md` and `credits.md`, in Markdown.
- **Look:** `src/styles/tokens.css` holds the TMS colours (the same as the app); `site.css` styles the feature pages,
  `docs.css` the docs.
- **Logo:** `src/assets/tms-logo-on-dark.svg` and `public/favicon.svg` are copies of the files in `brand/`.
- **Page counter:** `public/count.php`; setting it up is in `stats/README.md`.

## Trying it

```sh
npm install
npm run dev      # http://localhost:4321, reloading on changes
npm run build    # the finished site in dist/
```

## Going live

A push to `main` that changes `website/` builds the site and uploads it to one.com
(`.github/workflows/website.yml`). It can also be run by hand from the Actions tab.
