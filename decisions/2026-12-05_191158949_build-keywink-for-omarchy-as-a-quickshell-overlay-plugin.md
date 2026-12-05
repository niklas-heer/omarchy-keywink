+++
schema_version = 1
id = "01M93SXJZ5RFN6B57KS57C1PQQ"
title = "Build Keywink for Omarchy as a Quickshell overlay plugin"
date = "2026-12-05"
status = "accepted"
tags = ["architecture"]
+++
## Decision

Build Keywink for Omarchy as an `overlay` plugin inside `omarchy-shell`, with `keepLoaded: true`. Read the user's config from `~/.config/keywink/config.json` in the macOS Keywink JSON format. Make `text` actions copy to the clipboard only. Keep parsing, validation, navigation and exec building in `KeywinkLogic.js`, a pure JavaScript module.

## Why

The shell already owns theming, fonts, layer-shell windows and IPC, so the guide opens instantly and matches Omarchy. A config outside the plugin folder survives plugin updates, and sharing macOS Keywink's schema lets one file serve both apps. Typing text with `wtype` could hit the wrong window or collide with held modifiers. A module without Qt runs under Node's test runner.

## Consequences

- The guide opens without starting a process and follows theme changes live.
- Keywink depends on omarchy-shell's plugin API and Omarchy 4.6 or later.
- Text snippets need a paste after the copy, and other apps can read the clipboard.
- Logic is unit-tested in Node; QML behaviour still needs offscreen runtime checks.
