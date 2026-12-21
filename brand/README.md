# The TMS logo

A red rounded square (#f43e37, corners 4/28 of its size) with "TMS" in Figtree ExtraBold (800); the letters are drawn
as paths, so no font is needed.

- `tms-logo.svg`: the square and "TMS" beside it, for light backgrounds.
- `tms-logo-on-dark.svg`: the same for dark backgrounds.
- `tms-logo-one-colour.svg`: one colour, for printing.
- `tms-icon.svg` / `tms-icon.png` (1024 px): the app icon: "TMS" in white inside the red square. The source of the
  browser icon (`public/favicon.svg`) and of every app icon (`native/src-tauri/icons/`, made with
  `npx @tauri-apps/cli icon brand/tms-icon.png` in `native/`).
- `tms-icon-foreground.svg`: the white letters alone, for Android's adaptive icon (its background is the red,
  `ic_launcher_background`).
