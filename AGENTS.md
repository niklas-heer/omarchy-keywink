# Working on Keywink for Omarchy

Keywink for Omarchy is an overlay and bar-widget plugin for the Omarchy desktop shell (`omarchy-shell`, a long-running Quickshell process). It brings the macOS [Keywink](https://github.com/niklas-heer/Keywink) launcher to Hyprland: one shortcut opens a centered Key Guide, then single keys run actions.

## Stack and files

- `manifest.json`: plugin manifest. The id `io.github.niklas-heer.keywink` is permanent; never rename it or use the reserved `omarchy.*` namespace.
- `Overlay.qml`: entry point. Lifecycle (`open`, `close`, `dismiss`, `toggle`), key handling, config loading, and action execution.
- `BarWidget.qml`: the bar icon and its setup `PopupCard`. It watches the user's `config.json` and `hypr/bindings.lua` read-only and turns urgent on a config error. The card opens the guide, creates or edits the config, reloads it, and copies or opens the bindings. Left click opens the card; right click toggles the guide through `bar.shell`.
- `KeyGuideCard.qml`: the visual card. It draws only what it is given and reports input through signals, so it also renders standalone for previews.
- `KeywinkLogic.js`: pure logic (parsing, validation, navigation, exec building, and the bar card's `summarizeConfig` and `hasKeywinkBindings`). It must stay free of Qt and shell calls so Node can test it.
- `i18n/en.json`: the plugin's strings, read through `Commons.Translations`.
- `examples/`: a starter `config.json` (kept equal to `defaultConfig()` by a test) and a Hyprland `bindings.lua` snippet that users append to their own file.
- `preview.png`: the marketplace image, a 2x offscreen render of `KeyGuideCard.qml`.
- `decisions/`: accepted design decisions as vrdx records.
- `test/logic.test.mjs`: Node unit tests for `KeywinkLogic.js`.

## Validation

Run all checks with `mise run check`, or one at a time:

```sh
omarchy plugin validate .      # manifest, entry points, no symlinks
mise run lint                  # qmllint on every QML file
node --test test/*.test.mjs    # logic tests
```

Look at the bar icon after changing `BarWidget.qml`. This renders it on a strip of bar with the current theme, without touching the running bar, and lists its QML errors:

```sh
omarchy agent look plugin .
omarchy agent look plugin . --set hasConfigError=true   # the urgent state
```

It draws only the icon, not the setup card. Check the card in the running shell after `omarchy bar put io.github.niklas-heer.keywink`.

`mise run lint` links the installed shell (`$OMARCHY_PATH/shell`, normally `/usr/share/omarchy/shell`) as `qs` in a temporary folder and passes it to `/usr/lib/qt6/bin/qmllint -I`, because the shell resolves `qs.Commons` and `qs.Ui` from its own folder. `.qmllint.ini` keeps the run at zero warnings and disables only `MissingProperty`, as omarchy-shell does.

## Rules

- Stay compatible with Omarchy's plugin marketplace: no symlinks anywhere, a valid `manifest.json`, and no personal paths in tracked files.
- Run only inside `omarchy-shell`. Never start `quickshell` or `qs` from plugin code.
- Import `qs.Commons as Commons` and qualify every use (`Commons.Color`, `Commons.Style`, `Commons.Util`). The overlay uses only the `shell` and `manifest` objects the host injects, and the bar widget only the injected `bar` facade and its `bar.shell`. Beyond those, use `qs.Commons` and `qs.Ui`; never reach into `serviceFor("omarchy.*")` or plugin registry internals.
- The bar widget only reads the user's files. Its one write creates a missing config with `mkdir -p` and `cp -nT` as argv processes, so it never replaces an existing file. It must work on horizontal, vertical, and transparent bars and with `bar` set to null (the `omarchy agent look plugin` preview).
- Set `textFormat: Text.PlainText` on every `Text`. Labels come from the user's config file.
- Only the `command` action type may produce a shell string. Every other type builds an argv vector and runs it through `Commons.Util.execArgv`. Add a test to `test/logic.test.mjs` for any new action type or argument rule.
- `text` actions copy with `wl-copy` and never type. A `{"group": ...}` payload only navigates; only a `{"path": [...]}` payload may run an action.
- Dismiss the overlay before an action runs, and let actions chosen in the open guide wait for the unmap (`dispatchTimer`) so screenshots never catch the guide.
- Keep config limits (depth, items, string lengths) in `LIMITS` and cover changes with tests.
- The guide opens and closes without animation, like Omarchy's other single-keystroke overlays. Use `Commons.Style.duration()` for any other animation.
- Follow the theme's `Commons.Style.cornerRadius`, including 0, and clamp inner radii to it.
- The user's config lives in `$XDG_CONFIG_HOME/keywink/config.json`, outside the plugin folder, so plugin updates never overwrite it. Keep its format compatible with Keywink's JSON; extra fields (`icon`, `shortcutHint`) are safe because Keywink ignores unknown keys.

## Decisions

Significant choices are recorded as [vrdx](https://github.com/niklas-heer/vrdx) decision records in [`decisions/`](decisions/). Read the accepted records before changing the architecture.

Install vrdx with `brew install niklas-heer/tap/vrdx` (macOS or Linux), `omarchy pkg add vrdx` after adding its package repository, or a binary from its [releases](https://github.com/niklas-heer/vrdx/releases/latest). Run `vrdx guide` for the writing conventions and `vrdx context "<question>"` to find earlier evidence. Create a record with `vrdx new "<title>" --body-file <file>` and run `vrdx validate` before committing. Mark proposals as proposals until they are accepted.
