// Dark, Pocket Casts-like look. Colours, corners and the font are variables.
export const STYLE = `
@font-face { font-family: 'Figtree'; font-style: normal; font-weight: 400 800; font-display: swap;
  src: url(/fonts/figtree-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'Figtree'; font-style: normal; font-weight: 400 800; font-display: swap;
  src: url(/fonts/figtree-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }

:root {
  --bg: #16171a; --sidebar: #1c1d21; --surface: #22242a; --raised: #2a2c31; --control: #3a3d44; --control-hover: #474a52;
  --text: #f5f5f7; --text-2: #a8abb3; --text-3: #7d818b; --accent: #f43e37; --error: #ff8a84;
  --radius: 8px; --radius-sm: 6px; --radius-xs: 4px;
  --font: 'Figtree', system-ui, sans-serif;
  --sidebar-width: 220px;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; background: var(--bg); color: var(--text); font: 400 15px/1.5 var(--font); -webkit-font-smoothing: antialiased; }
/* Keep clear of the phone's status bar and notches (the app draws edge to edge; 0 in a normal browser). */
body { padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left); }
a { color: var(--text); text-decoration-color: var(--text-3); text-underline-offset: 3px; }
a:hover { text-decoration-color: var(--text); }
h1 { margin: 0 0 12px; font-size: 34px; line-height: 1.15; font-weight: 800; letter-spacing: -0.02em; }
h2 { margin: 32px 0 12px; font-size: 22px; line-height: 1.2; font-weight: 800; letter-spacing: -0.01em; }
h3 { margin: 24px 0 8px; font-size: 17px; font-weight: 700; }
p { margin: 0 0 12px; }
ul, ol { margin: 0 0 12px; padding-left: 1.4em; }
li { margin: 4px 0; }
img { max-width: 100%; border-radius: var(--radius-sm); }
.muted { color: var(--text-2); }
.error { color: var(--error); font-weight: 600; }
:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }

table { border-collapse: separate; border-spacing: 0 4px; margin: 0 0 12px; max-width: 100%; }
th { padding: 4px 12px; text-align: left; vertical-align: bottom; color: var(--text-3); font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
td { padding: 10px 12px; text-align: left; vertical-align: top; background: var(--surface); }
td:first-child { border-radius: var(--radius) 0 0 var(--radius); }
td:last-child { border-radius: 0 var(--radius) var(--radius) 0; }
td:only-child { border-radius: var(--radius); }

button, .button, input[type=submit], summary.button, ::file-selector-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 40px; padding: 0 16px; border: 0; border-radius: var(--radius);
  background: var(--control); color: var(--text); font: 700 14px var(--font); text-decoration: none; cursor: pointer;
}
button:hover, .button:hover, ::file-selector-button:hover { background: var(--control-hover); }
button:disabled { opacity: 0.5; cursor: default; }
.primary { background: var(--accent); color: #fff; }
.primary:hover { background: #ff554e; }
input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), select, textarea {
  min-height: 40px; padding: 0 12px; border: 0; border-radius: var(--radius);
  background: var(--surface); color: var(--text); font: 500 15px var(--font); max-width: 100%;
}
textarea { padding: 10px 12px; line-height: 1.5; }
td input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), td select, td textarea { background: var(--control); }
::placeholder { color: var(--text-3); }
input[type=checkbox], input[type=radio], input[type=range] { accent-color: var(--accent); }
input[type=checkbox], input[type=radio] { width: 18px; height: 18px; vertical-align: -3px; }
input[type=file] { font: 500 14px var(--font); color: var(--text-2); }
::file-selector-button { margin-right: 10px; }
label { color: var(--text); }
details { margin: 0 0 12px; }
summary { cursor: pointer; color: var(--text-2); font-weight: 600; }
summary:hover { color: var(--text); }

/* Shell: sidebar, top bar, content. */
.app { display: flex; min-height: 100vh; }
.sidebar {
  position: sticky; top: 0; height: 100vh; overflow-y: auto; flex: none; width: var(--sidebar-width);
  padding: 24px 16px; background: var(--sidebar); display: flex; flex-direction: column; gap: 24px;
}
.logo { display: flex; align-items: center; gap: 10px; padding: 0 12px; font-weight: 800; font-size: 22px; letter-spacing: -0.02em; text-decoration: none; }
.logo-mark { width: 28px; height: 28px; border-radius: var(--radius-xs); background: var(--accent); flex: none; }
.side-nav { display: flex; flex-direction: column; gap: 2px; }
.side-nav-bottom { margin-top: auto; }
.side-link {
  display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: var(--radius);
  color: var(--text-2); font-weight: 600; font-size: 15px; text-decoration: none;
}
.side-link:hover { color: var(--text); background: var(--surface); }
.side-link[aria-current] { color: var(--text); background: var(--raised); font-weight: 700; }
.side-badge { margin-left: auto; padding: 2px 6px; border-radius: var(--radius-sm); background: var(--accent); color: #fff; font-size: 12px; font-weight: 700; }
.avatar {
  width: 32px; height: 32px; flex: none; border-radius: var(--radius); background: var(--control);
  display: inline-flex; align-items: center; justify-content: center; color: var(--text); font-weight: 700;
}
.content { flex: 1 1 auto; min-width: 0; padding: 20px 40px 140px; }
.topbar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 28px; }
.topbar .logo { display: none; padding: 0; font-size: 20px; }
.search {
  flex: 1 1 320px; max-width: 560px; display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 14px;
  border-radius: var(--radius); background: var(--surface); color: var(--text-2);
}
.search input:not([type=checkbox]) { flex: 1 1 auto; min-width: 0; padding: 0; background: transparent; }
.search-key { padding: 1px 7px; border-radius: var(--radius-xs); background: var(--control); color: var(--text-3); font: 600 12px inherit; }
.search:focus-within .search-key { display: none; }
.search-link { display: none; }
.search-page { display: none; margin: 0 0 20px; max-width: none; }
.search-where { margin-top: 2px; color: var(--text-2); font-size: 14px; overflow-wrap: anywhere; }
.search-hits .row { flex-wrap: nowrap; align-items: flex-start; }
.search-hits .row-main { flex: 1 1 0; }
.search-hits .row-side { align-self: center; }
mark { background: transparent; color: var(--accent); font-weight: 700; }
.icon-button { width: 44px; height: 44px; min-height: 0; padding: 0; background: var(--surface); }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.crumbs { margin-bottom: 16px; font-size: 14px; color: var(--text-2); }
.crumbs a { color: var(--text-2); text-decoration: none; }
.crumbs a:hover { color: var(--text); }
.crumbs [aria-current] { color: var(--text); }
.crumbs .sep { margin: 0 6px; color: var(--text-3); }
.tabbar { display: none; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; margin: 0 0 20px; }
.tile { display: flex; align-items: center; gap: 16px; padding: 20px; border-radius: var(--radius); background: var(--surface); text-decoration: none; }
.tile:hover { background: var(--raised); }
.tile > span { display: flex; flex-direction: column; }
.tile strong { font-size: 17px; }
.segmented { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 3px; margin: 0 0 20px; border-radius: var(--radius); background: var(--surface); }
.segmented a { display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 16px; border-radius: var(--radius-sm); color: var(--text-2); font-weight: 600; font-size: 14px; text-decoration: none; }
.segmented a:hover { color: var(--text); }
.segmented-label { display: flex; align-items: center; padding: 0 8px 0 10px; color: var(--text-3); font-size: 13px; font-weight: 700; }
.list-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.list-controls .segmented { margin: 0; }
.segmented a[aria-current] { background: var(--control); color: var(--text); font-weight: 700; }

/* Page parts. */
.page-head { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-end; justify-content: space-between; margin-bottom: 24px; }
.page-head h1 { margin: 0; }
.page-head p { margin: 4px 0 0; color: var(--text-2); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 0 0 12px; }
.actions form { margin: 0; }
.button.big, .actions .big { min-height: 48px; padding: 0 22px; font-size: 16px; }
.button.quiet { background: var(--raised); }
.button.quiet:hover { background: var(--control); }
.eyebrow { display: block; color: var(--text-3); font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.note { padding: 12px 16px; border-radius: var(--radius); background: var(--surface); color: var(--text-2); }
.note a { color: var(--text); }
.prepare-all { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
.notice { padding: 12px 16px; border-radius: var(--radius); background: var(--raised); }
.device-choices { display: flex; flex-direction: column; gap: 6px; }
.device-choice { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 8px 12px; border-radius: var(--radius-sm); background: var(--control); }
.device-choice.picked { outline: 2px solid var(--accent); }
.device-choice > span { display: flex; flex-direction: column; gap: 4px; flex: 1 1 auto; min-width: 0; }
.device-choice input[type=radio] { width: 20px; height: 20px; accent-color: var(--accent); flex: none; }
.device-choice .muted { font-size: 13px; }
.bridge-banner { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: baseline; justify-content: space-between; margin-bottom: 16px; }
.bridge-block { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--bg); }
.bridge-card { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 460px; }
.bridge-card h1 { margin: 0; }
.bridge-card p { margin: 0; color: var(--text-2); line-height: 1.5; }

/* Covers and cards. */
.cover { container-type: inline-size; position: relative; display: flex; align-items: flex-end; overflow: hidden; border-radius: var(--radius); background: var(--surface); }
.cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: 0; }
.cover-poster { aspect-ratio: 2 / 3; }
.cover-square { aspect-ratio: 1; }
.cover-wide { aspect-ratio: 16 / 9; }
/* Text and spacing scale with the cover's width, so the same number of lines always fits.
   Margin, not padding: overflow is clipped at the padding edge, so a cut-off line would show in it. */
.cover-title { margin: calc(7cqw / var(--cq-fix, 1)); font-weight: 800; font-size: calc(10.5cqw / var(--cq-fix, 1)); line-height: 1.15; color: #fff; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; overflow: hidden; }
.cover-wide .cover-title { margin: calc(5cqw / var(--cq-fix, 1)); font-size: calc(8.5cqw / var(--cq-fix, 1)); -webkit-line-clamp: 3; }
.cover-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: rgba(0, 0, 0, 0.5); }
.cover-progress span { display: block; height: 4px; background: var(--accent); }
.cover-progress span.light { background: var(--text); }
.cover-badge { position: absolute; top: 10px; left: 10px; display: inline-block; padding: 4px 8px; border-radius: var(--radius-sm); background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 12px; font-weight: 700; }
.cover-badge.accent { background: var(--accent); }
.cover-badge::first-letter { text-transform: uppercase; }
.cover-tick { position: absolute; top: 10px; right: 10px; width: 26px; height: 26px; border-radius: var(--radius-sm); background: rgba(0, 0, 0, 0.55); color: #fff; display: flex; align-items: center; justify-content: center; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 28px 20px; margin: 0 0 24px; }
.grid-wide { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
.card { display: flex; flex-direction: column; gap: 8px; min-width: 0; text-decoration: none; }
.card:hover .cover { filter: brightness(1.12); }
.card.dim .cover { opacity: 0.55; }
.card-title { font-weight: 700; font-size: 15px; line-height: 1.3; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.card-sub { margin-top: -6px; color: var(--text-2); font-size: 13px; }
.card-sub::first-letter { text-transform: uppercase; }

/* Detail pages: big cover beside the title and actions. */
.hero { display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-start; margin-bottom: 32px; }
.hero > .cover { width: 240px; flex: none; }
.hero > .cover-square { width: 260px; }
.hero-text { flex: 1 1 380px; min-width: 0; display: flex; flex-direction: column; gap: 14px; padding-top: 8px; }
.hero-text h1 { margin: 0; font-size: 48px; line-height: 1.05; overflow-wrap: anywhere; }
.hero-text p { margin: 0; }
.hero-text .actions { margin: 0; }
.description { max-width: 62ch; line-height: 1.6; color: #d6d8dd; white-space: pre-line; }
.progress-row { display: flex; align-items: center; gap: 12px; max-width: 420px; }
.progress-bar { flex: 1 1 auto; height: 4px; border-radius: 2px; background: var(--control); }
.progress-bar span { display: block; height: 4px; border-radius: 2px; background: var(--accent); }
.progress-row .muted { font-size: 14px; white-space: nowrap; }
.info-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.info-card { padding: 14px 16px; border-radius: var(--radius); background: var(--surface); }
.info-card .eyebrow { margin-bottom: 6px; }
.info-card strong { display: block; font-weight: 600; }
.info-card .muted { display: block; font-size: 14px; }
.file-details { color: var(--text-2); font-size: 14px; }
.file-details p { margin: 10px 0 0; line-height: 1.6; overflow-wrap: anywhere; }

.hero-wide > .cover { width: 360px; }
/* Edit item: fields for the chosen kind only (no JavaScript needed). */
.kind-choice { display: flex; flex-wrap: wrap; gap: 8px 20px; margin: 0 0 12px; padding: 0; border: 0; }
.kind-choice legend { padding: 0; margin-bottom: 6px; color: var(--text-2); font-size: 14px; font-weight: 600; }
.kind-choice label { display: flex; gap: 6px; align-items: center; }
.kind-fields:has(input[name=kind][value=movie]:checked) .episode-only,
.kind-fields:has(input[name=kind][value=episode]:checked) .movie-only { display: none; }
.season-picker { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 8px 0 4px; }
.season-menu { position: relative; margin: 0; }
.season-choice[aria-current] { background: var(--raised); box-shadow: inset 0 0 0 2px var(--text-3); }
.season-menu summary { list-style: none; }
.season-menu summary::-webkit-details-marker { display: none; }
.season-menu-list { position: absolute; z-index: 5; top: calc(100% + 6px); left: 0; display: grid; grid-template-columns: repeat(3, max-content); gap: 4px; max-height: 60vh; overflow-y: auto; padding: 8px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5); }
.season-menu-list a { padding: 8px 12px; border-radius: var(--radius-sm); text-decoration: none; white-space: nowrap; }
.season-menu-list a:hover { background: var(--control); }
.season-menu-list a[aria-current] { background: var(--accent); color: #fff; }
.channel-avatar { display: flex; align-items: center; justify-content: center; flex: none; width: 72px; height: 72px; border-radius: 50%; object-fit: cover; color: #fff; font-weight: 800; font-size: 26px; }
.channel-avatar.big { width: 180px; height: 180px; font-size: 60px; }
.links { display: flex; flex-wrap: wrap; gap: 8px; }
.link-rows { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto; gap: 8px 12px; align-items: center; max-width: 820px; }
.link-rows input:not([type=checkbox]) { width: 100%; box-sizing: border-box; }
.link-remove { display: flex; gap: 6px; align-items: center; padding-top: 22px; white-space: nowrap; }
.channel-card { display: flex; gap: 16px; align-items: center; padding: 16px; border-radius: var(--radius); background: var(--surface); text-decoration: none; }
.channel-card:hover { background: var(--raised); }
.channel-card > span:last-child { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.channel-card strong { font-weight: 800; font-size: 18px; }
.channel-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; margin: 0 0 24px; }
.wide-row { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; max-width: 640px; padding: 12px; border-radius: var(--radius); background: var(--surface); text-decoration: none; }
.wide-row:hover { background: var(--raised); }
.wide-row > .cover { width: 192px; flex: none; }
.wide-row > span:last-child { display: flex; flex-direction: column; gap: 4px; flex: 1 1 200px; min-width: 0; }

.queue-now { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: center; padding: 16px; margin-bottom: 12px; border-radius: var(--radius); background: var(--surface); }
.queue-now .progress-bar { flex-basis: 100%; }

.library-cards { display: flex; flex-direction: column; gap: 8px; margin: 0 0 24px; }
.library-card { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: flex-start; padding: 16px; border-radius: var(--radius); background: var(--surface); }
.library-icon { width: 44px; height: 44px; flex: none; display: flex; align-items: center; justify-content: center; border-radius: var(--radius); background: var(--control); }
.library-path { overflow-wrap: anywhere; }
.library-card details { margin: 6px 0 0; }
.scan-cell { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; text-align: right; max-width: 280px; }
.form-card { padding: 20px; margin: 0 0 16px; border-radius: var(--radius); background: var(--surface); max-width: 960px; }
.setting-card { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; }
.setting-row { flex: 1 1 360px; display: flex; gap: 12px; align-items: flex-start; cursor: pointer; }
.setting-row input { margin-top: 3px; flex: none; }
.setting-row > span { display: flex; flex-direction: column; gap: 2px; }
.setting-row .muted { font-size: 14px; }
.form-card h2 { margin-top: 0; font-size: 19px; }
/* This box (box.tsx). */
.box-heading { margin: 24px 0 10px; font-size: 16px; color: var(--text-2); }
.box-page .row-side > span { color: var(--text); }
.box-section { margin-bottom: 32px; }
.choice-row { display: flex; flex-wrap: wrap; gap: 10px; }
.report-note { margin: 20px 0; }
[data-tv] .report-note { display: none; }
[data-tv] .report-note + button { margin-top: 24px; }
.form-card h3 { margin-top: 16px; font-size: 15px; color: var(--text-2); }
.form-card input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), .form-card select, .form-card textarea { background: var(--control); }
.field { display: flex; flex-direction: column; gap: 6px; margin: 0 0 12px; color: var(--text-2); font-size: 14px; font-weight: 600; }
.field input, .field textarea { width: 100%; max-width: 720px; color: var(--text); }
.field input[inputmode=numeric] { max-width: 120px; }
.tracks-table td { background: var(--raised); vertical-align: middle; }
.tracks-table tr:has(input[name=selected]:not(:checked)) td { opacity: 0.55; }
.image-kind { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; }
.image-kind h3 { margin: 0; }
.image-tiles { display: flex; flex-wrap: wrap; gap: 16px; }
.image-tile .link-remove { padding-top: 0; }
.image-tile { display: inline-flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.image-tile img { height: 140px; width: auto; max-width: 100%; }

.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 20px; }
.more-songs { display: flex; justify-content: center; margin: 16px 0; }
.chips a { display: inline-flex; align-items: center; gap: 8px; min-height: 38px; padding: 0 14px; border-radius: var(--radius); background: var(--surface); color: var(--text-2); font-weight: 600; font-size: 14px; text-decoration: none; }
.chips a:hover { color: var(--text); }
.chips a[aria-current] { background: var(--text); color: var(--bg); font-weight: 700; }
/* Games: console icons are RetroArch's SVGs used as a mask, so they take the text's colour. */
.console-icon { display: inline-block; flex: none; background: currentColor; -webkit-mask: var(--console-icon) center / contain no-repeat; mask: var(--console-icon) center / contain no-repeat; }
.console-badge { display: inline-flex; align-items: center; gap: 5px; }
.chip-number { color: var(--text-3); font-weight: 600; }
.chips a[aria-current] .chip-number { color: inherit; opacity: 0.7; }
.console-eyebrow { display: flex; align-items: center; gap: 8px; }
.game-files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; border-radius: var(--radius); overflow: hidden; }
.game-files li { display: flex; flex-direction: column; gap: 2px; padding: 12px 16px; background: var(--surface); }
.game-files li.dim { opacity: 0.6; }
.game-file-path { color: var(--text-3); font-size: 13px; overflow-wrap: anywhere; }
.hero-text h2 { margin: 12px 0 0; font-size: 20px; }
.game-states { max-width: 640px; border-radius: var(--radius); background: var(--raised); }
.game-states > summary { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 14px; list-style: none; cursor: pointer; }
.game-states > summary::-webkit-details-marker { display: none; }
.game-states-text { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; }
.game-states-text .muted { font-size: 13px; }
.game-states-thumbs { display: flex; gap: 4px; }
.game-states-thumbs img { width: 40px; height: 30px; border-radius: 4px; object-fit: cover; }
.game-states-device { padding: 4px 14px 14px; }
.game-states-note { margin: 0; padding: 4px 14px 0; font-size: 13px; }
.game-states-device h3 { margin: 6px 0 8px; font-size: 15px; }
.game-states-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
.game-state { display: flex; flex-direction: column; gap: 4px; color: var(--text-2); font-size: 12px; text-decoration: none; }
.game-state img, .game-state-picture { width: 100%; aspect-ratio: 4 / 3; border-radius: 6px; object-fit: cover; background: var(--control); }
.game-file-play { margin-top: 4px; font-size: 14px; font-weight: 600; }
/* Playing a game (app/actions/games/public/game-player.tsx): EmulatorJS full screen, TMS's own menu over it. */
.game-player { position: fixed; inset: 0; background: #000; color: #fff; }
/* On the TMS box the game plays in RetroArch, on top; this shows behind it and while it starts. */
.gp-native { display: flex; align-items: center; justify-content: center; background: #16171a; }
.gp-native-card { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; max-width: 720px; padding: 32px; }
.gp-native-card strong { font-size: 28px; }
.gp-native.gp-paused { background: #000; }
.gp-native-picture { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; filter: brightness(.8); }
.game-player #ejs-game { width: 100%; height: 100%; }
.gp-corner { position: absolute; z-index: 20; top: 12px; left: 12px; width: 44px; height: 44px; min-height: 0; padding: 0; border-radius: 50%; background: rgba(0, 0, 0, 0.45); color: #fff; opacity: 0.35; transition: opacity 0.2s; }
.gp-corner:hover, .gp-corner:focus-visible { opacity: 1; }
.gp-toast { position: absolute; z-index: 30; top: 16px; left: 50%; margin: 0; padding: 10px 16px; transform: translateX(-50%); border-radius: var(--radius); background: rgba(22, 23, 26, 0.92); font-weight: 600; pointer-events: none; }
.gp-menu-backdrop { position: absolute; z-index: 40; inset: 0; background: linear-gradient(90deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.6) 45%, rgba(0, 0, 0, 0.25) 100%); }
.gp-menu { position: absolute; top: 0; bottom: 0; left: 0; width: min(460px, 100%); box-sizing: border-box; padding: 40px 40px 24px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
.gp-menu h1 { margin: 0 0 12px; font-size: 30px; line-height: 1.15; }
.gp-eyebrow { color: var(--text-2); font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.gp-menu > button { justify-content: flex-start; min-height: 50px; padding: 0 18px; border-radius: var(--radius); background: rgba(255, 255, 255, 0.09); color: #fff; font-size: 17px; }
.gp-menu > button.gp-primary { background: #f5f5f7; color: #16171a; font-weight: 800; }
.gp-menu button:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
.gp-menu > button:last-of-type { margin-top: auto; }
.gp-group { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.gp-label { color: var(--text-2); font-size: 14px; font-weight: 700; }
.gp-segmented { display: flex; gap: 4px; padding: 4px; border-radius: var(--radius); background: rgba(255, 255, 255, 0.08); }
.gp-segmented button { flex: 1 1 0; min-height: 40px; padding: 0 8px; background: transparent; color: var(--text-2); font-size: 15px; }
.gp-segmented button[aria-pressed="true"] { background: var(--control); color: #fff; }
.gp-player { display: flex; align-items: center; gap: 12px; margin: 0; padding: 10px 14px; border-radius: var(--radius); background: rgba(255, 255, 255, 0.08); font-weight: 700; }
.gp-number { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; background: var(--accent); }
.gp-note { margin: 0; color: var(--text-2); font-size: 14px; }
.gp-menu > button .gp-aside { margin-left: auto; color: var(--text-2); font-size: 14px; font-weight: 600; }
/* Save states: a grid of slots with pictures (the menu widens for it). */
.gp-slots-menu { width: min(1100px, 100%); background: rgba(10, 10, 12, 0.92); }
.gp-slots { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.gp-slot { display: flex; gap: 12px; align-items: center; min-height: 0; padding: 8px; border-radius: var(--radius); background: rgba(255, 255, 255, 0.08); color: #fff; text-align: left; font-weight: 400; }
.gp-slot img, .gp-slot-picture { width: 112px; height: 84px; flex: none; border-radius: 6px; object-fit: cover; background: rgba(255, 255, 255, 0.06); }
.gp-slot-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: 14px; color: var(--text-2); }
.gp-slot-text strong { color: #fff; font-size: 17px; }
.gp-slot-empty { background: transparent; outline: 2px dashed rgba(255, 255, 255, 0.14); outline-offset: -2px; }
.gp-slot-confirm { background: #f5f5f7; }
.gp-slot-confirm .gp-slot-text, .gp-slot-confirm .gp-slot-text strong { color: #16171a; }
.gp-slot:disabled { opacity: 0.45; }
@media (max-width: 760px) { .gp-slots { grid-template-columns: repeat(2, minmax(0, 1fr)); } .gp-slot img, .gp-slot-picture { width: 80px; height: 60px; } }
.chip-count { padding: 1px 6px; border-radius: var(--radius-xs); background: var(--control); color: var(--text); font-size: 12px; }
.chip-count.on { background: var(--accent); color: #fff; }
.fill-strip { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; padding: 12px 16px; margin: 0 0 8px; border-radius: var(--radius); background: var(--raised); font-size: 14px; }
.fill-strip label { display: inline-flex; align-items: center; gap: 6px; color: var(--text-2); }
.fill-strip input:not([type=checkbox]) { background: var(--control); }
.review-table { width: 100%; }
.review-table td { vertical-align: middle; }
.review-table td input:not([type=checkbox]) { width: 100%; }
.review-table tr:has(input[name=selected]:checked) td { background: var(--raised); }
.review-table td .muted { font-size: 13px; }
.review-table td input[name^='title:'] { min-width: 280px; }
.review-table td:last-child { max-width: 380px; font-size: 13px; color: var(--text-2); }
.review-table .review-file { min-width: 180px; overflow-wrap: anywhere; }
/* How the page works (New files): always shown on bigger screens, folded on a phone. */
@media (min-width: 761px) {
  .review-help > summary { display: none; }
  .review-help::details-content { content-visibility: visible; display: contents; }
}
.review-help p { margin: 0 0 12px; }
/* Counts the ticked rows for the import bar on a phone. */
.review-form { counter-reset: ticked; }
.review-form input[name=selected]:checked { counter-increment: ticked; }
@media (max-width: 760px) {
  /* One swipeable row instead of a block of tabs. */
  .scroll-row { display: flex; flex-wrap: nowrap; max-width: 100%; overflow-x: auto; scrollbar-width: none; }
  .scroll-row > * { flex: none; }
  .review-help { margin: 0 0 12px; }
  .review-help > summary { cursor: pointer; color: var(--text-2); font-weight: 600; padding: 4px 0; }
  .review-help[open] > summary { margin-bottom: 8px; }
  /* Each row a card: tick and title on top, the rest stacked under it, the file small at the bottom. */
  .review-table, .review-table tbody { display: block; overflow: visible; }
  .review-table thead tr { display: flex; align-items: center; gap: 10px; padding: 0 12px 8px; }
  .review-table thead th { display: none; padding: 0; }
  .review-table thead th:first-child { display: flex; align-items: center; gap: 10px; }
  .review-table thead th:first-child::after { content: 'Tick all'; color: var(--text-2); font-size: 14px; font-weight: 600; text-transform: none; letter-spacing: 0; }
  .review-table tr { display: grid; grid-template-columns: 28px minmax(0, 1fr) minmax(0, 1fr); gap: 10px; align-items: start; padding: 12px; margin: 0 0 8px; border-radius: var(--radius); background: var(--surface); }
  .review-table tr:has(input[name=selected]:checked) { background: var(--raised); }
  .review-table tr:has(input[name=selected]:checked) td { background: transparent; }
  .review-table td { display: block; grid-column: 2 / -1; padding: 0; border: 0; min-width: 0; max-width: none; }
  .review-table td.review-tick { grid-column: 1; grid-row: 1; padding-top: 10px; }
  .review-table td.review-title { grid-row: 1; }
  /* Season and Episode side by side; the rest the full width. */
  .review-table td[data-label='Season'] { grid-column: 2; }
  .review-table td[data-label='Episode'] { grid-column: 3; }
  .review-table td input[name^='title:'] { min-width: 0; }
  .review-table td[data-label]::before { content: attr(data-label); display: block; margin: 0 0 4px; color: var(--text-3); font-size: 12px; font-weight: 700; }
  .review-table td.review-movie { display: flex; flex-direction: row-reverse; justify-content: flex-end; align-items: center; gap: 10px; }
  .review-table td.review-movie::before { margin: 0; font-size: 14px; color: var(--text-2); }
  .review-table td.review-file { min-width: 0; font-size: 12px; color: var(--text-3); }
  .review-table .show-picker, .review-table .show-picker.compact { min-width: 0; }
  .fill-strip > label { flex: 1 1 100%; }
  .fill-strip-rest > label { flex: 1 1 calc(50% - 7px); }
  .fill-strip-rest > label input { flex: 1; min-width: 0; width: 100%; }
  .fill-strip .show-picker.compact { min-width: 0; flex: 1; }
  /* The import bar: only once something is ticked, with how many. */
  .review-form:not(:has(input[name=selected]:checked)) .sticky-bar { display: none; }
  .review-form .sticky-bar { gap: 8px; }
  .review-form .sticky-bar > * { flex: 1 1 0; }
  .review-form .sticky-bar::before { content: counter(ticked) ' ticked'; flex: 1 1 100%; font-weight: 700; }
}
.info-tip { position: relative; display: inline-flex; }
.info-tip summary { list-style: none; cursor: pointer; display: inline-flex; padding: 4px; border-radius: 50%; color: var(--text-2); }
.info-tip summary::-webkit-details-marker { display: none; }
.info-tip summary:hover, .info-tip[open] summary { color: var(--text); background: var(--control); }
.info-tip-text { position: absolute; z-index: 10; bottom: calc(100% + 8px); left: -8px; width: min(340px, calc(100vw - 48px)); padding: 12px 14px; border-radius: var(--radius); background: var(--control); color: var(--text); font-size: 14px; line-height: 1.45; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5); }
.info-tip-text p { margin: 0 0 8px; }
.info-tip-text p:last-child { margin: 0; }
.sticky-option { display: inline-flex; align-items: center; gap: 4px; margin-right: auto; }
/* In the bottom bar the explanation opens above the whole bar, so it fits on a phone. */
.sticky-bar .info-tip { position: static; }
.sticky-bar .info-tip-text { left: 12px; right: 12px; width: auto; max-width: 420px; }
.menu-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; padding: 6px 10px 10px; }
.menu-form label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--text-2); }
.sticky-bar { position: sticky; z-index: 4; bottom: calc(var(--player-space, 0px) + 12px); display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: flex-end; padding: 12px 16px; margin: 12px 0; border-radius: var(--radius); background: var(--raised); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); }
body:has(.player) { --player-space: 80px; }

.dialog { max-width: 600px; margin: 24px auto; padding: 28px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5); }
.dialog h1 { font-size: 26px; }
.dialog .notice { background: var(--surface); margin-bottom: 12px; }
.file-list { margin: 8px 0 0; font-size: 14px; color: var(--text-2); overflow-wrap: anywhere; }

.people-page { display: flex; flex-direction: column; align-items: center; gap: 36px; padding: 24px 0; }
.people-page h1 { font-size: 40px; margin: 0; }
.people { display: flex; flex-wrap: wrap; gap: 28px; justify-content: center; align-items: flex-start; }
.people form { margin: 0; }
.person { display: flex; flex-direction: column; align-items: center; gap: 12px; min-height: 0; padding: 0; background: transparent; color: var(--text); font-size: 17px; font-weight: 700; cursor: pointer; list-style: none; }
.person:hover { background: transparent; }
.person::-webkit-details-marker { display: none; }
.person-tile { width: 140px; height: 140px; border-radius: var(--radius); display: flex; align-items: center; justify-content: center; color: #fff; font-size: 56px; font-weight: 800; }
.person:hover .person-tile { filter: brightness(1.12); }
.person.current .person-tile { box-shadow: 0 0 0 3px var(--accent); }
.person-tile.add { background: var(--surface); color: var(--text-2); }
.person-note { margin-top: -8px; color: var(--text-2); font-size: 13px; font-weight: 600; }
.person-language { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; }
.person-language p { margin: 0; max-width: 52ch; }
.person-add { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.person-add[open] summary { margin-bottom: 10px; }

/* "…" menu. */
.more-menu { position: relative; margin: 0; }
.more-menu summary { list-style: none; width: 48px; min-height: 48px; padding: 0; background: var(--raised); color: var(--text); }
.more-menu summary::-webkit-details-marker { display: none; }
.more-menu[open] summary { background: var(--control); }
.more-menu-list { position: absolute; z-index: 5; top: calc(100% + 6px); left: 0; min-width: 200px; padding: 6px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 20px 48px rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; }
.more-menu-list a, .more-menu-list button { display: flex; justify-content: flex-start; min-height: 40px; padding: 0 12px; border-radius: var(--radius-sm); background: transparent; color: var(--text); font-weight: 600; text-decoration: none; align-items: center; width: 100%; }
.more-menu-list a:hover, .more-menu-list button:hover { background: var(--control); }
.more-menu-list form { margin: 0; }

/* Rows: episodes, chapters, files. */
.rows { display: flex; flex-direction: column; gap: 4px; margin: 0 0 24px; padding: 0; list-style: none; }
/* Manage › Export and Import: the list on the left, the choices on the right. */
.transfer-grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 24px; align-items: start; }
.transfer-side { position: sticky; top: 16px; margin: 0; }
.transfer-side select { width: 100%; }
.transfer-choices { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
.transfer-rows .row { min-height: 52px; }
.transfer-seasons { flex-basis: 100%; list-style: none; margin: 4px 0 0 34px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.transfer-seasons li { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.transfer-grid .check-line { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; }
.transfer-grid .check-line input { margin-top: 4px; flex: none; }
@media (max-width: 900px) { .transfer-grid { grid-template-columns: 1fr; } .transfer-side { position: static; } }
/* The TV's "Import from this drive?" (import-offer.tsx): a wider sheet, items as cards to tick. */
.sheet.tv-import { max-width: 900px; max-height: 92vh; overflow: auto; }
.sheet.tv-import h3 { margin: 8px 0 0; font-size: 15px; color: var(--text-2); }
.tv-import-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; }
.tv-import-item { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-height: 76px; padding: 12px 14px; border-radius: var(--radius); background: var(--control); text-align: left; }
.tv-import-item.on { box-shadow: inset 0 0 0 3px var(--accent); }
.tv-import-item[disabled] { opacity: 0.5; }
.row { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; min-height: 64px; padding: 10px 16px; margin: 0; border-radius: var(--radius); background: var(--surface); }
.row.dim { opacity: 0.6; }
.row.current { background: var(--raised); box-shadow: inset 3px 0 0 var(--accent); }
.row-num { width: 28px; flex: none; color: var(--text-3); font-weight: 700; }
.row-main { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; }
.row-main a, .row-main strong { font-weight: 700; text-decoration: none; overflow-wrap: anywhere; }
.row-main .muted { font-size: 14px; }
.row-main .muted a { font-weight: 500; text-decoration: underline; text-decoration-color: var(--text-3); }
.row-side { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; color: var(--text-2); font-size: 14px; }
.row-side form { margin: 0; }
.row-thumb { width: 48px; flex: none; }
.row-thumb.cover-wide { width: 96px; }
.row-thumb .cover-title { display: none; }
.drag-handle { display: block; width: 24px; flex: none; color: var(--text-3); cursor: grab; touch-action: none; }
.drag-handle svg { display: block; margin: auto; }
.row.dragging { background: var(--control); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); position: relative; z-index: 2; }
.play-button { width: 40px; height: 40px; min-height: 0; padding: 0; flex: none; }
.badge { display: inline-block; padding: 4px 8px; border-radius: var(--radius-sm); background: var(--control); color: var(--text); font-size: 12px; font-weight: 700; }
.badge::first-letter { text-transform: uppercase; }
.badge.big { padding: 0 16px; min-height: 48px; display: inline-flex; align-items: center; font-size: 15px; }
.badge.accent { background: var(--accent); color: #fff; }
.status-tick { display: inline-flex; align-items: center; gap: 4px; color: var(--text-2); }

/* Switch: a checkbox drawn as an on/off switch. */
.switch { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 14px; border-radius: var(--radius); background: var(--surface); font-weight: 600; font-size: 14px; cursor: pointer; }
.switch input[type=checkbox] { -webkit-appearance: none; appearance: none; position: relative; width: 36px; height: 20px; margin: 0; border-radius: var(--radius-sm); background: var(--control); cursor: pointer; }
.switch input[type=checkbox]::after { content: ''; position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: var(--radius-xs); background: #fff; transition: left 0.15s; }
.switch input[type=checkbox]:checked { background: var(--accent); }
.switch input[type=checkbox]:checked::after { left: 19px; }
.inline-form { display: inline-flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0; }
.icon-action { width: 40px; height: 40px; min-height: 0; padding: 0; background: transparent; color: var(--text); }
.icon-action:hover { background: var(--raised); }
.icon-action.on { color: var(--accent); }
.row-date { width: 92px; flex: none; color: var(--text-2); font-size: 13px; }
.row-length { color: var(--text-2); font-size: 13px; white-space: nowrap; }
.row-status { font-size: 13px; color: var(--text-3); }
.row-status.new { color: var(--accent); font-weight: 700; }
.row-status.playing { color: var(--accent); font-weight: 700; }
.row-notes { flex-basis: 100%; margin: 0; padding-left: 108px; }
.row-notes summary { font-size: 13px; }
.row.with-thumb .row-notes { padding-left: 172px; }
.pager { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.row-notes p { max-width: 62ch; margin: 8px 0 0; color: #d6d8dd; white-space: pre-line; }
.tick-menu summary { width: 40px; min-height: 40px; background: transparent; color: var(--text-2); }
.tick-menu-list { left: auto; right: 0; }

/* Full player page. */
.listen { display: flex; flex-wrap: wrap; gap: 48px; align-items: flex-start; }
/* An audiobook's page (items/page.tsx): info, the player and chapters on one page. */
.book-page { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 380px); gap: 32px; align-items: start; }
.book-main { min-width: 0; display: flex; flex-direction: column; gap: 24px; }
.book-main .hero { margin-bottom: 0; }
.book-player { display: flex; justify-content: center; padding: 20px 24px; border-radius: 16px; background: var(--surface); }
.book-player .np { max-width: none; }
.book-chapters { min-width: 0; }
.book-chapters h2 { margin-top: 0; }
@media (max-width: 1000px) {
  .book-page { grid-template-columns: minmax(0, 1fr); }
  .book-player { padding: 16px; }
}
.now-playing { flex: 1 1 420px; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 22px; padding: 12px 0; text-align: center; }
.now-playing > .cover { width: 300px; max-width: 100%; box-shadow: 0 24px 48px rgba(0, 0, 0, 0.45); }
.now-playing h1 { margin: 0; font-size: 30px; }
.now-playing p { margin: 0; }
.np { width: 100%; max-width: 560px; display: flex; flex-direction: column; align-items: center; gap: 14px; }
.np-chapter { font-size: 14px; }
.np-seek { position: relative; width: 100%; height: 18px; display: flex; align-items: center; }
.np-seek input[type=range] { position: relative; width: 100%; height: 18px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
.np-seek input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--accent) var(--done), transparent var(--done)); }
.np-seek input[type=range]::-moz-range-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--accent) var(--done), transparent var(--done)); }
.np-seek input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: -5px; border-radius: var(--radius-xs); background: #fff; border: 0; }
.np-seek input[type=range]::-moz-range-thumb { width: 16px; height: 16px; border-radius: var(--radius-xs); background: #fff; border: 0; }
.np-seek::before { content: ''; position: absolute; left: 0; right: 0; height: 6px; border-radius: 3px; background: var(--control); }
.np-mark { position: absolute; top: 3px; width: 3px; height: 12px; margin-left: -1px; border-radius: 1px; background: var(--text-3); pointer-events: none; }
.np-times { width: 100%; display: flex; justify-content: space-between; margin-top: -6px; color: var(--text-2); font-size: 13px; font-variant-numeric: tabular-nums; }
.np-controls { display: flex; gap: 14px; align-items: center; justify-content: center; }
.np-play { width: 76px; height: 76px; padding: 0; }
.np-skip { width: 56px; height: 56px; padding: 0; background: var(--raised); font-size: 15px; font-weight: 800; }
.np-chapter-button { width: 48px; height: 48px; padding: 0; background: transparent; }
.np-options { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.np-option { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 4px 0 12px; border-radius: var(--radius); background: var(--surface); color: var(--text-2); font-size: 14px; font-weight: 600; }
.np-option select { min-height: 36px; padding: 0 8px; background: transparent; font-weight: 700; font-size: 14px; }
.chapters-side { flex: 1 1 320px; min-width: 0; }
.chapters-side h2 { margin-top: 0; font-size: 20px; }
.chapter-list .row { padding: 0; min-height: 0; }
.chapter-button { width: 100%; min-height: 48px; justify-content: space-between; gap: 12px; padding: 10px 14px; background: transparent; text-align: left; font-weight: 600; }
.chapter-button:hover { background: var(--raised); }
.chapter-button .row-main strong { font-weight: 600; }
.chapter-list .row.current strong { font-weight: 800; }

/* The video player (app/actions/watch/public/player.tsx): full screen, controls over the picture. */
body.bare { min-height: 100vh; overflow: hidden; background: #000; }
.video-player { position: fixed; inset: 0; z-index: 50; overflow: hidden; background: #000; color: #fff; user-select: none; -webkit-user-select: none; }
/* On the TMS box the video plays in its native player, on top; this shows behind it and while it starts. */
.pl-native { display: flex; align-items: center; justify-content: center; background: #16171a; }
.pl-native-card { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; max-width: 720px; padding: 32px; }
.pl-native-card strong { font-size: 28px; }
.video-player video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; }
.video-player video::cue { font-size: 1.15em; background: rgba(0, 0, 0, 0.6); }
.pl-surface { position: absolute; inset: 0; }
/* The phone app's picture-in-picture window: only the picture (and its subtitles) */
.pl-pip > :not(video) { display: none !important; }
.pl-idle { cursor: none; }
.pl-top, .pl-middle, .pl-bottom { position: absolute; left: 0; right: 0; transition: opacity 0.35s; pointer-events: none; }
.pl-top button, .pl-middle button, .pl-bottom button, .pl-seek { pointer-events: auto; }
.pl-idle .pl-top, .pl-idle .pl-middle, .pl-idle .pl-bottom { opacity: 0; }
.pl-idle .pl-top *, .pl-idle .pl-middle *, .pl-idle .pl-bottom * { pointer-events: none; }
.pl-top { top: 0; display: flex; align-items: flex-start; gap: 16px; padding: 24px 32px 64px; background: linear-gradient(rgba(0, 0, 0, 0.75), transparent); }
.pl-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding-top: 4px; }
.pl-context { color: rgba(255, 255, 255, 0.7); font-size: 15px; font-weight: 600; }
.pl-name { font-size: 22px; font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
.pl-note { color: var(--error); font-size: 14px; font-weight: 600; }
.pl-middle { top: 50%; display: flex; justify-content: center; align-items: center; gap: 56px; transform: translateY(-50%); }
.pl-bottom { bottom: 0; padding: 72px 32px 24px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.8)); }
.pl-button { display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 48px; min-height: 0; padding: 0; border: 0; border-radius: 50%; background: transparent; color: #fff; cursor: pointer; }
.pl-button:hover { background: rgba(255, 255, 255, 0.12); }
.pl-button:focus-visible, .pl-seek:focus-visible, .pl-chip:focus-visible, .pl-menu button:focus-visible, .pl-next button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.pl-glyph { width: 28px; height: 28px; }
.pl-big { width: 72px; height: 72px; }
.pl-big .pl-glyph { width: 40px; height: 40px; }
.pl-play { width: 96px; height: 96px; background: rgba(255, 255, 255, 0.14); }
.pl-play .pl-glyph { width: 52px; height: 52px; }
.pl-timeline { display: flex; align-items: center; gap: 16px; }
.pl-time { min-width: 64px; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.pl-time:last-child { text-align: right; }
.pl-seek { position: relative; flex: 1 1 auto; height: 28px; cursor: pointer; touch-action: none; border-radius: 4px; }
.pl-seek::before, .pl-seek-buffered, .pl-seek-done { content: ''; position: absolute; left: 0; top: 50%; height: 5px; margin-top: -2.5px; border-radius: 3px; }
.pl-seek::before { right: 0; background: rgba(255, 255, 255, 0.25); }
.pl-seek-buffered { background: rgba(255, 255, 255, 0.4); }
.pl-seek-done { background: var(--accent); }
.pl-seek-knob { position: absolute; top: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; background: var(--accent); transition: transform 0.15s; }
.pl-seek:hover .pl-seek-knob, .pl-seek:focus-visible .pl-seek-knob { transform: scale(1.3); }
.pl-buttons { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.pl-gap { flex: 1 1 auto; }
.pl-volume .volume-slider { width: 110px; }
.pl-resumed { display: flex; align-items: center; gap: 12px; margin: 0 0 12px; font-size: 15px; font-weight: 600; color: rgba(255, 255, 255, 0.85); }
.pl-chip { min-height: 0; padding: 6px 12px; border: 0; border-radius: 999px; background: rgba(255, 255, 255, 0.16); color: #fff; font: inherit; font-size: 14px; cursor: pointer; }
.pl-spinner { position: absolute; top: 50%; left: 50%; width: 56px; height: 56px; margin: -28px 0 0 -28px; border: 4px solid rgba(255, 255, 255, 0.25); border-top-color: #fff; border-radius: 50%; animation: pl-spin 0.9s linear infinite; pointer-events: none; }
.pl-shown .pl-spinner { opacity: 0; }
@keyframes pl-spin { to { transform: rotate(360deg); } }
.pl-live-note { position: absolute; top: calc(50% + 44px); left: 50%; max-width: min(80%, 460px); margin: 0; padding: 10px 14px; transform: translateX(-50%); border-radius: var(--radius); background: rgba(0, 0, 0, 0.7); color: #fff; font-size: 14px; font-weight: 600; text-align: center; pointer-events: none; }
.pl-menu:has(.pl-menu-note) { flex-wrap: wrap; }
.pl-menu-note { flex-basis: 100%; margin: 0 0 4px; color: var(--text-2); font-size: 13px; max-width: 52ch; }
.pl-error { position: absolute; top: 50%; left: 50%; max-width: 80%; margin: 0; padding: 16px 20px; transform: translate(-50%, -50%); border-radius: var(--radius); background: rgba(0, 0, 0, 0.8); color: var(--error); font-weight: 600; text-align: center; }
.pl-menu { position: absolute; right: 32px; bottom: 120px; display: flex; gap: 32px; max-height: calc(100% - 200px); padding: 20px 24px; overflow: auto; border-radius: var(--radius); background: rgba(22, 23, 26, 0.95); }
.pl-menu-column { display: flex; flex-direction: column; gap: 2px; min-width: 160px; }
.pl-menu h2 { margin: 0 0 8px; font-size: 18px; }
.pl-menu button { display: block; width: 100%; min-height: 0; padding: 8px 12px 8px 32px; border: 0; border-radius: var(--radius-sm); background: transparent; color: rgba(255, 255, 255, 0.75); font: inherit; font-size: 15px; font-weight: 600; text-align: left; cursor: pointer; position: relative; }
.pl-menu button:hover { background: rgba(255, 255, 255, 0.08); }
.pl-menu button[aria-checked="true"] { color: #fff; }
.pl-menu button[aria-checked="true"]::before { content: '✓'; position: absolute; left: 10px; }
.pl-next { position: absolute; right: 32px; bottom: 150px; display: flex; flex-direction: column; gap: 6px; max-width: 380px; padding: 18px 20px; border-radius: var(--radius); background: rgba(22, 23, 26, 0.95); }
.pl-next-label { color: rgba(255, 255, 255, 0.7); font-size: 14px; font-weight: 600; }
.pl-next-title { font-size: 18px; }
.pl-next-buttons { display: flex; gap: 8px; margin-top: 8px; }
.pl-menu-open .pl-next { display: none; }
@media (max-width: 700px) {
  .pl-top { padding: 12px 12px 48px; }
  .pl-name { font-size: 17px; }
  .pl-middle { gap: 28px; }
  .pl-big { width: 56px; height: 56px; }
  .pl-play { width: 76px; height: 76px; }
  .pl-bottom { padding: 48px 12px 12px; }
  .pl-time { min-width: 0; font-size: 13px; }
  .pl-timeline { gap: 10px; }
  .pl-menu, .pl-next { right: 12px; left: 12px; bottom: 96px; }
}

/* The bell and its panel. */
.bell { position: relative; margin: 0 0 0 auto; }
.bell summary { list-style: none; position: relative; }
.bell summary svg { flex: none; width: 20px; height: 20px; }
.bell summary::-webkit-details-marker { display: none; }
.bell[open] summary { background: var(--text); color: var(--bg); }
.bell-dot { position: absolute; top: 8px; right: 9px; width: 9px; height: 9px; border-radius: 999px; background: var(--accent); box-shadow: 0 0 0 2px var(--surface); }
.bell-panel { position: absolute; z-index: 20; right: 0; top: calc(100% + 10px); width: 420px; max-width: calc(100vw - 32px); max-height: min(75vh, 640px); overflow-y: auto; padding: 14px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 20px 48px rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; gap: 8px; }
.bell-panel .eyebrow { padding: 4px 4px 0; }
.bell-panel p { margin: 0; padding: 4px; }
.link-button { min-height: 32px; padding: 0 4px; background: transparent; color: var(--text-2); font-weight: 600; }
.link-button:hover { background: transparent; color: var(--text); }
.notice-row { display: grid; grid-template-columns: 8px minmax(0, 1fr); gap: 10px; align-items: start; padding: 10px; border-radius: var(--radius-sm); }
.notice-row.unread { background: var(--control); }
.notice-dot { width: 8px; height: 8px; margin-top: 6px; border-radius: 999px; }
.notice-row.unread .notice-dot { background: var(--accent); }
.notice-text { display: flex; flex-direction: column; gap: 6px; font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; }
.notice-row:not(.unread) .notice-text > span:first-child { color: #d6d8dd; }
.notice-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 12px; }
.notice-action { min-height: 32px; padding: 0 10px; background: var(--text); color: var(--bg); font-size: 13px; }
.notice-action:hover { background: #fff; }

/* Player bar, fixed at the bottom. */
.player { position: fixed; z-index: 10; left: var(--sidebar-width); right: 0; bottom: 0; background: var(--surface); box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.35); }
/* Another device listened on, so the position moved (player-ui.tsx, CatchUpNote): above the bar, and on the play page. */
.catch-up { display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: var(--raised); border-radius: var(--radius); font-size: 14px; }
.player .catch-up { position: absolute; right: 16px; bottom: calc(100% + 8px); max-width: min(480px, calc(100% - 32px)); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); }
.np .catch-up { margin: 0 0 12px; }
/* Playing on another device (now-playing.ts): a line under the title, and Play here instead of Play. */
.elsewhere { display: block; color: var(--text-2); font-size: 12px; font-weight: 700; }
.elsewhere.live { color: #7fd1a8; }
.elsewhere.live::before { content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 999px; background: currentColor; vertical-align: 1px; }
.playing-elsewhere { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 12px 16px; border-radius: var(--radius); background: var(--surface); font-size: 14px; }
.playing-elsewhere .elsewhere { font-size: 14px; }
.playing-elsewhere > span:nth-child(2) { color: var(--text-2); flex: 1; }
/* Volume (player-ui.tsx, VolumeControl; also the video player's). */
.volume { display: inline-flex; align-items: center; gap: 6px; }
.volume-button { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--text); cursor: pointer; }
.volume-button:hover { background: var(--raised); }
.volume-slider { width: 90px; height: 18px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
.volume-slider::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--text) var(--level), var(--control) var(--level)); }
.volume-slider::-moz-range-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--text) var(--level), var(--control) var(--level)); }
.volume-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -4px; border-radius: 999px; background: #fff; border: 0; }
.volume-slider::-moz-range-thumb { width: 12px; height: 12px; border-radius: 999px; background: #fff; border: 0; }
.np-volume { display: flex; justify-content: center; margin: 4px 0 8px; }
.np-volume .volume-slider { width: 160px; }
@media (max-width: 700px) { .player .volume { display: none; } }
/* Watched without playing (show-pages/page.tsx): an outlined tick, filled once watched. */
.watched-toggle { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border-radius: 999px; border: 1.5px solid var(--control); background: transparent; color: var(--text-3); cursor: pointer; }
.watched-toggle:hover { border-color: var(--text-2); color: var(--text-2); }
.watched-toggle.on { border-color: #7fd1a8; background: rgba(127, 209, 168, 0.16); color: #7fd1a8; }
.play-here { display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 16px; border-radius: 999px; border: 0; background: var(--text); color: var(--bg); font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; white-space: nowrap; }
.catch-up > div { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.catch-up span { color: var(--text-2); }
.catch-up button { flex: none; }
.player-line { height: 3px; background: var(--control); }
.player-line span { display: block; height: 3px; background: var(--accent); }
.player-main { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; padding: 12px 40px; }
.player-cover img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
.player-cover {
  width: 48px; height: 48px; flex: none; border-radius: var(--radius-sm); display: flex; align-items: center; justify-content: center;
  font-weight: 800; font-size: 20px; color: #fff; text-decoration: none;
}
.player-text { flex: 1 1 200px; min-width: 0; display: flex; flex-direction: column; }
.player-text a { font-weight: 700; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.player-text span { color: var(--text-2); font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.player-controls { display: flex; gap: 8px; align-items: center; }
.player-controls .skip { width: 44px; height: 44px; padding: 0; background: transparent; font-size: 13px; }
.player-controls .skip:hover { background: var(--raised); }
.player-controls .play { width: 52px; height: 52px; padding: 0; }
.player-controls .speed { min-height: 36px; padding: 0 12px; font-size: 13px; }
.player-controls .close { width: 36px; height: 36px; min-height: 0; padding: 0; background: transparent; color: var(--text-2); }
.player-controls .close:hover { color: var(--text); background: var(--raised); }

.player-controls .queue-button { min-height: 36px; padding: 0 12px; font-size: 13px; }
.player-controls .queue-button.open { background: var(--text); color: var(--bg); }
.queue-panel { position: absolute; right: 40px; bottom: calc(100% + 12px); width: 400px; max-width: calc(100% - 32px); max-height: min(70vh, 560px); overflow-y: auto; padding: 16px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 20px 48px rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; gap: 10px; }
.queue-panel-head { display: flex; justify-content: space-between; align-items: baseline; }
.queue-panel-head h2 { margin: 0; font-size: 17px; }
.bell-actions { display: flex; gap: 14px; }
.queue-panel-links { display: flex; gap: 16px; }
.queue-panel-head a { color: var(--text-2); font-size: 14px; font-weight: 600; text-decoration: none; }
.queue-panel p { margin: 0; }
.queue-now-playing { display: flex; gap: 12px; align-items: center; padding: 8px; border-radius: var(--radius-sm); background: var(--control); }
.queue-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.queue-list li { display: flex; gap: 10px; align-items: center; margin: 0; padding: 4px; border-radius: var(--radius-sm); }
.queue-list li:hover { background: var(--control); }
.queue-list .row-num { width: 16px; }
.queue-cover { width: 40px; height: 40px; font-size: 16px; }
.queue-play { flex: 1 1 auto; min-width: 0; min-height: 0; padding: 4px 0; display: flex; flex-direction: column; align-items: flex-start; gap: 0; background: transparent; text-align: left; font-weight: 400; }
.queue-play:hover { background: transparent; }
.queue-play strong { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.queue-play .muted { font-size: 13px; }

/* Phone: tab bar at the bottom instead of the sidebar; the player becomes a card above it. */
/* Downloads to this device (app only, see app/ui/public/downloads.tsx). */
.download-state { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.download-progress { display: flex; flex-direction: column; gap: 6px; min-width: 160px; flex: 1 1 160px; }
.phone-games { margin-top: 28px; }
.phone-games h2 { margin: 0 0 4px; }
.on-device { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; }
.cover-phone { position: absolute; top: 10px; right: 10px; display: flex; align-items: center; justify-content: center; gap: 4px; min-width: 26px; height: 26px; padding: 0 6px; border-radius: var(--radius-sm); background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 12px; font-weight: 700; }
/* Next to the watched tick. */
.cover-tick ~ .cover-phone { right: 42px; }
.phone-badge { display: inline-flex; align-items: center; gap: 4px; vertical-align: -2px; color: var(--text); font-weight: 600; }
.segmented button { height: 38px; min-height: 0; padding: 0 16px; border-radius: var(--radius-sm); background: transparent; color: var(--text-2); font-weight: 600; font-size: 14px; }
.segmented button:hover { color: var(--text); }
.segmented button[aria-current] { background: var(--control); color: var(--text); font-weight: 700; }
.sheet-backdrop { position: fixed; z-index: 30; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0, 0, 0, 0.6); }
.sheet { width: 100%; max-width: 460px; display: flex; flex-direction: column; gap: 10px; padding: 20px; border-radius: var(--radius); background: var(--raised); }
.sheet h2 { margin: 0 0 4px; }
.sheet .setting-row { flex: none; }
.sheet p { margin: 0; }
.sheet-buttons { display: flex; justify-content: flex-end; gap: 10px; margin-top: 8px; }
.choice { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 64px; padding: 12px 16px; border-radius: var(--radius); background: var(--surface); color: var(--text); text-align: left; font: inherit; }
button.choice:hover { background: var(--control); }
.choice > span { flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; }
.choice .muted { font-size: 14px; }
.storage { display: flex; flex-direction: column; gap: 8px; margin: 0 0 24px; }
.storage .progress-bar, .storage .progress-bar span { height: 8px; border-radius: 4px; }
.download-group { display: flex; flex-direction: column; gap: 2px; }
.download-group .row { flex-wrap: nowrap; }
.download-thumb img, .download-thumb-blank { display: flex; align-items: center; justify-content: center; width: 48px; height: 48px; object-fit: cover; border-radius: var(--radius-sm); background: var(--control); font-weight: 800; }
.download-items { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
.download-items li { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 4px 16px 4px 80px; border-radius: var(--radius); background: var(--surface); }
.download-items a { flex: 1 1 auto; min-width: 0; font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
.download-items .muted { font-size: 13px; white-space: nowrap; }

@media (max-width: 760px) {
  .sidebar { display: none; }
  .content { padding: 12px 16px 170px; }
  .topbar { margin-bottom: 20px; }
  .topbar .logo { display: flex; margin-right: auto; }
  .topbar .search { display: none; }
  .search-link { display: inline-flex; margin-left: auto; }
  .search-link + .bell { margin-left: 0; }
  .search-hits .row { gap: 12px; }
  .search-hits .row-thumb.cover-wide { width: 72px; }
  .search-page { display: flex; }
  .bell { position: static; }
  .bell-panel { position: fixed; left: 8px; right: 8px; top: 64px; width: auto; max-width: none; }
  h1 { font-size: 28px; }
  .grid { grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 20px 12px; }
  .hero { gap: 20px; }
  .hero > .cover, .hero > .cover-square { width: 160px; }
  .hero-wide > .cover { width: 100%; }
  .person-tile { width: 110px; height: 110px; font-size: 44px; }
  .channel-avatar.big { width: 120px; height: 120px; font-size: 40px; }
  .link-rows { grid-template-columns: minmax(0, 1fr); }
  .link-remove { padding-top: 0; }
  .hero-text { flex-basis: 100%; padding-top: 0; }
  .hero-text h1 { font-size: 30px; }
  .row { padding: 10px 12px; }
  .listen { gap: 28px; }
  .row-date { width: auto; flex-basis: 100%; }
  .row-notes, .row.with-thumb .row-notes { padding-left: 0; }
  body { --player-space: 66px; }
  .sticky-bar { padding: 8px; }
  .sticky-bar > .muted { display: none; }
  body:has(.player) { --player-space: 130px; }
  .scan-cell { align-items: flex-start; text-align: left; max-width: none; }
  .now-playing > .cover { width: 240px; }
  .np-controls { gap: 8px; }
  .more-menu[open] { flex-basis: 100%; }
  .more-menu-list { position: static; margin-top: 6px; }
  table { display: block; overflow-x: auto; }
  .tabbar {
    position: fixed; z-index: 11; left: 0; right: 0; bottom: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
    padding: 6px 4px calc(8px + env(safe-area-inset-bottom)); background: var(--sidebar);
  }
  .tab {
    display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 0;
    color: var(--text-2); font-size: 11px; font-weight: 600; text-decoration: none;
  }
  .tab[aria-current] { color: var(--text); font-weight: 700; }
  .player { left: 8px; right: 8px; bottom: calc(66px + env(safe-area-inset-bottom)); border-radius: var(--radius); background: var(--raised); overflow: hidden; display: flex; flex-direction: column-reverse; }
  .player-line { height: 2px; }
  .player-line span { height: 2px; }
  .player-main { flex-wrap: nowrap; gap: 12px; padding: 8px; }
  .player-cover img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
.player-cover { width: 40px; height: 40px; font-size: 16px; }
  .player-text span { font-size: 12px; }
  .player-controls .skip, .player-controls .speed { display: none; }
  .player { overflow: visible; }
  .queue-panel { position: fixed; left: 8px; right: 8px; bottom: calc(136px + env(safe-area-inset-bottom)); width: auto; max-width: none; }
  .player-controls .play { width: 44px; height: 44px; }
  .sheet-backdrop { align-items: flex-end; padding: 0; }
  .sheet { max-width: none; padding: 20px 16px calc(20px + env(safe-area-inset-bottom)); border-radius: 16px 16px 0 0; }
  .download-items li { padding-left: 16px; }
}

/* The sidebar's TV view switch: a button that looks like the links around it. */
.side-button { width: 100%; min-height: 0; justify-content: flex-start; border: 0; background: none; text-align: left; cursor: pointer; font-family: inherit; padding: 10px 12px; color: var(--text-2); font-weight: 600; font-size: 15px; }
.side-button:hover { color: var(--text); background: var(--surface); }

/* The offer to switch to the TV view, after using the arrow keys on a computer. */
.tv-offer { position: fixed; z-index: 40; left: calc(var(--sidebar-width) + 24px); bottom: 24px; max-width: min(520px, calc(100vw - var(--sidebar-width) - 48px)); display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5); }
.tv-offer-buttons { display: flex; gap: 8px; }

/* The TV view: the same pages, drawn bigger (--tv-zoom, set in tv-boot.ts), with a
   clear mark on what's selected. Heights tied to the screen are divided by the zoom. */
html[data-tv] body { zoom: var(--tv-zoom, 1.5); }
html[data-tv] .app { min-height: calc(100vh / var(--tv-zoom, 1.5)); }
html[data-tv] .sidebar { height: calc(100vh / var(--tv-zoom, 1.5)); }
html[data-tv] .tv-offer { display: none; }
html[data-tv] :focus { outline: 3px solid var(--text); outline-offset: 3px; }
/* Moving with the arrow keys or a controller outside the TV view (tv.tsx): a clear outline. */
html[data-keynav] :focus { outline: 3px solid var(--text); outline-offset: 3px; }
html[data-tv] .card:focus { outline: none; }
html[data-tv] .card:focus .cover { outline: 4px solid var(--text); outline-offset: 3px; }
html[data-tv] .card:focus .card-title { text-decoration: underline; text-underline-offset: 4px; }
html[data-tv] .side-link:focus { outline-offset: -3px; background: var(--raised); color: var(--text); }
/* The on-screen keyboard (tv-keyboard.ts), along the bottom; the results show above it. */
.tv-keyboard { position: fixed; z-index: 40; left: var(--sidebar-width); right: 0; bottom: 0; display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 18px 24px 22px; background: var(--sidebar); border-top: 1px solid var(--control); box-shadow: 0 -12px 32px rgba(0, 0, 0, 0.45); }
.tv-keyboard-text { width: min(100%, calc(10 * 52px + 9 * 6px)); box-sizing: border-box; padding: 8px 14px; border-radius: var(--radius); background: var(--surface); font-size: 22px; font-weight: 700; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.tv-keyboard-text::after { content: ''; display: inline-block; width: 2px; height: 1.1em; margin-left: 2px; vertical-align: -0.15em; background: var(--accent); }
.tv-keyboard-text.empty { color: var(--text-3); font-weight: 400; }
.tv-keyboard-text.empty::after { display: none; }
.tv-keyboard-keys { display: grid; grid-template-columns: repeat(10, 52px); gap: 6px; }
.tv-key { height: 44px; padding: 0; border: 0; border-radius: var(--radius-sm); background: var(--control); color: var(--text); font: inherit; font-size: 18px; font-weight: 600; text-transform: uppercase; cursor: pointer; }
.tv-key[data-key=Space], .tv-key[data-key=Delete], .tv-key[data-key=Clear], .tv-key[data-key=Search] { font-size: 15px; text-transform: none; }
.tv-key[data-key=Search] { background: var(--accent); }
.tv-keyboard-guide { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 22px; color: var(--text-2); font-size: 14px; }
.tv-keyboard-guide span { display: inline-flex; align-items: center; gap: 7px; }
.tv-keyboard-guide kbd { min-width: 26px; padding: 3px 8px; border-radius: 999px; background: var(--control); color: var(--text); font: inherit; font-size: 13px; font-weight: 700; text-align: center; }
html[data-tv] .tv-key:focus { outline: 3px solid var(--text); outline-offset: 2px; background: var(--text); color: var(--bg); }

/* Find online (TMDB) */
.online-result .cover { width: 64px; flex: none; }
.online-change { flex-wrap: nowrap; align-items: flex-start; cursor: pointer; }
.online-change > .row-main { flex: 1 1 0; }
.online-change > input[type=checkbox] { margin-top: 3px; }
.online-change > .cover-wide { width: 128px; flex: none; }
.online-change.muted { cursor: default; }
.online-overview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.online-new { color: var(--text); overflow-wrap: anywhere; }
.online-pictures { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 6px; }
.online-pictures > span { display: flex; flex-direction: column; gap: 4px; font-size: 14px; }
.online-pictures .cover-poster { width: 120px; }
.online-pictures .cover-wide { width: 240px; max-width: 100%; }
.online-hint { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 13px; }
.online-hint img { flex: none; border-radius: 4px; object-fit: cover; }
.online-hint img.poster { width: 28px; height: 42px; }
.online-hint img.wide { width: 56px; height: 32px; }
.online-options { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; margin: 0 0 20px; }
.online-options p, .online-options form { margin: 0; }
.online-dialog { width: min(640px, calc(100vw - 32px)); max-width: none; max-height: none; padding: 0; border: 0; background: transparent; color: var(--text); overflow: visible; }
.online-dialog::backdrop { background: rgba(0, 0, 0, 0.6); }
.online-sheet { max-width: none; max-height: min(88vh, 820px); overflow-y: auto; gap: 14px; }
.online-file { overflow-wrap: anywhere; font-size: 13px; }
.online-kind { margin: 0; align-self: flex-start; }
.online-search { display: flex; flex-wrap: wrap; gap: 10px; }
.online-sheet .online-search input:not([type=checkbox]) { flex: 1 1 220px; width: auto; min-width: 0; }
.online-sheet .online-search input[inputmode=numeric] { flex: 0 0 90px; width: 90px; }
.online-results { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.online-results li { display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: var(--radius); background: var(--surface); }
.online-results img, .online-no-poster { flex: none; width: 46px; height: 69px; border-radius: 4px; object-fit: cover; background: var(--control); }
.online-result-text { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 14px; }
.online-result-text .online-overview { -webkit-line-clamp: 2; }
/* Genres, people and film series on movie and show pages */
.extras { display: flex; flex-direction: column; gap: 8px; margin: 0 0 12px; }
.extras p { margin: 0; }
.genre-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.genre-chips a { display: inline-flex; align-items: center; min-height: 30px; padding: 0 12px; border-radius: 999px; background: var(--raised); color: var(--text-2); font-size: 13px; font-weight: 600; text-decoration: none; }
.genre-chips a:hover { color: var(--text); background: var(--control); }
.cast { margin: 0 0 32px; }
.cast-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.cast-list li { display: flex; flex-direction: column; padding: 10px 12px; border-radius: var(--radius); background: var(--surface); font-size: 14px; }
.cast-list .muted { font-size: 13px; }
.genre-filter { display: inline-flex; align-items: center; gap: 8px; }
.library-delete { margin: 6px 0; font-size: 14px; }
.console-folders { display: grid; gap: 6px; margin: 10px 0; }
.console-folders label { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.console-folder-name { min-width: 120px; font-weight: 600; overflow-wrap: anywhere; }
.genre-picks { display: flex; flex-wrap: wrap; gap: 8px; }
.genre-picks label { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 12px; border-radius: 999px; background: var(--control); font-size: 14px; font-weight: 600; cursor: pointer; }
.genre-picks label:has(input:checked) { background: var(--text); color: var(--bg); }

/* New files: the show picker and New show */
.shows-going { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; margin: 0 0 8px; border-radius: var(--radius); background: var(--raised); }
.fill-strip-rest { display: contents; }
.fill-strip-rest > label { display: inline-flex; align-items: center; gap: 6px; color: var(--text-2); }
.show-picker { display: flex; flex-direction: column; gap: 6px; min-width: 240px; }
.show-picker.compact { min-width: 260px; }
.show-picker-button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 40px; padding: 4px 10px; border-radius: var(--radius-sm); background: var(--control); color: var(--text); font-weight: 600; text-align: left; justify-content: flex-start; }
.show-picker-button > svg { flex: none; margin-left: auto; color: var(--text-2); }
.show-picker-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.show-picker-cover { flex: none; width: 20px; height: 30px; border-radius: 3px; object-fit: cover; background: var(--surface); }
.show-picker-panel { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5); }
.show-picker-panel .show-picker-search { width: 100%; box-sizing: border-box; }
.show-picker-list { display: flex; flex-direction: column; max-height: 320px; overflow-y: auto; }
.show-picker-heading { padding: 6px 8px 2px; color: var(--text-3); font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.show-picker-option { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 4px 8px; border-radius: var(--radius-sm); background: transparent; color: var(--text); font-weight: 600; text-align: left; justify-content: flex-start; }
.show-picker-option:hover, .show-picker-option[aria-selected=true] { background: var(--control); }
.show-picker-note { padding: 6px 8px; color: var(--text-3); font-size: 13px; }
.show-picker-new { min-height: 40px; margin-top: 4px; padding: 4px 8px; border-top: 1px solid var(--control); border-radius: 0; background: transparent; color: var(--accent); font-weight: 700; text-align: left; justify-content: flex-start; }
.show-picker-hint { color: var(--text-2); font-size: 13px; }
.show-picker-hint .link-button { min-height: 0; padding: 0; color: var(--text); text-decoration: underline; }
.new-show-name { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
.new-show-name .field { flex: 1 1 240px; margin: 0; }
.new-show-name .segmented { margin: 0; }
.new-show-choice { display: flex; gap: 12px; align-items: flex-start; padding: 12px; border-radius: var(--radius); background: var(--surface); cursor: pointer; }
.new-show-choice > span { display: flex; flex-direction: column; gap: 2px; }
.new-show-choice .muted { font-size: 13px; }
.new-show-search { display: flex; flex-direction: column; gap: 8px; padding-left: 30px; }
.new-show-result { display: flex; align-items: center; gap: 12px; width: 100%; cursor: pointer; }
/* The boxes open from a table row: keep the table's input sizes out of them. */
.online-dialog input[type=radio], .review-table td .online-dialog input[type=radio] { flex: none; width: 18px; min-width: 0; height: 18px; margin: 2px 0 0; }
.online-dialog .online-search input:not([type=radio]), .review-table td .online-dialog .online-search input:not([type=radio]) { flex: 1 1 220px; width: auto; min-width: 0; }
.online-results li.picked { outline: 2px solid var(--accent); }
.online-sheet-buttons { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; margin-top: 4px; }
@media (max-width: 760px) {
  .online-dialog { width: 100vw; margin: auto 0 0; }
  .online-sheet { max-height: 88vh; padding: 20px 16px calc(20px + env(safe-area-inset-bottom)); border-radius: 16px 16px 0 0; }
}
@media (max-width: 760px) { .online-change { gap: 8px 12px; padding: 10px 12px; } .online-change > .cover-wide { width: 88px; } .online-pictures .cover-poster { width: 96px; } .online-pictures .cover-wide { width: 160px; } }

/* Music */
.music-bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; margin: 0 0 20px; }
.music-bar .segmented { margin: 0; }
.continue-card { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: center; padding: 14px 16px; margin: 0 0 28px; border-radius: var(--radius); background: var(--surface); }
.continue-card .row-thumb { width: 64px; flex: none; }
.continue-card .row-main { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.section-head { display: flex; flex-wrap: wrap; gap: 12px; align-items: baseline; justify-content: space-between; }
.section-head h2 { margin-bottom: 12px; }
/* Song rows on a phone: one line (the length goes; on playlists the cover takes the number's place). */
@media (max-width: 600px) {
  .song-row { flex-wrap: nowrap; gap: 10px; padding: 8px 10px; }
  .song-row .row-main { flex: 1 1 0; }
  .song-row .row-length { display: none; }
  .song-row .row-side { flex-wrap: nowrap; gap: 4px; }
  .song-row.num-and-cover .row-num { display: none; }
  .song-row .row-main > strong, .song-row .row-main > .muted { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
}
/* Podcast episodes: cover, then the episode, then its buttons; on a phone the buttons get a row. */
.episode-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px 20px; align-items: start; padding: 18px 20px; border-radius: 12px; }
.episode-row.with-thumb { grid-template-columns: 88px minmax(0, 1fr) auto; }
.episode-row.with-thumb .row-thumb { width: 88px; }
.episode-row.dim { opacity: 1; background: var(--bg); box-shadow: inset 0 0 0 1px var(--surface); }
.episode-row.dim .row-thumb, .episode-row.dim .episode-title { opacity: 0.6; }
.episode-main { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.episode-meta { color: var(--text-2); font-size: 13px; font-weight: 600; }
.episode-meta a { color: var(--text); text-decoration: underline; text-decoration-color: var(--text-3); }
.episode-title { font-size: 17px; font-weight: 800; line-height: 1.3; overflow-wrap: anywhere; }
.episode-chip { align-self: flex-start; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
.episode-chip.new { background: rgba(244, 62, 55, 0.16); color: #ff7a74; }
.episode-progress { display: flex; gap: 10px; align-items: center; color: var(--text-2); font-size: 13px; font-weight: 600; }
.episode-bar { width: 120px; height: 4px; border-radius: 2px; background: var(--control); overflow: hidden; }
.episode-bar span { display: block; height: 100%; background: var(--accent); }
.episode-listened { display: flex; flex-wrap: wrap; gap: 4px 6px; align-items: center; color: #7fd1a8; font-size: 13px; font-weight: 700; }
.episode-listened .inline-form { display: inline; }
.episode-listened .link-button { min-height: 0; padding: 0; color: var(--text); text-decoration: underline; font-size: 13px; }
.episode-notes { margin: 2px 0 0; max-width: 72ch; color: var(--text-2); font-size: 14px; line-height: 1.5; }
.episode-notes summary { list-style: none; cursor: pointer; }
.episode-notes summary::-webkit-details-marker { display: none; }
.episode-excerpt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-line; }
.episode-more { color: var(--text); font-weight: 600; }
.episode-notes[open] .episode-excerpt { display: none; }
.episode-notes[open] .episode-more::after { content: ' (less)'; color: var(--text-2); font-weight: 500; }
.episode-notes p { margin: 6px 0 0; white-space: pre-line; }
.episode-actions { display: flex; gap: 6px; align-items: center; }
.episode-actions .icon-action { width: 44px; height: 44px; background: var(--raised); }
.episode-actions .icon-action:hover { background: var(--control); }
.episode-actions .icon-action.listened.on { color: #7fd1a8; background: rgba(127, 209, 168, 0.16); }
.episode-play { min-width: 104px; justify-content: center; }
@media (max-width: 700px) {
  .episode-row, .episode-row.with-thumb { grid-template-columns: minmax(0, 1fr); padding: 14px; gap: 10px; }
  .episode-row.with-thumb { grid-template-columns: 56px minmax(0, 1fr); }
  .episode-row.with-thumb .row-thumb { width: 56px; }
  .episode-actions { grid-column: 1 / -1; }
  .episode-actions .episode-play { flex: 1 1 auto; }
  .episode-actions .icon-action { width: 48px; }
  .episode-title { font-size: 16px; }
}
/* Manage podcasts. */
.podcast-manage-row { gap: 12px 18px; }
.podcast-manage-row .row-thumb { width: 64px; }
.podcast-manage-row .row-main > a { font-weight: 800; font-size: 17px; }
.podcast-manage-row.dim { opacity: 1; background: var(--bg); box-shadow: inset 0 0 0 1px var(--surface); }
.podcast-manage-row.dim .row-thumb, .podcast-manage-row.dim .row-main > a { opacity: 0.6; }
.podcast-auto { color: #7fd1a8; font-size: 13px; font-weight: 700; }
.podcast-auto.paused { color: #c9a26a; }
.podcast-manage-actions { display: flex; gap: 8px; align-items: center; }
.podcast-manage-actions button { display: inline-flex; gap: 8px; align-items: center; }
@media (max-width: 700px) {
  .podcast-manage-row .row-thumb { width: 52px; }
  .podcast-manage-actions { flex-basis: 100%; }
  .podcast-manage-actions > * { flex: 1 1 0; justify-content: center; }
  .podcast-manage-actions .inline-form button { width: 100%; justify-content: center; }
}
.keep-switch { display: inline-flex; gap: 8px; align-items: center; font-weight: 600; }
.cast-line { margin: 0; }
.cast-line summary { list-style: none; cursor: pointer; }
.cast-line summary::-webkit-details-marker { display: none; }
.cast-more { color: var(--text); font-weight: 600; text-decoration: underline; text-decoration-color: var(--text-3); }
.cast-line[open] .cast-more { display: none; }
.cast-compact { margin: 8px 0 0; padding: 0; list-style: none; columns: 2 260px; column-gap: 24px; font-size: 14px; line-height: 1.7; max-width: 720px; }
.cast-compact li { break-inside: avoid; }
.format-choice { display: flex; flex-direction: column; gap: 8px; flex-basis: 100%; margin: 0; padding: 0; border: 0; }
.format-choice legend { padding: 0; margin-bottom: 4px; }
.format-choice label { display: flex; gap: 10px; align-items: baseline; }
.power-done { position: fixed; inset: 0; z-index: 900; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 32px; background: var(--bg); text-align: center; }
.power-done p { max-width: 46ch; color: var(--text-2); font-size: 18px; }
.song-row .more-menu summary { width: 40px; min-height: 40px; background: transparent; }
.row .more-menu-list { left: auto; right: 0; }
.player-controls .skip.on { color: var(--accent); }
.player-controls .skip:disabled { opacity: 0.4; }
.queues-button { position: relative; gap: 4px; margin-left: auto; }
.queues-button + .bell { margin-left: 0; }
.queues-count { padding: 1px 6px; border-radius: var(--radius-sm); background: var(--control); color: var(--text); font-size: 12px; font-weight: 700; }
.queues-panel { position: fixed; z-index: 20; right: 24px; top: 76px; width: 420px; max-width: calc(100vw - 32px); max-height: calc(100vh - 100px); overflow-y: auto; padding: 16px; border-radius: var(--radius); background: var(--raised); box-shadow: 0 20px 48px rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; gap: 10px; }
.queues-panel.above-player { max-height: calc(100vh - 190px); }
.queues-panel h3 { margin: 6px 0 0; font-size: 15px; }
.queues-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px; padding: 3px; border-radius: var(--radius); background: var(--surface); }
.queues-tabs button { min-height: 38px; background: transparent; color: var(--text-2); font-weight: 600; }
.queues-tabs button[aria-selected='true'] { background: var(--control); color: var(--text); font-weight: 700; }
.queue-list.then strong { font-weight: 600; color: var(--text-2); }
.queue-modes { display: flex; gap: 4px; }
@media (max-width: 760px) {
  .player-controls .skip.keep { display: flex; align-items: center; justify-content: center; }
  .queues-panel { left: 8px; right: 8px; top: auto; bottom: calc(66px + env(safe-area-inset-bottom)); width: auto; max-width: none; max-height: 75vh; }
  .queues-panel.above-player { bottom: calc(140px + env(safe-area-inset-bottom)); max-height: 65vh; }
}

/* Playlists */
.cover.mosaic { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); }
.cover.mosaic img { width: 100%; height: 100%; object-fit: cover; }
.new-playlist { display: flex; flex-direction: column; gap: 14px; max-width: 520px; padding: 12px 0; }
.new-playlist label { display: flex; flex-direction: column; gap: 6px; font-weight: 600; }
.new-playlist input[name='name'] { height: 44px; padding: 0 12px; border: 0; border-radius: var(--radius); background: var(--surface); color: var(--text); font: inherit; }
.new-playlist fieldset { margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; gap: 8px; }
.new-playlist legend { margin-bottom: 6px; color: var(--text-2); font-weight: 600; }
.new-playlist .choice { flex-direction: row; align-items: center; gap: 10px; font-weight: 500; }
.pick-list { display: flex; flex-direction: column; gap: 2px; max-width: 640px; margin: 0 0 20px; border-radius: var(--radius); overflow: hidden; }
.pick-playlist { margin: 0; }
.pick-playlist button { display: flex; gap: 14px; align-items: center; width: 100%; min-height: 64px; padding: 8px 12px; border-radius: 0; background: var(--surface); color: var(--text); text-align: left; justify-content: flex-start; }
.pick-playlist button:hover { background: var(--raised); }
.pick-cover { width: 48px; flex: none; }
.pick-playlist .row-main { display: flex; flex-direction: column; gap: 2px; }
.player-controls .add-to-playlist { display: inline-flex; align-items: center; justify-content: center; }

/* Editing music */
.edit-layout { display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-start; }
.edit-form { flex: 1 1 420px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.edit-lookup { flex: 1 1 380px; min-width: 0; display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: var(--radius); background: var(--surface); }
.edit-lookup h2 { margin: 0; font-size: 18px; }
.edit-lookup .inline-form input { height: 40px; padding: 0 10px; border: 0; border-radius: var(--radius-sm); background: var(--raised); color: var(--text); font: inherit; min-width: 0; flex: 1 1 140px; }
.edit-head { display: flex; gap: 16px; align-items: flex-start; }
.edit-cover { width: 120px; flex: none; }
.edit-cover img { width: 120px; height: 120px; object-fit: cover; border-radius: var(--radius-sm); }
.edit-fields { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.edit-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; }
.edit-field { display: flex; flex-direction: column; gap: 4px; color: var(--text-2); font-size: 13px; font-weight: 700; }
.edit-field input { height: 42px; padding: 0 12px; border: 0; border-radius: var(--radius-sm); background: var(--surface); color: var(--text); font: 500 15px inherit; font-family: inherit; }
.edit-form .choice { display: flex; gap: 10px; align-items: center; }
.lookup-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.lookup-hit { display: flex; gap: 12px; align-items: center; padding: 8px; border-radius: var(--radius-sm); color: var(--text); text-decoration: none; background: var(--raised); }
.lookup-hit:hover { background: var(--control); }
.lookup-hit .row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.lookup-cover { width: 52px; height: 52px; flex: none; border-radius: 6px; background: var(--control); overflow: hidden; }
.lookup-cover img { width: 100%; height: 100%; object-fit: cover; }
.delete-row { gap: 12px; }
.delete-row input[type=checkbox] { width: 20px; height: 20px; flex: none; }
.delete-row label.row-main { cursor: pointer; }
.same-sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
.same-side { display: flex; flex-direction: column; gap: 2px; padding: 12px; border-radius: var(--radius-sm); background: var(--raised); min-width: 0; }
.missing-row { flex-wrap: wrap; }
.suggestion { flex-basis: 100%; display: flex; gap: 12px; align-items: center; margin: 0; padding: 8px 10px; border-radius: var(--radius-sm); background: var(--raised); }
.suggestion .lookup-cover { width: 40px; height: 40px; flex: none; }
.suggestion .lookup-cover img { width: 100%; height: 100%; object-fit: cover; border-radius: 4px; }
.suggestion form { margin: 0; }
.missing-row .inline-form input { height: 40px; padding: 0 10px; border: 0; border-radius: var(--radius-sm); background: var(--raised); color: var(--text); font: inherit; }
`
