import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons as Commons
import qs.Ui
import "KeywinkLogic.js" as Logic

// Keywink for Omarchy: a keyboard-driven command launcher with a centered
// Key Guide. Summon it through the shell:
//
//   omarchy-shell shell toggle io.github.niklas-heer.keywink '{}'
//   omarchy-shell shell summon io.github.niklas-heer.keywink '{"group":"s"}'
//   omarchy-shell shell summon io.github.niklas-heer.keywink '{"path":["s","c"]}'
//   omarchy-shell shell summon io.github.niklas-heer.keywink '{"action":"repeat"}'
//   omarchy-shell shell summon io.github.niklas-heer.keywink '{"action":"reload"}'
//
// The configuration lives outside the plugin folder, in
// $XDG_CONFIG_HOME/keywink/config.json (normally ~/.config/keywink/config.json),
// so plugin updates never touch it.
Item {
  id: root

  property var shell: null
  property var manifest: null
  property bool opened: false

  readonly property string homeDir: Quickshell.env("HOME") || ""
  readonly property string configHome: Quickshell.env("XDG_CONFIG_HOME") || (homeDir + "/.config")
  readonly property string configPath: configHome + "/keywink/config.json"
  // The path as shown to people, with the home folder abbreviated.
  readonly property string configDisplayPath: homeDir && configPath.indexOf(homeDir + "/") === 0
    ? "~" + configPath.slice(homeDir.length) : configPath

  // ------------------------------------------------------------ config state

  property var configRoot: Logic.starterConfig().root
  property bool usingStarter: true
  property bool configMissing: true
  property bool hasLoadedConfig: false
  property string configError: ""
  property var configWarnings: []
  property string lastConfigText: ""
  property bool reloadFeedbackPending: false

  // ------------------------------------------------------------ transient state

  property var pathKeys: []
  property bool viaShortcut: false
  property int selectedIndex: -1
  property string flashMessage: ""
  property string flashKind: "hint"

  // The last action run and the keys that lead to it, kept for
  // {"action":"repeat"} while the shell runs and checked on every reload.
  property var lastAction: null
  property var lastActionKeys: []

  // Actions waiting for the overlay to unmap; see dispatchTimer.
  property var pendingExecs: []

  readonly property var navigation: Logic.resolvePath(root.configRoot, root.pathKeys)
  readonly property var rows: Logic.buildRows(root.navigation.group)
  onRowsChanged: if (root.selectedIndex >= root.rows.length) root.selectedIndex = -1

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  // ------------------------------------------------------------ lifecycle

  function open(payloadJson) {
    var payload = Logic.parsePayload(payloadJson)
    if (payload.error) console.warn("keywink: ignoring payload: " + payload.error)

    if (payload.kind === "repeat") {
      root.repeatLast()
      return
    }
    if (payload.kind === "reload") {
      root.requestReload()
      return
    }

    // A config created or fixed since the last look loads before the guide
    // draws, so the first open after saving it already shows it.
    if (root.configMissing || root.configError) {
      configFile.reload()
      configFile.waitForJob()
    }

    root.resetTransientState()
    var jump = Logic.resolveJump(root.configRoot, payload)
    var failure = ""
    if (jump.action) {
      failure = root.runItem(jump.action, jump.keys)
      if (!failure) return
    }
    root.pathKeys = jump.keys
    root.viaShortcut = payload.viaShortcut && jump.keys.length > 0
    if (failure) root.flash(failure, "error")
    else if (jump.missingKey) {
      root.flash(strings.t("footer.missingKey").arg(Logic.displayKeyGlyph(jump.missingKey) || jump.missingKey), "error")
    }

    root.opened = true
    Qt.callLater(function() { keyCatcher.forceActiveFocus() })
  }

  function close() {
    root.opened = false
    root.resetTransientState()
  }

  function dismiss() {
    root.close()
    if (root.shell && root.manifest && root.manifest.id) root.shell.hide(root.manifest.id)
  }

  function toggle() {
    if (root.opened) root.dismiss()
    else root.open("{}")
  }

  function resetTransientState() {
    root.pathKeys = []
    root.viaShortcut = false
    root.selectedIndex = -1
    root.flashMessage = ""
    root.flashKind = "hint"
    flashTimer.stop()
    card.resetPointer()
  }

  // ------------------------------------------------------------ config

  function applyConfigText(text) {
    var raw = String(text || "")
    // Skip identical text only when it loaded cleanly last time; after a
    // failure, the same text is parsed again so the error stays accurate.
    var unchanged = root.hasLoadedConfig && raw === root.lastConfigText
      && !root.configError && !root.configMissing
    root.configMissing = false
    if (unchanged && !root.reloadFeedbackPending) return
    root.lastConfigText = raw

    var result
    try {
      result = Logic.parseConfig(raw, root.configDisplayPath)
    } catch (e) {
      result = { ok: false, root: null, warnings: [], error: "The configuration could not be read." }
      console.warn("keywink: parser failed: " + e)
    }

    if (result.ok) {
      root.configRoot = result.root
      root.configWarnings = result.warnings
      root.configError = ""
      root.usingStarter = false
      root.hasLoadedConfig = true
      if (result.warnings.length > 0) console.warn("keywink: " + result.warnings.join(" | "))
      root.afterConfigChange()
    } else {
      // Keep the last working config while the file is being edited; with
      // none yet, show an empty guide with the error rather than the starter.
      root.configError = result.error
      root.configWarnings = []
      if (!root.hasLoadedConfig) {
        root.configRoot = Logic.emptyRoot()
        root.usingStarter = false
        root.afterConfigChange()
      }
      console.warn("keywink: " + root.configPath + ": " + result.error)
    }
    root.finishReload()
  }

  function applyLoadFailure(error) {
    if (error === FileViewError.FileNotFound) {
      root.configMissing = true
      root.useStarter()
    } else {
      root.configMissing = false
      root.configError = strings.t("error.unreadable")
      console.warn("keywink: cannot read " + root.configPath + " (error " + error + ")")
    }
    root.finishReload()
  }

  function useStarter() {
    var starter = Logic.starterConfig()
    root.configRoot = starter.root
    root.configWarnings = []
    root.configError = ""
    root.usingStarter = true
    root.hasLoadedConfig = false
    root.lastConfigText = ""
    root.afterConfigChange()
  }

  // A new config can drop the group on screen or change the last action.
  // Keep only the part of the path that still exists, start the selection
  // over, and forget a repeat target that is gone or different.
  function afterConfigChange() {
    var kept = Logic.resolvePath(root.configRoot, root.pathKeys).keys
    if (kept.length !== root.pathKeys.length) root.pathKeys = kept
    if (root.pathKeys.length === 0) root.viaShortcut = false
    root.selectedIndex = -1
    card.resetPointer()
    var still = Logic.revalidateAction(root.configRoot, root.lastActionKeys, root.lastAction)
    root.lastAction = still
    if (!still) root.lastActionKeys = []
  }

  function requestReload() {
    root.reloadFeedbackPending = root.opened
    configFile.reload()
    // A reload summoned while the guide is closed still marks the plugin
    // open in the shell; release that at once.
    if (!root.opened) root.dismiss()
  }

  function finishReload() {
    if (!root.reloadFeedbackPending) return
    root.reloadFeedbackPending = false
    if (!root.opened) return
    if (root.configError) root.flash(strings.t("footer.reloadFailed"), "error")
    else root.flash(strings.t("footer.reloaded"), "ok")
  }

  FileView {
    id: configFile
    path: root.configPath
    watchChanges: true
    printErrors: false
    onLoaded: root.applyConfigText(text())
    onLoadFailed: function(error) { root.applyLoadFailure(error) }
    // Editors save in several steps; read once they are done.
    onFileChanged: reloadDebounce.restart()
  }

  Timer {
    id: reloadDebounce
    interval: 150
    repeat: false
    onTriggered: configFile.reload()
  }

  // ------------------------------------------------------------ navigation

  function goBack() {
    var keys = root.navigation.keys
    if (keys.length === 0) return
    root.pathKeys = Logic.parentPath(keys)
    if (root.pathKeys.length === 0) root.viaShortcut = false
    root.selectedIndex = -1
    root.flashMessage = ""
    card.resetPointer()
  }

  function enterGroup(item) {
    root.pathKeys = root.navigation.keys.concat([item.key])
    root.selectedIndex = -1
    root.flashMessage = ""
    card.resetPointer()
  }

  function moveSelection(delta) {
    var count = root.rows.length
    if (count === 0) return
    card.resetPointer()
    if (root.selectedIndex < 0) root.selectedIndex = delta > 0 ? 0 : count - 1
    else root.selectedIndex = (root.selectedIndex + delta + count) % count
  }

  function selectedItem() {
    var items = root.navigation.group.actions
    return root.selectedIndex >= 0 && root.selectedIndex < items.length ? items[root.selectedIndex] : null
  }

  function activateIndex(index) {
    var items = root.navigation.group.actions
    if (index < 0 || index >= items.length) return
    root.activateItem(items[index])
  }

  function activateItem(item) {
    if (!item) return
    if (item.type === "group") {
      root.enterGroup(item)
      return
    }
    var failure = root.runItem(item, root.navigation.keys)
    if (failure) root.flash(failure, "error")
  }

  // Run an action found under the group at `groupKeys`. Returns "" once it
  // is on its way, or the reason it cannot run for the caller to show.
  function runItem(item, groupKeys) {
    var exec = Logic.buildActionExec(item, root.homeDir)
    if (exec.kind === "none") return strings.t("footer.cannotRun").arg(exec.error)
    root.lastAction = item
    root.lastActionKeys = (groupKeys || []).concat([item.key])
    exec.notice = item.type === "text" ? strings.t("notify.copied") : ""

    // Close first so the focused window gets the keyboard back. While the
    // overlay is on screen, wait for the compositor to unmap it so a
    // screenshot never catches it and window commands reach the window.
    var mapped = root.opened || panel.visible
    root.dismiss()
    if (mapped) {
      root.pendingExecs = root.pendingExecs.concat([exec])
      dispatchTimer.restart()
    } else {
      root.dispatch(exec)
    }
    return ""
  }

  function dispatch(exec) {
    if (exec.kind === "shell") Commons.Util.execDetached(exec.command)
    else Commons.Util.execArgv(exec.argv)
    if (exec.notice) root.notify("\u{F018F}", exec.notice)
  }

  // Runs queued actions once the overlay is gone. Opening the guide again
  // does not cancel them: an action that was chosen always runs.
  Timer {
    id: dispatchTimer
    interval: 40
    repeat: false
    onTriggered: {
      var queue = root.pendingExecs
      root.pendingExecs = []
      for (let i = 0; i < queue.length; i++) root.dispatch(queue[i])
    }
  }

  function notify(glyph, message) {
    Commons.Util.execArgv(["omarchy-notification-send", "--transient", "-g", glyph, "Keywink", message])
  }

  // Repeat shows its feedback in the footer while the guide is open and as
  // a notification when there is no guide to show it.
  function repeatLast() {
    if (!root.lastAction) {
      if (root.opened) root.flash(strings.t("footer.nothingToRepeat"), "hint")
      else root.notify("\u{F0456}", strings.t("notify.nothingToRepeat"))
    } else {
      const failure = root.runItem(root.lastAction, Logic.parentPath(root.lastActionKeys))
      if (!failure) return
      if (root.opened) root.flash(failure, "error")
      else root.notify("\u{F0026}", failure)
    }
    // A repeat summoned while the guide is closed still marks the plugin
    // open in the shell; release that.
    if (!root.opened) root.dismiss()
  }

  function handleKey(event) {
    var key = Logic.normalizeKey({ key: event.key, text: event.text, modifiers: event.modifiers })
    // Left and Right follow the reading direction.
    if (key === "left" || key === "right") {
      const reading = Commons.Util.readingKey(event)
      if (reading === Qt.Key_Left) key = "left"
      else if (reading === Qt.Key_Right) key = "right"
    }

    var intent = Logic.keyIntent(root.navigation.group, key, event.isAutoRepeat)
    var selected = root.selectedItem()
    switch (intent.kind) {
    case "dismiss":
      root.dismiss()
      break
    case "back":
      root.goBack()
      break
    case "activate":
      root.activateItem(intent.item)
      break
    case "move":
      root.moveSelection(intent.delta)
      break
    case "enterSelected":
      if (selected && selected.type === "group") root.enterGroup(selected)
      break
    case "activateSelected":
      if (root.selectedIndex >= 0) root.activateIndex(root.selectedIndex)
      break
    case "unbound":
      root.flash(strings.t("footer.noKey").arg(Logic.displayKeyGlyph(key) || key), "hint")
      break
    }
  }

  function flash(message, kind) {
    root.flashMessage = message
    root.flashKind = kind || "hint"
    flashTimer.restart()
  }

  Timer {
    id: flashTimer
    interval: 2400
    repeat: false
    onTriggered: root.flashMessage = ""
  }

  // ------------------------------------------------------------ footer text

  readonly property string footerText: {
    if (root.flashMessage) return root.flashMessage
    if (root.configError) return strings.t("footer.configError").arg(root.configError)
    if (root.usingStarter) return strings.t("footer.starter").arg(root.configDisplayPath)
    if (root.rows.length === 0) return root.pathKeys.length > 0 ? strings.t("footer.emptyNested") : strings.t("footer.emptyRoot")
    return root.pathKeys.length > 0 ? strings.t("footer.hintNested") : strings.t("footer.hintRoot")
  }

  readonly property string footerKind: root.flashMessage ? root.flashKind : (root.configError ? "error" : "hint")

  readonly property string footerDetail: {
    if (root.configError && root.hasLoadedConfig) return strings.t("footer.keptLastGood")
    if (root.configError) return root.configDisplayPath
    var count = root.configWarnings.length
    if (count > 0) return strings.tn("footer.warnings", count).arg(Commons.I18n.formatNumber(count)).arg(root.configWarnings[0])
    return ""
  }

  // ------------------------------------------------------------ window

  OverlayWindow {
    id: panel
    shown: root.opened
    WlrLayershell.namespace: "omarchy-keywink"

    Rectangle {
      anchors.fill: parent
      color: Commons.Color.menu.scrim
    }

    MouseArea {
      anchors.fill: parent
      onClicked: root.dismiss()
    }

    Item {
      id: keyCatcher
      anchors.fill: parent
      focus: true

      Keys.priority: Keys.BeforeItem
      Keys.onPressed: function(event) {
        root.handleKey(event)
        event.accepted = true
      }
    }

    KeyGuideCard {
      id: card
      anchors.centerIn: parent
      availableWidth: panel.width
      availableHeight: panel.height
      shown: root.opened && panel.contentRevealed

      rows: root.rows
      crumbs: root.navigation.crumbs
      trail: Logic.sequenceTrail(root.navigation.keys, root.viaShortcut, root.navigation.hints[0])
      selectedIndex: root.selectedIndex
      footerText: root.footerText
      footerKind: root.footerKind
      footerDetail: root.footerDetail
      countText: strings.tn("footer.count", root.rows.length).arg(Commons.I18n.formatNumber(root.rows.length))
      emptyText: root.configError && !root.hasLoadedConfig ? strings.t("list.noConfig") : strings.t("list.empty")

      onRowHovered: function(index) { root.selectedIndex = index }
      onRowActivated: function(index) {
        root.selectedIndex = index
        root.activateIndex(index)
      }
      onBackRequested: root.goBack()
    }
  }
}
