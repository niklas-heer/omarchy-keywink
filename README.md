# Keywink for Omarchy

A keyboard-driven command launcher for the [Omarchy](https://omarchy.org) desktop. Press one shortcut, then a few single keys, and Keywink takes a screenshot, opens an app, or runs a command. A centered Key Guide shows what each key does, so you never have to memorize a shortcut table.

[Try the Key Guide in your browser](https://keywink.nheer.io/#demo). Choose Omarchy to try the plugin’s shortcuts on a simulated desktop.

![Keywink Key Guide preview](preview.png)

## Overview

Keywink for Omarchy brings the macOS [Keywink](https://github.com/niklas-heer/Keywink) experience to Omarchy's Hyprland desktop. It runs as a plugin inside the Omarchy shell (`omarchy-shell`) and follows your Omarchy theme and font. It reads the same JSON configuration format as the macOS app.

A typical sequence: press `Hyper + S` to jump into the Capture group, release it, then press `c` to capture a region. Or press `Hyper + Space` to open the guide at the top and walk down with single keys.

## Features

- **Key sequences instead of chords.** Nest groups up to 12 levels deep. The guide follows you down, and Backspace takes you up one level.
- **Centered Key Guide.** Each row shows a keycap, an icon, a label, and an optional shortcut hint. Groups end in `›`. The header shows where you are and the keys that got you there.
- **Group shortcuts.** Bind a Hyprland shortcut straight to a group, such as `Hyper + S` for Capture. It always opens that group from the top, even when another group is open.
- **Repeat.** One shortcut runs the last action again without opening the guide.
- **Mouse and arrows too.** Click a row, or use the arrow keys and Enter to pick one.
- **Starter config.** Without a config file you get a ready-made set for apps, screenshots, system toggles, and windows.
- **Live reload.** Saving the config file updates the guide. A broken edit shows the error and keeps the last working config.
- **Bar icon with a setup card.** A ⌘ icon in the Omarchy bar shows whether your config and Hyprland bindings are in place. It creates, edits, and reloads the config for you, and turns red when the config has an error.
- **Emoji or Nerd Font icons.** A label that starts with an emoji uses it as the icon. Otherwise you pick a Nerd Font glyph or get one per action type.

## Dependencies

- Omarchy 4.6 or later, with the Quickshell desktop shell (`omarchy-shell`). Keywink is tested on Omarchy 4.6.
- `uwsm-app`, `xdg-open`, and `wl-copy`, which Omarchy installs.
- Optional: [keyd](https://github.com/rvaiya/keyd) to turn a key such as Caps Lock into a Hyper key.

## Installation

```sh
omarchy plugin add https://github.com/niklas-heer/omarchy-keywink --enable
```

This clones the plugin into `~/.config/omarchy/plugins/io.github.niklas-heer.keywink/` and enables it. With `--enable`, it also puts the Keywink icon on the bar. In a terminal it asks for a section; `--yes` skips the question and uses `right`. Keywink is now loaded. Open it from the bar icon, or add a shortcut next.

## Bar icon

Keywink puts a ⌘ icon in the Omarchy bar. Left-click it to open the setup card. Right-click it to open or close the Key Guide.

The setup card shows two status lines:

- **Config:** whether Keywink uses the built-in starter, your own config (with its number of groups and actions), or a config with an error. An error also turns the icon red.
- **Bindings:** whether `~/.config/hypr/bindings.lua` mentions Keywink outside a comment.

Below them are six buttons:

| Button | What it does |
| --- | --- |
| Open Key Guide | Opens the guide at the top level. |
| Create & edit config | Copies the starter config to `~/.config/keywink/config.json` and opens it in your editor. It never replaces an existing file. Once the file exists, the button reads **Edit config**. |
| Reload config | Reads the config and bindings again and reloads the guide. |
| Copy Hyprland bindings | Copies the example bindings to the clipboard. Paste them at the end of your `bindings.lua`. |
| Open bindings.lua | Opens `~/.config/hypr/bindings.lua` in your editor. |
| Set up Hyper key | Hands Hyper key setup off to your default Omarchy coding agent (`omarchy agent prompt`), with no root access in the plugin. |

The editor is the one Omarchy uses (`omarchy-launch-editor`). The card only reads your files; the one write is the copy that creates a missing config.

After an update from 0.1, or to put the icon back yourself, run:

```sh
omarchy bar put io.github.niklas-heer.keywink --section right
```

To move the icon, use `omarchy bar move`, for example `omarchy bar move io.github.niklas-heer.keywink --section left`. The sections are `left`, `centerBegin`, `center`, `centerEnd`, `tray`, and `right`. Put it in `tray` to keep it in the tray's drawer until you hover it.

Dragging the icon off the bar disables Keywink on a fresh install, so your shortcuts stop working. To keep the shortcuts without a visible icon, move it into the tray's drawer:

```sh
omarchy bar move io.github.niklas-heer.keywink --section tray
```

You can also keep `{"id":"io.github.niklas-heer.keywink"}` in the `plugins` list of `~/.config/omarchy/shell.json`. That keeps the plugin loaded without the icon. To bring the icon back, run `omarchy bar put io.github.niklas-heer.keywink`.

## Hyprland keybindings

Append [`examples/bindings.lua`](examples/bindings.lua) to your own bindings file. The bar icon's **Copy Hyprland bindings** and **Open bindings.lua** buttons do this by hand: copy, open, paste at the end, save. Or append it from a terminal. Do not copy it over the file, or you lose your existing bindings:

```sh
cat ~/.config/omarchy/plugins/io.github.niklas-heer.keywink/examples/bindings.lua >> ~/.config/hypr/bindings.lua
```

It adds these shortcuts:

| Shortcut | What it does |
| --- | --- |
| `Hyper + Space` or `Super + ;` | Open or close the guide at the top level |
| `Hyper + G` | Jump into Go to app |
| `Hyper + S` | Jump into Capture |
| `Hyper + X` | Jump into System |
| `Hyper + W` | Jump into Windows |
| `Hyper + .` | Repeat the last action |

Hyper means Ctrl, Alt, Shift, and Super held together. The guide shows it as **✦**. Omarchy already binds `Hyper + C` to screen recording, so the starter config leaves it alone.

Release Hyper before you press the next key. While Hyper is down, Hyprland sees the next key as a shortcut first: `Hyper + C` starts a screen recording instead of reaching Keywink. If you release Hyper a moment late, Keywink still reads an unbound letter or digit as the plain key.

Each shortcut talks to the running shell. You can call the same commands from a script or terminal:

```sh
omarchy-shell shell toggle io.github.niklas-heer.keywink '{}'
omarchy-shell shell summon io.github.niklas-heer.keywink '{"group":"s"}'
omarchy-shell shell summon io.github.niklas-heer.keywink '{"path":["s","c"]}'
omarchy-shell shell summon io.github.niklas-heer.keywink '{"action":"repeat"}'
omarchy-shell shell summon io.github.niklas-heer.keywink '{"action":"reload"}'
```

A `group` payload only opens a group. If its key now holds an action instead, Keywink opens the guide at the top and runs nothing. A `path` that ends on an action runs it right away, like `keywink://navigate` on macOS. Add `"execute": false` to open the guide at that group instead. A path holds at most 13 keys: 12 groups and one action.

The last command reloads the config by hand. Keywink also reloads on its own when the file changes.

## Hyper key with keyd

Keywink assumes you may already have a Hyper key on a programmable keyboard (such as QMK or ZMK). On a standard or laptop keyboard, click **Set up Hyper key** in the bar icon's card. That hands the setup off to your Omarchy coding agent (`omarchy agent prompt`).

To set it up by hand, install [keyd](https://github.com/rvaiya/keyd), a small key remapping daemon, as its [README](https://github.com/rvaiya/keyd#installation) describes. It makes Caps Lock act as Hyper while held and as Escape when tapped.

If you already use keyd, do not replace your config. Add only the `capslock` line to your `[main]` section and the `[hyper:C-A-S-M]` layer. Otherwise, put this in `/etc/keyd/default.conf`:

```ini
[ids]
*

[main]
capslock = overload(hyper, esc)

[hyper:C-A-S-M]
```

Reload keyd after you edit the file (`keyd reload`, run as root).

## Configuration

Keywink reads `~/.config/keywink/config.json` (or `$XDG_CONFIG_HOME/keywink/config.json`). The file lives outside the plugin folder, so `omarchy plugin update` never touches it. Until it exists, Keywink uses its built-in starter config and says so in the footer.

To start from the starter config, click **Create & edit config** in the bar icon's setup card, or run:

```sh
mkdir -p ~/.config/keywink
cp -n ~/.config/omarchy/plugins/io.github.niklas-heer.keywink/examples/config.json ~/.config/keywink/
```

The format is the same as Keywink on macOS. The root is a group, and every item has a single `key`:

```json
{
  "type": "group",
  "actions": [
    { "key": "t", "type": "application", "label": "Terminal", "value": "xdg-terminal-exec" },
    {
      "key": "s",
      "type": "group",
      "label": "📸 Capture",
      "shortcutHint": "✦ S",
      "actions": [
        { "key": "c", "type": "omarchy", "label": "Region", "value": "capture screenshot region" },
        { "key": "t", "type": "omarchy", "label": "Text from screen", "value": "capture text" }
      ]
    },
    { "key": "d", "type": "folder", "label": "Downloads", "value": "~/Downloads" },
    { "key": "g", "type": "url", "label": "GitHub", "value": "https://github.com" },
    { "key": "e", "type": "text", "label": "Email", "value": "hello@example.com" }
  ]
}
```

### Fields

| Field | Required | Meaning |
| --- | --- | --- |
| `key` | yes | One character (`a`, `A`, `1`, `?`) or a key name such as `space`, `enter`, `tab`, `delete`, an arrow (`up`), or `f1` to `f12`. Escape and Backspace belong to the guide. |
| `type` | yes | One of the action types below, or `group`. |
| `label` | no | The text in the guide. A leading emoji becomes the icon. Without a label, Keywink derives one from the value. |
| `value` | for actions | What the action opens or runs. |
| `actions` | for groups | The items inside the group. |
| `icon` | no | A Nerd Font glyph (or emoji) for the icon slot. Keywink for Omarchy only; macOS Keywink ignores it. |
| `shortcutHint` | no | A short hint shown on the right, such as `✦ S`. The header shows it too after that shortcut opens the group. It is only a label; the shortcut itself lives in `bindings.lua`. |

Upper and lower case are different keys, as on macOS. When a group binds only one of them, either case selects it. That way Caps Lock or a held Shift never makes a key miss.

### Action types

| Type | Value | How it runs |
| --- | --- | --- |
| `application` | A desktop entry id (`org.gnome.Nautilus.desktop`), a command (`firefox --private-window`), or an argv array (`["code", "My Notes"]`) | `uwsm-app -- <words>`, without a shell |
| `omarchy` | An Omarchy command without the leading `omarchy` (`capture screenshot region`) | `omarchy <words>`, without a shell. Only plain words are allowed. |
| `url` | A URL with a scheme (`https://`, `mailto:`, `obsidian://`) | `xdg-open <url>` |
| `folder` | An absolute path or one starting with `~/` | `xdg-open <path>` |
| `text` | Any text | Copied to the clipboard with `wl-copy`. Paste it with `Super + V`. |
| `command` | A shell command | `bash -lc <command>`, exactly as written |

Keywink splits an `application` string at spaces. Single or double quotes keep a word together, so `'/opt/My App/app.desktop'` stays one argument. For anything harder to quote, use an argv array, which Keywink passes on unchanged.

A `text` action copies instead of typing, so it never lands in the wrong window or turns a newline into Enter. A notification confirms the copy.

The macOS `shortcut` type shows in the guide but does not run on Omarchy yet. macOS app paths such as `/Applications/Safari.app` are refused with a message. `iconPath` image icons from macOS are ignored.

### Limits

Keywink refuses or trims oversized configs instead of slowing down the shell. The limits are 12 levels of groups, 100 items per group, 2,000 items in total, and 256 KiB of JSON. Labels and values have length limits too. Items it skips (bad type, duplicate key, missing value) are listed as warnings in the footer and in the shell log.

When the file is not valid JSON, the footer says so. Run `jq . ~/.config/keywink/config.json` to see the line with the problem.

## Security and privacy

- Keywink makes no network requests and collects no usage data.
- Only the `command` type reaches a shell. Every other type passes its value as separate arguments, so quotes, `$(...)`, and `;` in a value stay literal text.
- URLs need a scheme, which keeps them from being read as options. Keywink refuses `javascript:`, `data:`, and `vbscript:` URLs.
- Labels are always drawn as plain text, never as markup.
- Text actions only copy to the clipboard. Any app that reads the clipboard can see the text, so avoid storing passwords this way.
- Your config can run any command you put in it. Treat a config file from someone else like a script and read it before you use it.

## Removal

```sh
omarchy plugin remove io.github.niklas-heer.keywink
```

Then delete the Keywink lines from `~/.config/hypr/bindings.lua`. Your config stays in `~/.config/keywink/`; remove that folder too if you want it gone.

## Development

You need Omarchy, Qt 6's `qmllint` (in `/usr/lib/qt6/bin/`), and [mise](https://mise.jdx.dev). mise installs Node.js for the tests.

```sh
git clone https://github.com/niklas-heer/omarchy-keywink ~/.config/omarchy/plugins/io.github.niklas-heer.keywink
omarchy plugin enable io.github.niklas-heer.keywink
cd ~/.config/omarchy/plugins/io.github.niklas-heer.keywink
mise install
mise run check
```

`mise run check` validates the manifest, lints the QML against the installed shell, and runs the Node tests for `KeywinkLogic.js`. The shell reloads the plugin whenever a file in its folder changes. [AGENTS.md](AGENTS.md) describes the file layout and the rules contributions follow. Design decisions live in [`decisions/`](decisions/).

## License

MIT. See [LICENSE](LICENSE).
