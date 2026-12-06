import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons as Commons
import qs.Ui
import "KeywinkLogic.js" as Logic

// Keywink's bar icon. Left click opens a setup card: whether a custom config
// and Hyprland bindings exist, and buttons to open the guide, create or edit
// the config, reload it, and copy or open the bindings. Right click toggles
// the Key Guide itself. The icon turns the bar's urgent color while the
// config file has an error.
//
// It only reads the user's files. The one write, creating the config, copies
// the starter with `cp -nT`, which never replaces an existing file.
BarWidget {
  id: root

  readonly property string pluginId: Logic.PLUGIN_ID

  // Sized by the button: a bar-thick square slot on a vertical bar, an icon
  // slot along a horizontal one.
  implicitWidth: root.vertical ? root.barSize : button.implicitWidth
  implicitHeight: root.vertical ? button.implicitHeight : root.barSize

  property bool popupOpen: false
  function close() { root.popupOpen = false }

  // A file created from a terminal or another monitor's card may not be
  // watched yet, so opening the card reads both files again.
  onPopupOpenChanged: if (root.popupOpen) { configFile.reload(); bindingsFile.reload() }

  // ------------------------------------------------------------ paths

  readonly property string homeDir: Quickshell.env("HOME") || ""
  readonly property string configHome: Quickshell.env("XDG_CONFIG_HOME") || (homeDir + "/.config")
  readonly property string configDir: configHome + "/keywink"
  readonly property string configPath: configDir + "/config.json"
  readonly property string configDisplayPath: Logic.abbreviateHome(configPath, homeDir)
  readonly property string bindingsPath: configHome + "/hypr/bindings.lua"
  readonly property string starterPath: Logic.localPathFromUrl(Qt.resolvedUrl("examples/config.json"))
  readonly property string bindingsSnippetPath: Logic.localPathFromUrl(Qt.resolvedUrl("examples/bindings.lua"))

  // ------------------------------------------------------------ status

  property bool configMissing: true
  property bool hasLoadedConfig: false
  property string configError: ""
  // Writable so `omarchy agent look plugin . --set hasConfigError=true`
  // can show the alert without a broken file.
  property bool hasConfigError: root.configError !== ""
  property var summary: Logic.summarizeConfig(Logic.starterConfig().root)
  property bool bindingsReady: false
  property bool creatingConfig: false
  property bool copyingBindings: false

  readonly property string statusKind: root.hasConfigError ? "error" : (root.configMissing ? "starter" : "custom")

  readonly property string statusText: root.statusKind === "error" ? strings.t("bar.status.error")
    : root.statusKind === "starter" ? strings.t("bar.status.starter") : strings.t("bar.status.custom")

  readonly property string configLine: {
    if (root.statusKind === "error") return root.configError || strings.t("bar.status.error")
    if (root.statusKind === "starter") return strings.t("popup.config.starter")
    return strings.t("popup.config.custom")
      .arg(strings.tn("popup.groups", root.summary.groups).arg(Commons.I18n.formatNumber(root.summary.groups)))
      .arg(strings.tn("popup.actions", root.summary.actions).arg(Commons.I18n.formatNumber(root.summary.actions)))
  }

  // The group hints only work once the bindings are in place.
  readonly property string hintsLine: root.bindingsReady && root.summary.hints.length > 0
    ? root.summary.hints.join(" · ") : strings.t("popup.footer.tip")

  function applyConfigText(text) {
    root.configMissing = false
    var result
    try {
      result = Logic.parseConfig(String(text || ""), root.configDisplayPath)
    } catch (e) {
      result = { ok: false, root: null, error: strings.t("error.unreadable") }
    }
    if (result.ok) {
      root.configError = ""
      root.hasLoadedConfig = true
      root.summary = Logic.summarizeConfig(result.root)
    } else {
      // Like the guide: keep the last working config's summary while the
      // file is being fixed, and show nothing when there never was one.
      root.configError = result.error
      if (!root.hasLoadedConfig) root.summary = Logic.summarizeConfig(Logic.emptyRoot())
    }
  }

  function applyConfigFailure(error) {
    if (error === FileViewError.FileNotFound) {
      root.configMissing = true
      root.hasLoadedConfig = false
      root.configError = ""
      root.summary = Logic.summarizeConfig(Logic.starterConfig().root)
    } else {
      root.configMissing = false
      root.configError = strings.t("error.unreadable")
    }
  }

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  // Both files are only read. Editors save in several steps, so a change
  // is read once they settle.
  FileView {
    id: configFile
    path: root.configPath
    watchChanges: true
    printErrors: false
    onLoaded: root.applyConfigText(text())
    onLoadFailed: function(error) { root.applyConfigFailure(error) }
    onFileChanged: configDebounce.restart()
  }

  Timer {
    id: configDebounce
    interval: 150
    onTriggered: configFile.reload()
  }

  FileView {
    id: bindingsFile
    path: root.bindingsPath
    watchChanges: true
    printErrors: false
    onLoaded: root.bindingsReady = Logic.hasKeywinkBindings(text(), root.pluginId)
    onLoadFailed: root.bindingsReady = false
    onFileChanged: bindingsDebounce.restart()
  }

  Timer {
    id: bindingsDebounce
    interval: 150
    onTriggered: bindingsFile.reload()
  }

  // The plugin's own snippet for "Copy Hyprland bindings"; it is small and
  // read again on every copy.
  FileView {
    id: snippetFile
    path: root.bindingsSnippetPath
    printErrors: false
  }

  // ------------------------------------------------------------ actions

  property int feedbackRow: -1
  property string feedbackText: ""
  property bool feedbackIsError: false

  function showFeedback(row, text, isError) {
    root.feedbackRow = row
    root.feedbackText = text
    root.feedbackIsError = isError === true
    feedbackTimer.restart()
  }

  Timer {
    id: feedbackTimer
    interval: 1800
    onTriggered: {
      root.feedbackRow = -1
      root.feedbackText = ""
    }
  }

  function notify(glyph, message) {
    Commons.Util.execArgv(["omarchy-notification-send", "--transient", "-g", glyph, "Keywink", message])
  }

  function shellApi() {
    return root.bar && root.bar.shell ? root.bar.shell : null
  }

  function openGuide() {
    root.close()
    var api = root.shellApi()
    if (!api || !api.summon(root.pluginId, "{}")) console.warn("keywink: cannot summon the Key Guide")
  }

  function toggleGuide() {
    if (root.configMissing) configFile.reload()
    root.close()
    var api = root.shellApi()
    if (!api) {
      console.warn("keywink: no shell to toggle the Key Guide")
      return
    }
    // Older shells without toggle() on the facade can still open the guide.
    var done = typeof api.toggle === "function" ? api.toggle(root.pluginId, "{}") : api.summon(root.pluginId, "{}")
    if (!done) console.warn("keywink: cannot toggle the Key Guide")
  }

  function editConfig() {
    if (root.creatingConfig) return
    if (!root.configMissing) {
      root.close()
      Commons.Util.execArgv(["omarchy-launch-editor", root.configPath])
      return
    }
    if (!root.starterPath) {
      root.showFeedback(1, strings.t("popup.feedback.createFailed"), true)
      return
    }
    // mkdir, then cp -nT, then open: argv only, no shell, and an existing
    // config is never replaced.
    root.creatingConfig = true
    root.startProcess(mkdirProcess)
  }

  function failCreate() {
    root.creatingConfig = false
    root.showFeedback(1, strings.t("popup.feedback.createFailed"), true)
  }

  function failCopy() {
    root.copyingBindings = false
    root.showFeedback(3, strings.t("popup.feedback.copyFailed"), true)
  }

  // A Process that cannot start stops running without `exited`. Each process
  // records whether it exited; once it stops, a missing exit is a failure.
  function startProcess(proc) {
    proc.exitSeen = false
    proc.running = true
  }

  function checkStopped(proc, fail) {
    Qt.callLater(function() {
      if (!proc.running && !proc.exitSeen) fail()
    })
  }

  Process {
    id: mkdirProcess
    property bool exitSeen: false
    command: ["mkdir", "-p", "--", root.configDir]
    onRunningChanged: if (!mkdirProcess.running) root.checkStopped(mkdirProcess, root.failCreate)
    onExited: function(exitCode) {
      mkdirProcess.exitSeen = true
      if (exitCode === 0) root.startProcess(createProcess)
      else root.failCreate()
    }
  }

  Process {
    id: createProcess
    property bool exitSeen: false
    // -T rejects a directory at the destination instead of copying into it.
    command: ["cp", "-nT", "--", root.starterPath, root.configPath]
    onRunningChanged: if (!createProcess.running) root.checkStopped(createProcess, root.failCreate)
    // cp -n exits non-zero on some coreutils versions when the target
    // exists, so success is whether the config loads now.
    onExited: {
      createProcess.exitSeen = true
      configFile.reload()
      configFile.waitForJob()
      if (root.configMissing || !configFile.loaded) {
        root.failCreate()
        return
      }
      root.creatingConfig = false
      var api = root.shellApi()
      if (api) api.summon(root.pluginId, "{\"action\":\"reload\"}")
      root.close()
      Commons.Util.execArgv(["omarchy-launch-editor", root.configPath])
    }
  }

  function reloadConfig() {
    configFile.reload()
    configFile.waitForJob()
    bindingsFile.reload()
    var api = root.shellApi()
    var sent = api ? api.summon(root.pluginId, "{\"action\":\"reload\"}") : false
    if (root.hasConfigError) root.showFeedback(2, strings.t("popup.feedback.configError"), true)
    else if (sent) root.showFeedback(2, strings.t("popup.feedback.reloaded"), false)
    else root.showFeedback(2, strings.t("popup.feedback.reloadFailed"), true)
  }

  function copyBindings() {
    if (root.copyingBindings) return
    snippetFile.reload()
    snippetFile.waitForJob()
    var text = snippetFile.loaded ? snippetFile.text() : ""
    if (!text) {
      root.showFeedback(3, strings.t("popup.feedback.snippetMissing"), true)
      return
    }
    root.copyingBindings = true
    wlCopyProcess.command = ["wl-copy", "--", text]
    root.startProcess(wlCopyProcess)
  }

  Process {
    id: wlCopyProcess
    property bool exitSeen: false
    onRunningChanged: if (!wlCopyProcess.running) root.checkStopped(wlCopyProcess, root.failCopy)
    onExited: function(exitCode) {
      wlCopyProcess.exitSeen = true
      if (exitCode !== 0) {
        root.failCopy()
        return
      }
      root.copyingBindings = false
      root.showFeedback(3, strings.t("popup.feedback.copied"), false)
      root.notify("\u{F018F}", strings.t("notify.bindingsCopied"))
    }
  }

  function openBindings() {
    root.close()
    Commons.Util.execArgv(["omarchy-launch-editor", root.bindingsPath])
  }

  function setupHyperKey() {
    root.close()
    Commons.Util.execArgv(Logic.buildHyperSetupArgv())
  }

  // ------------------------------------------------------------ bar icon

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    // md-apple_keyboard_command
    text: "\u{F0633}"
    centerFigures: false
    active: root.hasConfigError
    foreground: root.bar ? root.bar.barForeground : Commons.Color.foreground
    tooltipText: strings.t("bar.tooltip").arg(root.statusText)
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.RightButton) root.toggleGuide()
      else root.popupOpen = !root.popupOpen
    }
  }

  // ------------------------------------------------------------ setup card

  readonly property color cardText: Commons.Color.popups.text
  readonly property color mutedText: Commons.Util.alpha(Commons.Color.popups.text, 0.62)
  readonly property color statusColor: root.statusKind === "error" ? Commons.Color.urgent
    : root.statusKind === "custom" ? Commons.Color.accent : root.mutedText
  readonly property real innerRadius: Math.max(0, Math.min(Commons.Style.cornerRadius, Commons.Style.space(6)))

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen
    contentWidth: popup.fittedContentWidth(Commons.Style.space(300))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Commons.Style.space(10)

      // Header: the command name and a status badge.
      Item {
        width: parent.width
        height: Math.max(title.implicitHeight, badge.height)

        Text {
          id: title
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          textFormat: Text.PlainText
          text: "$ keywink"
          color: root.cardText
          font.family: Commons.Style.font.family
          font.pixelSize: Commons.Style.font.subtitle
          font.bold: true
        }

        Rectangle {
          id: badge
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          width: badgeText.implicitWidth + Commons.Style.space(12)
          height: badgeText.implicitHeight + Commons.Style.space(4)
          radius: Math.min(root.innerRadius, height / 2)
          color: Commons.Util.alpha(root.statusColor, 0.14)
          border.width: 1
          border.color: Commons.Util.alpha(root.statusColor, 0.5)

          Text {
            id: badgeText
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: root.statusKind === "error" ? strings.t("popup.badge.error")
              : root.statusKind === "custom" ? strings.t("popup.badge.custom") : strings.t("popup.badge.starter")
            color: root.statusKind === "error" ? root.cardText : root.statusColor
            font.family: Commons.Style.font.family
            font.pixelSize: Commons.Style.font.caption
          }
        }
      }

      // Setup status.
      Column {
        width: parent.width
        spacing: Commons.Style.space(4)

        StatusLine {
          width: parent.width
          // md-alert_circle_outline, md-check_circle_outline, md-information_outline
          glyph: root.statusKind === "error" ? "\u{F05D6}" : root.statusKind === "custom" ? "\u{F05E1}" : "\u{F02FD}"
          label: root.configLine
          tint: root.cardText
          glyphTint: root.statusColor
          // The guide shows the full error.
          clickable: root.statusKind === "error"
          onActivated: root.openGuide()
        }

        StatusLine {
          width: parent.width
          glyph: root.bindingsReady ? "\u{F05E1}" : "\u{F02FD}"
          label: root.bindingsReady ? strings.t("popup.bindings.ready") : strings.t("popup.bindings.missing")
          tint: root.cardText
          glyphTint: root.bindingsReady ? Commons.Color.accent : root.mutedText
        }
      }

      Rectangle {
        width: parent.width
        height: 1
        color: Commons.Util.alpha(Commons.Color.popups.text, 0.12)
      }

      // Actions.
      Column {
        width: parent.width
        spacing: Commons.Style.space(2)

        ActionRow {
          width: parent.width
          glyph: "\u{F030C}" // md-keyboard
          label: strings.t("popup.action.open")
          radius: root.innerRadius
          onActivated: root.openGuide()
        }

        ActionRow {
          width: parent.width
          // md-file_plus, md-file_document_edit_outline
          glyph: root.configMissing ? "\u{F0752}" : "\u{F0DC9}"
          label: root.configMissing ? strings.t("popup.action.create") : strings.t("popup.action.edit")
          hint: root.feedbackRow === 1 ? root.feedbackText : ""
          hintIsError: root.feedbackIsError
          busy: root.creatingConfig
          radius: root.innerRadius
          onActivated: root.editConfig()
        }

        ActionRow {
          width: parent.width
          glyph: "\u{F0453}" // md-reload
          label: strings.t("popup.action.reload")
          hint: root.feedbackRow === 2 ? root.feedbackText : ""
          hintIsError: root.feedbackIsError
          radius: root.innerRadius
          onActivated: root.reloadConfig()
        }

        ActionRow {
          width: parent.width
          glyph: "\u{F018F}" // md-content_copy
          label: strings.t("popup.action.copyBindings")
          hint: root.feedbackRow === 3 ? root.feedbackText : ""
          hintIsError: root.feedbackIsError
          busy: root.copyingBindings
          radius: root.innerRadius
          onActivated: root.copyBindings()
        }

        ActionRow {
          width: parent.width
          glyph: "\u{F022E}" // md-file_code
          label: strings.t("popup.action.openBindings")
          radius: root.innerRadius
          onActivated: root.openBindings()
        }

        ActionRow {
          width: parent.width
          glyph: "\u{F0633}" // md-apple_keyboard_command
          label: strings.t("popup.action.setupHyper")
          radius: root.innerRadius
          onActivated: root.setupHyperKey()
        }
      }

      Rectangle {
        width: parent.width
        height: 1
        color: Commons.Util.alpha(Commons.Color.popups.text, 0.12)
      }

      Text {
        width: parent.width
        textFormat: Text.PlainText
        text: root.hintsLine
        color: root.mutedText
        font.family: Commons.Style.font.family
        font.pixelSize: Commons.Style.font.caption
        elide: Text.ElideRight
        horizontalAlignment: Text.AlignHCenter
      }
    }
  }

  // ------------------------------------------------------------ parts

  // One status line: a small glyph and text that wraps up to three lines,
  // so a config error stays readable. Its inset and glyph slot match
  // ActionRow, so status and action icons share one column.
  component StatusLine: Item {
    id: line

    property string glyph: ""
    property string label: ""
    property color tint: Commons.Color.popups.text
    property color glyphTint: Commons.Color.popups.text
    property bool clickable: false

    signal activated()

    implicitHeight: Math.max(lineGlyph.implicitHeight, lineText.implicitHeight)

    Text {
      id: lineGlyph
      anchors.left: parent.left
      anchors.leftMargin: Commons.Style.spacing.controlPaddingX
      anchors.top: parent.top
      width: Commons.Style.space(20)
      textFormat: Text.PlainText
      text: line.glyph
      color: line.glyphTint
      font.family: Commons.Style.font.family
      font.pixelSize: Commons.Style.font.body
    }

    Text {
      id: lineText
      anchors.left: lineGlyph.right
      anchors.leftMargin: Commons.Style.space(4)
      anchors.right: parent.right
      anchors.rightMargin: Commons.Style.spacing.controlPaddingX
      anchors.top: parent.top
      textFormat: Text.PlainText
      text: line.label
      color: line.tint
      font.family: Commons.Style.font.menuFamily
      font.pixelSize: Commons.Style.font.body
      wrapMode: Text.Wrap
      maximumLineCount: 3
      elide: Text.ElideRight
    }

    MouseArea {
      anchors.fill: parent
      enabled: line.clickable
      cursorShape: line.clickable ? Qt.PointingHandCursor : Qt.ArrowCursor
      onClicked: line.activated()
    }
  }

  // A full-width button: glyph, label, and brief feedback on the right.
  component ActionRow: Item {
    id: row

    property string glyph: ""
    property string label: ""
    property string hint: ""
    property bool hintIsError: false
    property bool busy: false
    property real radius: 0
    readonly property bool hovered: rowMouse.containsMouse

    signal activated()

    implicitHeight: Commons.Style.spacing.popupRowHeight
    opacity: row.busy ? 0.6 : 1

    Rectangle {
      anchors.fill: parent
      radius: row.radius
      color: row.hovered ? Commons.Style.hoverFill : "transparent"

      Behavior on color {
        ColorAnimation { duration: Commons.Style.duration(120); easing.type: Easing.OutCubic }
      }
    }

    Text {
      id: rowGlyph
      anchors.left: parent.left
      anchors.leftMargin: Commons.Style.spacing.controlPaddingX
      anchors.verticalCenter: parent.verticalCenter
      width: Commons.Style.space(20)
      textFormat: Text.PlainText
      text: row.glyph
      color: Commons.Color.popups.text
      font.family: Commons.Style.font.family
      font.pixelSize: Commons.Style.font.subtitle
    }

    Text {
      anchors.left: rowGlyph.right
      anchors.leftMargin: Commons.Style.space(4)
      anchors.right: rowHint.left
      anchors.rightMargin: rowHint.text !== "" ? Commons.Style.space(8) : 0
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: row.label
      color: Commons.Color.popups.text
      font.family: Commons.Style.font.menuFamily
      font.pixelSize: Commons.Style.font.body
      elide: Text.ElideRight
    }

    // Feedback only; capped so a long message never crowds the label.
    Text {
      id: rowHint
      anchors.right: parent.right
      anchors.rightMargin: Commons.Style.spacing.controlPaddingX
      anchors.verticalCenter: parent.verticalCenter
      width: Math.min(implicitWidth, Math.round(row.width * 0.42))
      textFormat: Text.PlainText
      text: row.hint
      color: row.hintIsError ? Commons.Color.urgent : Commons.Color.accent
      font.family: Commons.Style.font.menuFamily
      font.pixelSize: Commons.Style.font.caption
      elide: Text.ElideRight
      horizontalAlignment: Text.AlignRight
    }

    MouseArea {
      id: rowMouse
      anchors.fill: parent
      hoverEnabled: true
      enabled: !row.busy
      cursorShape: Qt.PointingHandCursor
      onClicked: row.activated()
    }
  }
}
