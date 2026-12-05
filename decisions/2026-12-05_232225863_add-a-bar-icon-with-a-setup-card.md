+++
schema_version = 1
id = "01M94885P7JVBVZEDRDK78XQ6V"
title = "Add a bar icon with a setup card"
date = "2026-12-05"
status = "accepted"
tags = ["architecture", "ui"]
depends_on = ["01M93SXJZ5RFN6B57KS57C1PQQ"]
+++

## Decision

Add a `bar-widget` entry point next to the overlay: a ⌘ icon whose `PopupCard` shows config and bindings status and runs setup actions, while right click toggles the guide.

## Why

New users had to copy the config and append the bindings by hand from the README before anything opened Keywink. The bar is where Omarchy users look for status, and the shell's `PopupCard` and `WidgetButton` give the theme, motion, and vertical-bar layout for free. Reading the files in the widget keeps the overlay unchanged.

## Consequences

- Setup needs no terminal, and a broken config edit shows as the bar's urgent color.
- The widget watches `config.json` and `bindings.lua` once per bar surface; it only reads them, and its one write is `cp -nT`, which never replaces a file.
- The bindings check is a text search for the plugin id outside Lua comments, so it cannot tell whether a binding actually works.
- On a fresh install the plugin's only `shell.json` entry is the bar widget, so dragging the icon off the bar disables Keywink and its shortcuts. Users who want no visible icon move it to the `tray` drawer, or keep `{"id":"io.github.niklas-heer.keywink"}` in `plugins[]` so the overlay stays loaded.
