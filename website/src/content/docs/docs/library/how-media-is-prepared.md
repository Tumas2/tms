---
title: How media is prepared
description: How TMS gets your files ready to play on every device.
sidebar:
  order: 1
---

Your files come from many places: DVD rips, old downloads, new 4K files. TMS prepares each one once, in the
background, so it plays smoothly in every browser and app.

## Prepared once, not every time

When you import a file, TMS adds a job to the queue. Jobs run one at a time, at low priority, so the server stays
fast. Files that already play everywhere are only repackaged, which is quick. Your original files are never changed.

:::note
Prepared copies take about as much room as the originals. They are kept in a hidden `.tms-prepared` folder next to
each library.
:::

## Video

| Setting              | Choices                                    | Default          |
| -------------------- | ------------------------------------------ | ---------------- |
| Video format         | H.264 (plays everywhere) or HEVC (smaller) | H.264            |
| 4K files             | Keep 4K, or scale down to 1080p            | Keep 4K          |
| HDR                  | Keep HDR, SDR only, or both                | Set per library  |
| Copies for downloads | Full, 720p only, or both                   | Set per library  |

Old interlaced video, as on many DVDs, is deinterlaced so it doesn't flicker. TMS uses the graphics chip when it
can: Intel and AMD through VA-API, and the H.264 chip on a Raspberry Pi 4.

## Audio tracks

Every audio track is kept, so you can switch languages while you watch. Tracks that browsers can't play are converted
to AAC. Each person can pick a preferred language.

## Subtitles

- Text subtitles are converted to WebVTT and never burned in.
- Styled anime subtitles (ASS) are also kept in their original form.
- Picture-based subtitles from DVDs and Blu-rays are not supported yet.
