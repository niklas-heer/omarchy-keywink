pragma ComponentBehavior: Bound
import QtQuick
import qs.Commons as Commons
import qs.Ui

// The Key Guide card: header with path and key trail, one row per key, and
// a footer for hints, feedback, and config errors. It only draws what it is
// given and reports pointer input through signals, so Overlay.qml drives it
// live and a preview harness can render it offscreen with fixed data.
//
// Every Text sets textFormat: Text.PlainText because labels come from the
// user's config file.
BorderSurface {
  id: card

  // ------------------------------------------------------------ content

  // Row view models from KeywinkLogic.buildRows().
  property var rows: []
  // Labels of the groups between the root and the current group.
  property var crumbs: []
  // Right-hand key trail such as "✦ S › r".
  property string trail: ""
  property bool nested: crumbs.length > 0
  property int selectedIndex: -1
  property string footerText: ""
  property string footerDetail: ""
  // "hint", "ok", or "error".
  property string footerKind: "hint"
  // Shown at the footer's end while the rows scroll, such as "14 keys".
  property string countText: ""
  property string promptText: "keywink"
  property string emptyText: ""
  property bool shown: true

  // Room the card may use, normally its window's size.
  property real availableWidth: Commons.Style.space(480)
  property real availableHeight: Commons.Style.space(640)

  // ------------------------------------------------------------ theme tokens

  property color background: Commons.Color.menu.background
  property color foreground: Commons.Color.menu.text
  property color borderColor: Commons.Color.menu.border
  property color accent: Commons.Color.accent
  property color selectedBackground: Commons.Color.menu.selectedBackground
  property color selectedText: Commons.Color.menu.selectedText
  property color errorColor: Commons.Color.urgent
  property color mutedText: Commons.Util.alpha(foreground, 0.68)
  property color faintText: Commons.Util.alpha(foreground, 0.55)
  property color dividerColor: Commons.Util.alpha(borderColor, 0.25)
  property color keycapFill: Commons.Util.alpha(foreground, 0.10)
  property string fontFamily: Commons.Style.font.menuFamily
  property string monoFamily: Commons.Style.font.family
  property int labelSize: Commons.Style.font.title
  property int headerSize: Commons.Style.font.subtitle
  property int keySize: Commons.Style.font.subtitle
  property int smallSize: Commons.Style.font.bodySmall
  property int captionSize: Commons.Style.font.caption
  property int emojiSize: Commons.Style.font.title + 4
  property bool rightToLeft: Commons.I18n.rightToLeft

  // ------------------------------------------------------------ metrics

  // Follows Hyprland's rounding, so a sharp theme gets a sharp card.
  property real cardRadius: Commons.Style.cornerRadius
  property int maxVisibleRows: 10
  property int headerHeight: Commons.Style.space(38)
  property int rowHeight: Commons.Style.space(38)
  property int rowSpacing: Commons.Style.space(2)
  property int sectionGap: Commons.Style.space(5)
  // One gutter for header, rows, and footer, so their edges line up.
  property int gutterStart: Commons.Style.space(6)
  property int gutterEnd: Commons.Style.space(8)
  property real maxCardHeight: availableHeight - Commons.Style.space(40)

  readonly property real innerRadius: Math.max(0, Math.min(cardRadius - Commons.Style.space(3), Commons.Style.space(7)))
  readonly property real keycapRadius: Math.min(innerRadius, Commons.Style.space(6))
  readonly property int naturalRows: Math.max(1, Math.min(rows.length, maxVisibleRows))
  readonly property real naturalListHeight: naturalRows * rowHeight + (naturalRows - 1) * rowSpacing
  // Header and footer get their room first; the rows take what is left.
  readonly property real chromeHeight: contentTopInset + headerHeight + 1 + sectionGap * 2 + 1 + footer.height + contentBottomInset
  readonly property real listHeight: Math.max(rowHeight, Math.min(naturalListHeight, maxCardHeight - chromeHeight))
  readonly property bool overflowing: list.contentHeight > list.height + 0.5

  signal rowActivated(int index)
  signal rowHovered(int index)
  signal backRequested()

  // Call after keyboard navigation or a level change so a resting pointer
  // does not steal the selection when rows move under it.
  function resetPointer() {
    pointerGate.reset()
  }

  color: background
  borderSpec: Commons.Border.surfaceSpec("menu", "border", card.borderColor, Math.max(1, Commons.Style.space(2)))
  radius: cardRadius
  padding: Commons.Style.space(8)

  width: Math.min(Commons.Style.space(440), availableWidth - Commons.Style.space(40))
  height: chromeHeight + listHeight

  // The guide opens and closes at once; only a change of group eases the
  // height so rows do not jump.
  Behavior on height {
    enabled: card.shown
    NumberAnimation { duration: Commons.Style.duration(140); easing.type: Easing.OutCubic }
  }

  onSelectedIndexChanged: {
    if (selectedIndex >= 0 && selectedIndex < rows.length) list.positionViewAtIndex(selectedIndex, ListView.Contain)
  }
  onRowsChanged: list.positionViewAtBeginning()

  PointerMoveGate {
    id: pointerGate
    referenceItem: card
  }

  // Clicks on the card's own surface must not reach the dismissing scrim.
  MouseArea {
    anchors.fill: parent
    onClicked: {}
  }

  Column {
    id: content
    x: card.contentLeftInset
    y: card.contentTopInset
    width: card.width - card.contentLeftInset - card.contentRightInset
    height: card.height - card.contentTopInset - card.contentBottomInset
    clip: true
    spacing: 0

    // ---------------------------------------------------------- header
    Item {
      id: header
      width: parent.width
      height: card.headerHeight

      Rectangle {
        id: backButton
        visible: card.nested
        anchors.left: parent.left
        anchors.leftMargin: card.gutterStart - Commons.Style.space(4)
        anchors.verticalCenter: parent.verticalCenter
        width: visible ? Commons.Style.space(22) : 0
        height: Commons.Style.space(22)
        radius: Math.min(card.keycapRadius, height / 2)
        color: backMouse.containsMouse ? card.selectedBackground : "transparent"

        Text {
          anchors.centerIn: parent
          textFormat: Text.PlainText
          text: card.rightToLeft ? "›" : "‹"
          color: backMouse.containsMouse ? card.selectedText : card.mutedText
          font.family: card.fontFamily
          font.pixelSize: card.labelSize + 3
        }

        MouseArea {
          id: backMouse
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: card.backRequested()
        }
      }

      Row {
        id: prompt
        anchors.left: card.nested ? backButton.right : parent.left
        anchors.leftMargin: card.nested ? Commons.Style.space(4) : card.gutterStart
        anchors.verticalCenter: parent.verticalCenter
        spacing: Commons.Style.space(6)

        Text {
          textFormat: Text.PlainText
          text: "$"
          color: card.accent
          font.family: card.monoFamily
          font.pixelSize: card.headerSize
          font.weight: Font.DemiBold
        }

        Text {
          textFormat: Text.PlainText
          text: card.promptText
          color: card.mutedText
          font.family: card.monoFamily
          font.pixelSize: card.headerSize
        }
      }

      Text {
        id: pathText
        anchors.left: prompt.right
        anchors.leftMargin: Commons.Style.space(6)
        anchors.right: trailText.left
        anchors.rightMargin: Commons.Style.space(10)
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: card.crumbs.length > 0 ? "/ " + card.crumbs.join(" / ") : ""
        color: card.foreground
        elide: Text.ElideLeft
        maximumLineCount: 1
        font.family: card.fontFamily
        font.pixelSize: card.headerSize
        font.weight: Font.DemiBold
      }

      // The keys that led here. Isolated left-to-right so key glyphs keep
      // their order in a right-to-left layout, and capped so a deep path
      // never crowds the breadcrumb.
      Text {
        id: trailText
        anchors.right: parent.right
        anchors.rightMargin: card.gutterEnd
        anchors.verticalCenter: parent.verticalCenter
        width: card.trail === "" ? 0 : Math.min(implicitWidth, header.width * 0.4)
        horizontalAlignment: Text.AlignRight
        textFormat: Text.PlainText
        text: card.trail === "" ? "" : "⁦" + card.trail + "⁩"
        color: card.mutedText
        elide: Text.ElideLeft
        maximumLineCount: 1
        font.family: card.monoFamily
        font.pixelSize: card.smallSize
      }
    }

    Rectangle {
      width: parent.width
      height: 1
      color: card.dividerColor
    }

    Item { width: 1; height: card.sectionGap }

    // ---------------------------------------------------------- rows
    Item {
      width: parent.width
      height: card.listHeight

      ListView {
        id: list
        anchors.fill: parent
        model: card.rows
        spacing: card.rowSpacing
        clip: true
        interactive: card.overflowing
        boundsBehavior: Flickable.StopAtBounds
        highlightFollowsCurrentItem: false

        delegate: Rectangle {
          id: row
          required property var modelData
          required property int index
          readonly property bool highlighted: index === card.selectedIndex
          readonly property color inkColor: highlighted ? card.selectedText : card.foreground

          width: ListView.view.width
          height: card.rowHeight
          radius: card.innerRadius
          color: highlighted ? card.selectedBackground : "transparent"
          opacity: modelData.disabled ? 0.45 : 1

          Rectangle {
            id: keycap
            anchors.left: parent.left
            anchors.leftMargin: card.gutterStart
            anchors.verticalCenter: parent.verticalCenter
            width: Math.max(Commons.Style.space(26), keyText.implicitWidth + Commons.Style.space(12))
            height: Commons.Style.space(24)
            radius: card.keycapRadius
            color: row.highlighted ? card.accent : card.keycapFill

            Text {
              id: keyText
              anchors.centerIn: parent
              textFormat: Text.PlainText
              text: row.modelData.keyGlyph
              color: row.highlighted ? card.background : card.foreground
              font.family: card.monoFamily
              font.pixelSize: card.keySize
              font.weight: Font.Bold
            }
          }

          Item {
            id: iconSlot
            anchors.left: keycap.right
            anchors.leftMargin: Commons.Style.space(12)
            anchors.verticalCenter: parent.verticalCenter
            width: Commons.Style.space(20)
            height: Commons.Style.space(20)

            // Nerd Font glyphs differ in size; fit each to the same ink box.
            OpticalGlyph {
              anchors.fill: parent
              visible: !row.modelData.iconIsEmoji
              text: row.modelData.iconIsEmoji ? "" : row.modelData.icon
              fontFamily: card.monoFamily
              fontSize: card.labelSize
              paintedSize: Commons.Style.space(16)
              color: row.inkColor
            }

            Text {
              anchors.centerIn: parent
              visible: row.modelData.iconIsEmoji
              textFormat: Text.PlainText
              text: row.modelData.iconIsEmoji ? row.modelData.icon : ""
              font.family: card.fontFamily
              font.pixelSize: card.emojiSize
            }
          }

          Text {
            id: labelText
            anchors.left: iconSlot.right
            anchors.leftMargin: Commons.Style.space(12)
            anchors.right: rightCluster.left
            anchors.rightMargin: Commons.Style.space(8)
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: row.modelData.label
            color: row.inkColor
            elide: Text.ElideRight
            maximumLineCount: 1
            font.family: card.fontFamily
            font.pixelSize: card.labelSize
            font.weight: Font.DemiBold
          }

          Row {
            id: rightCluster
            anchors.right: parent.right
            anchors.rightMargin: card.gutterEnd
            anchors.verticalCenter: parent.verticalCenter
            spacing: Commons.Style.space(8)

            Text {
              visible: row.modelData.hint !== ""
              anchors.verticalCenter: parent.verticalCenter
              textFormat: Text.PlainText
              text: row.modelData.hint
              color: card.mutedText
              font.family: card.monoFamily
              font.pixelSize: card.smallSize
            }

            Text {
              visible: row.modelData.isGroup
              anchors.verticalCenter: parent.verticalCenter
              textFormat: Text.PlainText
              text: card.rightToLeft ? "‹" : "›"
              color: row.highlighted ? card.selectedText : card.mutedText
              font.family: card.fontFamily
              font.pixelSize: card.labelSize + 3
            }
          }

          MouseArea {
            id: rowMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onPositionChanged: function(mouse) {
              if (pointerGate.moved(rowMouse, mouse)) card.rowHovered(row.index)
            }
            onClicked: card.rowActivated(row.index)
          }
        }
      }

      // Fades at a scrolling edge say that more rows wait beyond it.
      Rectangle {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        height: Commons.Style.space(18)
        visible: card.overflowing && !list.atYBeginning
        gradient: Gradient {
          GradientStop { position: 0; color: card.background }
          GradientStop { position: 1; color: Commons.Util.alpha(card.background, 0) }
        }
      }

      Rectangle {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: Commons.Style.space(18)
        visible: card.overflowing && !list.atYEnd
        gradient: Gradient {
          GradientStop { position: 0; color: Commons.Util.alpha(card.background, 0) }
          GradientStop { position: 1; color: card.background }
        }
      }

      Text {
        anchors.centerIn: parent
        visible: card.rows.length === 0
        width: parent.width - Commons.Style.space(16)
        horizontalAlignment: Text.AlignHCenter
        textFormat: Text.PlainText
        text: card.emptyText
        color: card.faintText
        elide: Text.ElideRight
        font.family: card.fontFamily
        font.pixelSize: card.headerSize
      }
    }

    Item { width: 1; height: card.sectionGap }

    Rectangle {
      width: parent.width
      height: 1
      color: card.dividerColor
    }

    // ---------------------------------------------------------- footer
    Item {
      id: footer
      width: parent.width
      height: Math.max(Commons.Style.space(30), footerColumn.implicitHeight + Commons.Style.space(10))

      Column {
        id: footerColumn
        anchors.left: parent.left
        anchors.right: countLabel.visible ? countLabel.left : parent.right
        anchors.leftMargin: card.gutterStart
        anchors.rightMargin: countLabel.visible ? Commons.Style.space(10) : card.gutterEnd
        anchors.verticalCenter: parent.verticalCenter
        spacing: Commons.Style.space(2)

        Text {
          width: parent.width
          textFormat: Text.PlainText
          text: card.footerText
          color: card.footerKind === "error" ? card.errorColor
            : (card.footerKind === "ok" ? card.accent : card.mutedText)
          wrapMode: card.footerKind === "error" ? Text.Wrap : Text.NoWrap
          maximumLineCount: card.footerKind === "error" ? 3 : 1
          elide: Text.ElideRight
          font.family: card.fontFamily
          font.pixelSize: card.smallSize
        }

        Text {
          width: parent.width
          visible: card.footerDetail !== ""
          textFormat: Text.PlainText
          text: card.footerDetail
          color: card.faintText
          elide: Text.ElideMiddle
          maximumLineCount: 1
          font.family: card.fontFamily
          font.pixelSize: card.captionSize
        }
      }

      Text {
        id: countLabel
        visible: card.overflowing && card.countText !== ""
        anchors.right: parent.right
        anchors.rightMargin: card.gutterEnd
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: card.countText
        color: card.faintText
        font.family: card.monoFamily
        font.pixelSize: card.captionSize
      }
    }
  }
}
