---
title: Something's wrong?
description: Send the logs to TMS's maintainer when they look after your TMS for you.
sidebar:
  order: 6
---

If TMS's maintainer looks after your TMS for you, it can send them a report when something goes wrong. The report has the
logs, so they can see what happened without being at your house. This needs TMS 0.2.3 or newer.

:::note
Reports only arrive from a TMS the maintainer has approved. If nobody has agreed to look after yours, leave this off. You
can [report a problem on GitHub](https://github.com/Tumas2/tms/issues) instead.
:::

## Turning it on

It's off until you turn it on:

1. Go to **Manage › Reports** and press **Turn on**.
2. Give the maintainer the **report ID** shown there. Give it to nobody else.

**Something's wrong?** is now in the menu, for everyone in the house. Until the maintainer has approved the ID, reports
wait on your server, for up to 14 days.

## Sending a report

1. Open **Something's wrong?** in the menu.
2. Pick what it's about: video, sound, games or something else. You can also write what happened.
3. Press **Send**, and tell the maintainer the code you get.

Without internet, the report waits and is sent later by itself.

## What TMS sends by itself

Under **Send by itself**, pick one:

- **Never:** only when someone presses the button.
- **When TMS keeps crashing:** also when the TV app on a [TMS box](/docs/apps/tms-box/) keeps crashing, or TMS on the box
  doesn't answer. Normally at most once a day. This is the choice when you first turn reports on.
- **Every day for a week:** to follow a problem, and when TMS keeps crashing too. After the week it goes back to your
  choice before.

## What's in a report

The logs, versions, and details about your TMS and its devices. Names of movies, music, games and files can be in it.
It's encrypted before it leaves your home, and TMS takes out the passwords and keys it finds. The
[privacy page](/privacy/#problem-reports) has the whole list, and how long reports are kept.

## Turning it off

Press **Turn off** in **Manage › Reports**. Nothing more is sent, and reports still waiting on your server are deleted.
