// Unit tests for KeywinkLogic.js. Run with: node --test test/*.test.mjs
//
// The module is a QML JavaScript library, so it is loaded into a fresh vm
// context with its `.pragma library` line removed.

import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import vm from "node:vm"

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, "..")

function loadLogic(prepare = "") {
  const source = readFileSync(join(repo, "KeywinkLogic.js"), "utf8")
  assert.match(source, /^\.pragma library\n/, "QML library pragma stays on the first line")
  const context = vm.createContext({})
  if (prepare) vm.runInContext(prepare, context)
  vm.runInContext(source.replace(/^\.pragma library\n/, ""), context, { filename: "KeywinkLogic.js" })
  return context
}

const Logic = loadLogic()
const HOME = "/home/tester"
// Objects from the vm context have their own prototypes; compare via JSON.
const plain = (value) => JSON.parse(JSON.stringify(value))

function config(actions, extra = {}) {
  return JSON.stringify({ type: "group", actions, ...extra })
}

function parseOk(actions) {
  const result = Logic.parseConfig(config(actions))
  assert.equal(result.ok, true, result.error)
  return result
}

describe("parseConfig", () => {
  test("accepts a Keywink configuration and keeps its structure", () => {
    const result = parseOk([
      { key: "t", type: "application", value: "xdg-terminal-exec" },
      { key: "o", type: "group", label: "Open", actions: [
        { key: "u", type: "url", value: "https://example.com", label: "Example" }
      ] }
    ])
    assert.equal(result.isStarter, false)
    assert.deepEqual(plain(result.warnings), [])
    assert.equal(result.root.actions.length, 2)
    assert.equal(result.root.actions[1].actions[0].value, "https://example.com")
  })

  test("reports malformed JSON as plain text without throwing", () => {
    const result = Logic.parseConfig('{"type": "group", "actions": [ { "key": "a", }')
    assert.equal(result.ok, false)
    assert.equal(result.root, null)
    assert.match(result.error, /^Invalid JSON in config\.json: /)
    assert.ok(result.error.length <= Logic.LIMITS.maxErrorChars)
  })

  test("turns QML's opaque JSON error into a pointer at jq", () => {
    const qml = Logic.formatJsonError({ message: "JSON.parse: Parse error" }, "~/.config/keywink/config.json")
    assert.equal(qml, "Invalid JSON in config.json (check with: jq . ~/.config/keywink/config.json)")
    assert.match(Logic.formatJsonError(new SyntaxError("Parse error"), "/x/config.json"), /jq \. \/x\/config\.json\)$/)
    assert.match(Logic.formatJsonError(null), /jq \. ~\/\.config\/keywink\/config\.json/)
    assert.equal(Logic.formatJsonError({ message: "Unexpected token } at line 3" }), "Invalid JSON in config.json: Unexpected token } at line 3")
    assert.equal(Logic.formatJsonError({ get message() { throw new Error("boom") } }), "Invalid JSON in config.json (check with: jq . ~/.config/keywink/config.json)")
  })

  test("survives values whose toString is missing or hostile", () => {
    const result = Logic.parseConfig('{"type":"group","actions":[{"key":"a","type":{"toString":null}},{"key":"b","type":{"valueOf":null,"toString":null}},{"key":"c","type":["x"]},{"key":"d","type":"command","value":"ok"}]}')
    assert.equal(result.ok, true)
    assert.deepEqual(plain(result.root.actions.map((item) => item.key)), ["d"])
    assert.deepEqual(plain(result.warnings), [
      'Skipped "a": unknown type "object".',
      'Skipped "b": unknown type "object".',
      'Skipped "c": unknown type "array".'
    ])
    assert.match(Logic.parseConfig('{"type":{"toString":null},"actions":[]}').error, /root "type"/)
    const hostile = Logic.resolvePath(result.root, [{ toString: null }])
    assert.equal(hostile.ok, false)
    assert.equal(hostile.missingKey, "object")
  })

  test("rejects empty, non-object, and wrong-root input with clear errors", () => {
    assert.match(Logic.parseConfig("").error, /empty/)
    assert.match(Logic.parseConfig("   \n").error, /empty/)
    assert.match(Logic.parseConfig("[]").error, /JSON object/)
    assert.match(Logic.parseConfig("42").error, /JSON object/)
    assert.match(Logic.parseConfig('{"type":"url","actions":[]}').error, /root "type"/)
    assert.match(Logic.parseConfig('{"type":"group"}').error, /actions/)
    assert.equal(Logic.parseConfig(null).ok, false)
  })

  test("strips a UTF-8 byte order mark", () => {
    const result = Logic.parseConfig("﻿" + config([{ key: "a", type: "command", value: "true" }]))
    assert.equal(result.ok, true)
  })

  test("refuses oversized files", () => {
    const big = config([{ key: "a", type: "command", value: "true" }]) + " ".repeat(Logic.LIMITS.maxConfigBytes)
    const result = Logic.parseConfig(big)
    assert.equal(result.ok, false)
    assert.match(result.error, /larger than 256 KiB/)
  })

  test("measures the size cap in UTF-8 bytes, not UTF-16 units", () => {
    assert.equal(Logic.utf8ByteLength("a"), 1)
    assert.equal(Logic.utf8ByteLength("é"), 2)
    assert.equal(Logic.utf8ByteLength("✦"), 3)
    assert.equal(Logic.utf8ByteLength("😀"), 4)
    assert.equal(Logic.utf8ByteLength("\uD800"), 3)
    assert.equal(Logic.utf8ByteLength(null), 0)
    for (const sample of ["plain", "Grüße ✦ 📸 \u{F0100}", "日本語"]) {
      assert.equal(Logic.utf8ByteLength(sample), Buffer.byteLength(sample, "utf8"), sample)
    }

    // 100,000 three-byte characters are 300,000 bytes but only 100,000
    // UTF-16 units: under a character cap, over the byte cap.
    const wide = config([{ key: "a", type: "command", value: "true", label: "x" }], { note: "✦".repeat(100000) })
    assert.ok(wide.length < Logic.LIMITS.maxConfigBytes)
    assert.match(Logic.parseConfig(wide).error, /larger than/)

    const fits = config([{ key: "a", type: "command", value: "true" }], { note: "✦".repeat(80000) })
    assert.ok(Buffer.byteLength(fits, "utf8") <= Logic.LIMITS.maxConfigBytes)
    assert.equal(Logic.parseConfig(fits).ok, true)
  })

  test("skips duplicate keys in a group and keeps the first", () => {
    const result = parseOk([
      { key: "a", type: "command", value: "first" },
      { key: "a", type: "command", value: "second" },
      { key: "A", type: "command", value: "upper is distinct" }
    ])
    assert.deepEqual(plain(result.root.actions.map((item) => item.value)), ["first", "upper is distinct"])
    assert.equal(result.warnings.length, 1)
    assert.match(result.warnings[0], /already used/)
  })

  test("treats the same key in different groups as fine", () => {
    const result = parseOk([
      { key: "a", type: "group", actions: [{ key: "a", type: "command", value: "x" }] },
      { key: "b", type: "group", actions: [{ key: "a", type: "command", value: "y" }] }
    ])
    assert.deepEqual(plain(result.warnings), [])
  })

  test("skips invalid entries with warnings instead of failing", () => {
    const result = parseOk([
      "not an object",
      null,
      { key: "a", type: "teleport", value: "x" },
      { key: "toolong", type: "command", value: "x" },
      { type: "command", value: "x" },
      { key: "b", type: "command" },
      { key: "c", type: "command", value: "   " },
      { key: "d", type: "group" },
      { key: "escape", type: "command", value: "x" },
      { key: "⌫", type: "command", value: "x" },
      { key: "ok", type: "command", value: "x" },
      { key: "e", type: "command", value: "kept" }
    ])
    assert.deepEqual(plain(result.root.actions.map((item) => item.key)), ["e"])
    assert.equal(result.warnings.length, 11)
  })

  test("infers a group from an actions array when type is missing", () => {
    const result = parseOk([{ key: "g", actions: [{ key: "a", type: "command", value: "x" }] }])
    assert.equal(result.root.actions[0].type, "group")
  })

  test("normalizes Keywink key names and glyphs", () => {
    const result = parseOk([
      { key: "Space", type: "command", value: "1" },
      { key: "return", type: "command", value: "2" },
      { key: "⇥", type: "command", value: "3" },
      { key: "F5", type: "command", value: "4" },
      { key: "up", type: "command", value: "5" }
    ])
    assert.deepEqual(plain(result.root.actions.map((item) => item.key)), ["space", "enter", "tab", "f5", "up"])
  })

  test("limits nesting depth", () => {
    let group = { key: "z", type: "command", value: "deepest" }
    for (let i = 0; i < Logic.LIMITS.maxDepth + 2; i++) group = { key: "g", type: "group", actions: [group] }
    const result = parseOk([group])
    let depth = 0
    let node = result.root
    while (node.actions && node.actions.length) {
      node = node.actions[0]
      if (node.type === "group") depth++
    }
    assert.equal(depth, Logic.LIMITS.maxDepth)
    assert.ok(result.warnings.some((warning) => /nest deeper/.test(warning)))
  })

  test("survives absurdly deep JSON nesting", () => {
    let group = { key: "z", type: "command", value: "x" }
    for (let i = 0; i < 2000; i++) group = { key: "g", type: "group", actions: [group] }
    const result = Logic.parseConfig(config([group]))
    assert.equal(result.ok, true)
  })

  test("caps items per group and in total", () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ key: String.fromCodePoint(0x4E00 + i), type: "command", value: "x" }))
    const result = parseOk(many)
    assert.equal(result.root.actions.length, Logic.LIMITS.maxItemsPerGroup)
    assert.ok(result.warnings.some((warning) => /first 100/.test(warning)))

    const groups = Array.from({ length: 30 }, (_, g) => ({
      key: String.fromCodePoint(0x4E00 + g), type: "group",
      actions: Array.from({ length: 100 }, (_, i) => ({ key: String.fromCodePoint(0x5000 + i), type: "command", value: "x" }))
    }))
    const total = parseOk(groups)
    let count = 0
    const walk = (node) => { for (const item of node.actions) { count++; if (item.actions) walk(item) } }
    walk(total.root)
    assert.ok(count <= Logic.LIMITS.maxTotalItems)
    assert.ok(total.warnings.some((warning) => /in total/.test(warning)))
  })

  test("bounds label, hint, and value lengths", () => {
    const result = parseOk([
      { key: "a", type: "command", value: "x", label: "L".repeat(500), shortcutHint: "H".repeat(100) },
      { key: "b", type: "command", value: "y".repeat(Logic.LIMITS.maxValueChars + 1) }
    ])
    assert.equal(result.root.actions.length, 1)
    assert.ok([...result.root.actions[0].label].length <= Logic.LIMITS.maxLabelChars)
    assert.ok([...result.root.actions[0].shortcutHint].length <= Logic.LIMITS.maxHintChars)
    assert.ok(result.warnings.some((warning) => /longer than/.test(warning)))
  })

  test("flattens control characters in labels to one line", () => {
    const result = parseOk([{ key: "a", type: "command", value: "x", label: "two\nlines\u0007\tand more" }])
    assert.equal(result.root.actions[0].label, "two lines and more")
  })

  test("caps the number of warnings", () => {
    const bad = Array.from({ length: 90 }, () => ({ key: "a", type: "nope" }))
    const result = parseOk(bad)
    assert.equal(result.warnings.length, Logic.LIMITS.maxWarnings)
  })

  test("marks shortcut actions as unsupported but keeps them visible", () => {
    const result = parseOk([{ key: "s", type: "shortcut", value: "ctrl+shift+t" }])
    assert.equal(result.root.actions[0].unsupported, true)
    assert.equal(Logic.buildRows(result.root)[0].disabled, true)
  })
})

describe("starter config", () => {
  test("is valid, warning-free, and flagged as starter", () => {
    const result = Logic.starterConfig()
    assert.equal(result.ok, true)
    assert.equal(result.isStarter, true)
    assert.deepEqual(plain(result.warnings), [])
    assert.deepEqual(plain(result.root.actions.map((item) => item.key)), ["g", "s", "x", "w"])
  })

  test("matches examples/config.json", () => {
    const example = JSON.parse(readFileSync(join(repo, "examples", "config.json"), "utf8"))
    assert.deepEqual(example, plain(Logic.defaultConfig()))
  })

  test("capture group offers region, window, full screen, and OCR", () => {
    const capture = Logic.findItem(Logic.starterConfig().root, "s")
    const exec = (key) => plain(Logic.buildActionExec(Logic.findItem(capture, key), HOME).argv)
    assert.deepEqual(exec("c"), ["omarchy", "capture", "screenshot", "region"])
    assert.deepEqual(exec("w"), ["omarchy", "capture", "screenshot", "windows"])
    assert.deepEqual(exec("f"), ["omarchy", "capture", "screenshot", "fullscreen"])
    assert.deepEqual(exec("t"), ["omarchy", "capture", "text"])
  })

  test("every starter action builds a runnable exec", () => {
    const walk = (group) => {
      for (const item of group.actions) {
        if (item.type === "group") walk(item)
        else assert.notEqual(Logic.buildActionExec(item, HOME).kind, "none", item.label)
      }
    }
    walk(Logic.starterConfig().root)
  })
})

describe("keys", () => {
  const Qt = { Escape: 0x01000000, Tab: 0x01000001, Backspace: 0x01000003, Return: 0x01000004, Enter: 0x01000005, Up: 0x01000013, Down: 0x01000015, F1: 0x01000030, Shift: 0x01000020, A: 0x41, Space: 0x20 }
  const ctrl = 0x04000000

  test("normalizes key events", () => {
    assert.equal(Logic.normalizeKey({ key: Qt.A, text: "a", modifiers: 0 }), "a")
    assert.equal(Logic.normalizeKey({ key: Qt.A, text: "A", modifiers: 0x02000000 }), "A")
    assert.equal(Logic.normalizeKey({ key: Qt.Space, text: " ", modifiers: 0 }), "space")
    assert.equal(Logic.normalizeKey({ key: Qt.Return, text: "\r", modifiers: 0 }), "enter")
    assert.equal(Logic.normalizeKey({ key: Qt.Enter, text: "\r", modifiers: 0 }), "enter")
    assert.equal(Logic.normalizeKey({ key: Qt.Tab, text: "\t", modifiers: 0 }), "tab")
    assert.equal(Logic.normalizeKey({ key: Qt.Up, text: "", modifiers: 0 }), "up")
    assert.equal(Logic.normalizeKey({ key: Qt.Down, text: "", modifiers: 0 }), "down")
    assert.equal(Logic.normalizeKey({ key: Qt.F1 + 4, text: "", modifiers: 0 }), "f5")
    assert.equal(Logic.normalizeKey({ key: Qt.Escape, text: "\u001b", modifiers: 0 }), "escape")
    assert.equal(Logic.normalizeKey({ key: Qt.Backspace, text: "\b", modifiers: 0 }), "backspace")
  })

  test("ignores bare modifiers and chords on non-character keys", () => {
    assert.equal(Logic.normalizeKey({ key: Qt.Shift, text: "", modifiers: 0x02000000 }), "")
    assert.equal(Logic.normalizeKey({ key: Qt.Up, text: "", modifiers: ctrl }), "")
    assert.equal(Logic.normalizeKey({ key: Qt.Return, text: "\r", modifiers: ctrl }), "")
    assert.equal(Logic.normalizeKey({ key: Qt.F1, text: "", modifiers: ctrl }), "")
    assert.equal(Logic.normalizeKey({ key: Qt.Escape, text: "", modifiers: ctrl }), "escape")
    assert.equal(Logic.normalizeKey(null), "")
    assert.equal(Logic.normalizeKey({}), "")
  })

  test("reads letters and digits through a late Hyper release", () => {
    const hyper = ctrl | 0x08000000 | 0x10000000 | 0x02000000
    assert.equal(Logic.normalizeKey({ key: Qt.A, text: "\u0001", modifiers: ctrl }), "a")
    assert.equal(Logic.normalizeKey({ key: 0x53, text: "", modifiers: hyper }), "s")
    assert.equal(Logic.normalizeKey({ key: 0x5A, text: "", modifiers: hyper }), "z")
    assert.equal(Logic.normalizeKey({ key: 0x30, text: "", modifiers: hyper }), "0")
    assert.equal(Logic.normalizeKey({ key: 0x39, text: "", modifiers: 0x10000000 }), "9")
    assert.equal(Logic.normalizeKey({ key: 0x2E, text: ".", modifiers: hyper }), "")
    // Without Ctrl, Alt, or Super the text decides, so Shift still means upper case.
    assert.equal(Logic.normalizeKey({ key: Qt.A, text: "A", modifiers: 0x02000000 }), "A")
  })

  test("normalizes config key strings", () => {
    assert.equal(Logic.normalizeKey("a"), "a")
    assert.equal(Logic.normalizeKey(" "), "space")
    assert.equal(Logic.normalizeKey("Return"), "enter")
    assert.equal(Logic.normalizeKey("↓"), "down")
    assert.equal(Logic.normalizeKey("ab"), "")
    assert.equal(Logic.normalizeKey(""), "")
    assert.equal(Logic.normalizeKey(7), "")
  })

  test("renders key glyphs", () => {
    assert.equal(Logic.displayKeyGlyph("a"), "a")
    assert.equal(Logic.displayKeyGlyph("space"), "␣")
    assert.equal(Logic.displayKeyGlyph("enter"), "↵")
    assert.equal(Logic.displayKeyGlyph("return"), "↵")
    assert.equal(Logic.displayKeyGlyph("tab"), "⇥")
    assert.equal(Logic.displayKeyGlyph("left"), "←")
    assert.equal(Logic.displayKeyGlyph("f12"), "F12")
    assert.equal(Logic.displayKeyGlyph("nonsense"), "")
  })
})

describe("keyIntent", () => {
  const group = parseOk([
    { key: "s", type: "group", label: "Capture", actions: [{ key: "c", type: "command", value: "x" }] },
    { key: "R", type: "command", value: "upper" },
    { key: "r", type: "command", value: "lower" },
    { key: "t", type: "command", value: "terminal" },
    { key: "down", type: "command", value: "bound down" }
  ]).root
  const plainGroup = parseOk([{ key: "t", type: "command", value: "x" }]).root
  const enterGroup = parseOk([{ key: "enter", type: "command", value: "x" }]).root
  const intent = (g, key, repeat = false) => plain(Logic.keyIntent(g, key, repeat))

  test("Escape and Backspace come first", () => {
    assert.equal(intent(group, "escape").kind, "dismiss")
    assert.equal(intent(group, "backspace").kind, "back")
  })

  test("prefers the exact key, then the other case", () => {
    assert.equal(Logic.findBoundItem(group, "r").value, "lower")
    assert.equal(Logic.findBoundItem(group, "R").value, "upper")
    assert.equal(Logic.findBoundItem(group, "T").value, "terminal")
    assert.equal(Logic.findBoundItem(group, "S").label, "Capture")
    assert.equal(Logic.findBoundItem(plainGroup, "q"), null)
    assert.equal(Logic.findBoundItem(group, "DOWN").value, "bound down")
    assert.equal(intent(group, "T").kind, "activate")
    assert.equal(intent(group, "T").item.value, "terminal")
  })

  test("a bound key beats the arrows and Enter", () => {
    assert.equal(intent(group, "down").kind, "activate")
    assert.equal(intent(enterGroup, "enter").kind, "activate")
  })

  test("unbound arrows and Enter browse the rows", () => {
    assert.deepEqual(intent(plainGroup, "up"), { kind: "move", item: null, delta: -1 })
    assert.deepEqual(intent(plainGroup, "down"), { kind: "move", item: null, delta: 1 })
    assert.equal(intent(plainGroup, "left").kind, "back")
    assert.equal(intent(plainGroup, "right").kind, "enterSelected")
    assert.equal(intent(plainGroup, "enter").kind, "activateSelected")
    assert.equal(intent(plainGroup, "q").kind, "unbound")
    assert.equal(intent(plainGroup, "").kind, "ignore")
  })

  test("a held key only repeats unbound Up and Down", () => {
    assert.equal(intent(plainGroup, "down", true).kind, "move")
    assert.equal(intent(plainGroup, "up", true).kind, "move")
    for (const key of ["escape", "backspace", "t", "enter", "left", "right", "q"]) {
      assert.equal(intent(plainGroup, key, true).kind, "ignore", key)
    }
    assert.equal(intent(group, "down", true).kind, "ignore")
    assert.equal(intent(group, "s", true).kind, "ignore")
  })
})

describe("extractIconAndLabel", () => {
  test("moves a leading emoji into the icon slot", () => {
    assert.deepEqual(plain(Logic.extractIconAndLabel({ type: "url", label: "🌐 Browser", value: "https://x.dev" })),
      { icon: "🌐", iconIsEmoji: true, label: "Browser" })
  })

  test("handles emoji sequences: VS16, skin tones, ZWJ, flags, keycaps", () => {
    const cases = [
      ["⚙️ Settings", "⚙️", "Settings"],
      ["👍🏽 Approve", "👍🏽", "Approve"],
      ["👩‍💻 Code", "👩‍💻", "Code"],
      ["🇩🇪 Deutsch", "🇩🇪", "Deutsch"],
      ["1️⃣ First", "1️⃣", "First"],
      ["⚡ Power", "⚡", "Power"],
      ["🏳️‍🌈 Pride", "🏳️‍🌈", "Pride"]
    ]
    for (const [label, icon, text] of cases) {
      const result = Logic.extractIconAndLabel({ type: "command", label, value: "x" })
      assert.equal(result.icon, icon, label)
      assert.equal(result.label, text, label)
      assert.equal(result.iconIsEmoji, true, label)
    }
  })

  test("leaves text symbols and digits in the label", () => {
    for (const label of ["✦ Hyper", "1 Password", "→ Next", "#hashtag", "© note"]) {
      const result = Logic.extractIconAndLabel({ type: "command", label, value: "x" })
      assert.equal(result.label, label)
      assert.equal(result.iconIsEmoji, false)
      assert.equal(result.icon, Logic.TYPE_ICONS.command)
    }
  })

  test("uses the item icon, then the type default", () => {
    assert.equal(Logic.extractIconAndLabel({ type: "folder", label: "Docs", icon: "\u{F024B}", value: "~/Docs" }).icon, "\u{F024B}")
    for (const type of Object.keys(Logic.TYPE_ICONS)) {
      assert.equal(Logic.extractIconAndLabel({ type, label: "X", value: "v" }).icon, Logic.TYPE_ICONS[type], type)
    }
    assert.equal(Logic.extractIconAndLabel({ type: "url", label: "X", icon: "way too long icon", value: "v" }).icon, Logic.TYPE_ICONS.url)
  })

  test("falls back to a label guessed from the value", () => {
    const guess = (item) => Logic.extractIconAndLabel(item).label
    assert.equal(guess({ type: "application", value: "org.gnome.Nautilus.desktop" }), "org.gnome.Nautilus")
    assert.equal(guess({ type: "application", value: "firefox --private-window" }), "firefox")
    assert.equal(guess({ type: "command", value: "  notify-send hi" }), "notify-send")
    assert.equal(guess({ type: "folder", value: "~/Projects/" }), "Projects")
    assert.equal(guess({ type: "url", value: "https://github.com/x" }), "github.com")
    assert.equal(guess({ type: "url", value: "mailto:a@b.c" }), "URL")
    assert.equal(guess({ type: "omarchy", value: "omarchy theme switcher" }), "theme switcher")
    assert.equal(guess({ type: "text", value: "a fairly long snippet of text that goes on\nline two" }), "a fairly long snippet of…")
    assert.equal(guess({ type: "group", actions: [] }), "Group")
    assert.equal(guess({ type: "command", label: "🚀", value: "launch" }), "launch")
  })

  test("splits emoji without relying on string iterators (QML V4 behaviour)", () => {
    // V4 does not iterate strings by code point; emulate that.
    const v4 = loadLogic("delete String.prototype[Symbol.iterator]; delete String.prototype.codePointAt; Array.from = undefined")
    const result = v4.extractIconAndLabel({ type: "url", label: "🌐 Browser", value: "https://x.dev" })
    assert.equal(result.icon, "🌐")
    assert.equal(result.label, "Browser")
    assert.equal(v4.extractIconAndLabel({ type: "command", label: "👩‍💻 Code", value: "x" }).icon, "👩‍💻")
    assert.equal(v4.normalizeKey("🚀"), "🚀")
    const long = v4.parseConfig(JSON.stringify({ actions: [{ key: "a", type: "command", value: "x", label: "😀".repeat(500) }] }))
    assert.equal([...long.root.actions[0].label].length, Logic.LIMITS.maxLabelChars)
  })

  test("keeps markup-shaped labels as literal text", () => {
    const label = '<img src="https://example.invalid/tracker"><b>Bold</b>'
    const result = parseOk([{ key: "m", type: "command", value: "true", label }])
    const row = Logic.buildRows(result.root)[0]
    assert.equal(row.label, label)
    assert.equal(row.iconIsEmoji, false)
  })
})

describe("navigation", () => {
  const root = parseOk([
    { key: "s", type: "group", label: "📸 Capture", actions: [
      { key: "r", type: "group", label: "Region", actions: [
        { key: "c", type: "omarchy", label: "Copy", value: "capture screenshot region copy" }
      ] },
      { key: "w", type: "omarchy", label: "Window", value: "capture screenshot windows" }
    ] },
    { key: "t", type: "command", value: "true" }
  ]).root

  test("resolves nested paths with crumbs", () => {
    const result = Logic.resolvePath(root, ["s", "r"])
    assert.equal(result.ok, true)
    assert.deepEqual(plain(result.crumbs), ["Capture", "Region"])
    assert.deepEqual(plain(result.keys), ["s", "r"])
    assert.equal(result.group.label, "Region")
  })

  test("stops at the deepest valid group on a missing key", () => {
    const result = Logic.resolvePath(root, ["s", "zz", "c"])
    assert.equal(result.ok, false)
    assert.deepEqual(plain(result.keys), ["s"])
    assert.equal(result.missingKey, "zz")
  })

  test("reports an action named by the final key", () => {
    const result = Logic.resolvePath(root, ["s", "w"])
    assert.equal(result.ok, true)
    assert.equal(result.action.label, "Window")
    assert.deepEqual(plain(result.keys), ["s"])
    const through = Logic.resolvePath(root, ["t", "x"])
    assert.equal(through.ok, false)
    assert.equal(through.action, null)
  })

  test("handles empty and bogus input", () => {
    assert.deepEqual(plain(Logic.resolvePath(root, []).keys), [])
    assert.equal(Logic.resolvePath(null, ["s"]).group.actions.length, 0)
    assert.equal(Logic.resolvePath(root, "s").group, root)
  })

  test("Backspace goes up one level and is a no-op at the root", () => {
    assert.deepEqual(plain(Logic.parentPath(["s", "r"])), ["s"])
    assert.deepEqual(plain(Logic.parentPath(["s"])), [])
    assert.deepEqual(plain(Logic.parentPath([])), [])
    assert.deepEqual(plain(Logic.parentPath(undefined)), [])
  })

  test("builds row view models", () => {
    const rows = Logic.buildRows(root)
    assert.equal(rows.length, 2)
    assert.deepEqual(plain(rows[0]), { key: "s", keyGlyph: "s", icon: "📸", iconIsEmoji: true, label: "Capture", hint: "", isGroup: true, type: "group", disabled: false })
    assert.equal(rows[1].isGroup, false)
  })

  test("builds the header trail from the group's shortcut hint", () => {
    assert.equal(Logic.sequenceTrail([], false), "")
    assert.equal(Logic.sequenceTrail(["s"], false, "✦ S"), "s")
    assert.equal(Logic.sequenceTrail(["s", "r"], false), "s › r")
    assert.equal(Logic.sequenceTrail(["s", "r"], true, "✦ S"), "✦ S › r")
    // No hint means no invented ✦: the trigger may not be Hyper at all.
    assert.equal(Logic.sequenceTrail(["s", "r"], true, ""), "s › r")
    assert.equal(Logic.sequenceTrail(["s"], true, "⌃⌥ S"), "⌃⌥ S")
    assert.equal(Logic.sequenceTrail(["space", "enter"], false), "␣ › ↵")
    assert.equal(Logic.sequenceTrail(["a", "b", "c", "d", "e", "f"], false), "… › d › e › f")
  })

  test("reports the shortcut hint of each walked group", () => {
    const withHints = parseOk([{ key: "s", type: "group", shortcutHint: "✦ S", actions: [{ key: "r", type: "group", actions: [] }] }]).root
    assert.deepEqual(plain(Logic.resolvePath(withHints, ["s", "r"]).hints), ["✦ S", ""])
  })

  test("trims a path to what a reloaded config still has", () => {
    const before = ["s", "r"]
    const smaller = parseOk([{ key: "s", type: "group", label: "Capture", actions: [{ key: "w", type: "command", value: "x" }] }]).root
    assert.deepEqual(plain(Logic.resolvePath(smaller, before).keys), ["s"])
    const gone = parseOk([{ key: "t", type: "command", value: "x" }]).root
    assert.deepEqual(plain(Logic.resolvePath(gone, before).keys), [])
    const nowAction = parseOk([{ key: "s", type: "command", value: "x" }]).root
    assert.deepEqual(plain(Logic.resolvePath(nowAction, before).keys), [])
    assert.deepEqual(plain(Logic.resolvePath(root, before).keys), before)
  })

  test("keeps a repeat target only while the reloaded config still matches it", () => {
    const item = Logic.resolvePath(root, ["s", "w"]).action
    assert.equal(Logic.revalidateAction(root, ["s", "w"], item).label, "Window")
    const relabeled = parseOk([{ key: "s", type: "group", actions: [{ key: "w", type: "omarchy", label: "Renamed", value: "capture screenshot windows" }] }]).root
    assert.equal(Logic.revalidateAction(relabeled, ["s", "w"], item).label, "Renamed")
    const changed = parseOk([{ key: "s", type: "group", actions: [{ key: "w", type: "omarchy", value: "capture screenshot region" }] }]).root
    assert.equal(Logic.revalidateAction(changed, ["s", "w"], item), null)
    const retyped = parseOk([{ key: "s", type: "group", actions: [{ key: "w", type: "command", value: "capture screenshot windows" }] }]).root
    assert.equal(Logic.revalidateAction(retyped, ["s", "w"], item), null)
    const removed = parseOk([{ key: "s", type: "group", actions: [] }]).root
    assert.equal(Logic.revalidateAction(removed, ["s", "w"], item), null)
    assert.equal(Logic.revalidateAction(root, [], item), null)
    assert.equal(Logic.revalidateAction(root, ["s", "w"], null), null)
  })
})

describe("resolveJump", () => {
  const root = parseOk([
    { key: "s", type: "group", label: "Capture", actions: [
      { key: "c", type: "omarchy", label: "Region", value: "capture screenshot region" }
    ] },
    { key: "x", type: "command", label: "Was a group", value: "true" }
  ]).root
  const jump = (payload) => plain(Logic.resolveJump(root, Logic.parsePayload(payload)))

  test("a group shortcut opens its group", () => {
    assert.deepEqual(jump('{"group":"s"}'), { keys: ["s"], action: null, missingKey: "" })
  })

  test("a group shortcut never runs an action that replaced the group", () => {
    assert.deepEqual(jump('{"group":"x"}'), { keys: [], action: null, missingKey: "x" })
  })

  test("a group shortcut to a missing key opens the root", () => {
    assert.deepEqual(jump('{"group":"q"}'), { keys: [], action: null, missingKey: "q" })
  })

  test("a path runs its final action", () => {
    const result = jump('{"path":["s","c"]}')
    assert.deepEqual(result.keys, ["s"])
    assert.equal(result.action.label, "Region")
    assert.equal(jump('{"path":["x"]}').action.label, "Was a group")
  })

  test("a path with execute false only opens the group", () => {
    assert.deepEqual(jump('{"path":["s","c"],"execute":false}'), { keys: ["s"], action: null, missingKey: "" })
  })

  test("a path through a missing key stops at the deepest group", () => {
    assert.deepEqual(jump('{"path":["s","q","c"]}'), { keys: ["s"], action: null, missingKey: "q" })
  })

  test("runs the leaf at the end of 12 nested groups", () => {
    let node = { key: "z", type: "command", label: "Deepest", value: "true" }
    for (let i = 0; i < Logic.LIMITS.maxDepth; i++) node = { key: "g", type: "group", actions: [node] }
    const deep = parseOk([node]).root
    const keys = Array(Logic.LIMITS.maxDepth).fill("g").concat(["z"])
    assert.equal(keys.length, 13)
    assert.equal(Logic.LIMITS.maxPathKeys, 13)
    const payload = Logic.parsePayload(JSON.stringify({ path: keys }))
    assert.equal(payload.error, "")
    const result = Logic.resolveJump(deep, payload)
    assert.equal(result.keys.length, 12)
    assert.equal(result.action.label, "Deepest")
  })

  test("ignores payloads that are not jumps", () => {
    assert.deepEqual(plain(Logic.resolveJump(root, Logic.parsePayload('{"action":"repeat"}'))), { keys: [], action: null, missingKey: "" })
    assert.deepEqual(plain(Logic.resolveJump(root, null)), { keys: [], action: null, missingKey: "" })
  })
})

describe("parsePayload", () => {
  test("opens at the root for empty or {} payloads", () => {
    for (const payload of ["", "{}", "  ", undefined]) {
      const result = Logic.parsePayload(payload)
      assert.equal(result.kind, "root")
      assert.equal(result.error, "")
    }
  })

  test("decodes group jumps as navigation only", () => {
    assert.deepEqual(plain(Logic.parsePayload('{"group":"s"}')), { kind: "group", keys: ["s"], execute: false, viaShortcut: true, error: "" })
    assert.equal(Logic.parsePayload('{"group":"s","execute":true}').execute, false)
  })

  test("decodes path jumps, which run their final action by default", () => {
    assert.deepEqual(plain(Logic.parsePayload('{"path":["s","c"]}')), { kind: "path", keys: ["s", "c"], execute: true, viaShortcut: true, error: "" })
    const path = Logic.parsePayload('{"path":["s","Return"],"execute":false}')
    assert.deepEqual(plain(path.keys), ["s", "enter"])
    assert.equal(path.execute, false)
    assert.equal(Logic.parsePayload(JSON.stringify({ path: Array(13).fill("a") })).kind, "path")
  })

  test("decodes repeat and reload", () => {
    assert.equal(Logic.parsePayload('{"action":"repeat"}').kind, "repeat")
    assert.equal(Logic.parsePayload('{"action":"reload"}').kind, "reload")
  })

  test("falls back to the root with an error on bad payloads", () => {
    for (const payload of ["nope", "[]", "null", '{"action":"rm"}', '{"path":["s",3]}', '{"group":""}', '{"group":["s"]}', '{"group":"s","path":["s"]}', JSON.stringify({ path: Array(14).fill("a") })]) {
      const result = Logic.parsePayload(payload)
      assert.equal(result.kind, "root", payload)
      assert.notEqual(result.error, "", payload)
    }
  })
})

describe("buildActionExec", () => {
  const exec = (item) => plain(Logic.buildActionExec(item, HOME))

  test("passes command values to the shell unchanged", () => {
    assert.deepEqual(exec({ type: "command", value: "notify-send 'hi there' && true" }),
      { kind: "shell", command: "notify-send 'hi there' && true", argv: [], error: "" })
    assert.equal(exec({ type: "command", value: "  " }).kind, "none")
  })

  test("launches applications through uwsm-app without a shell", () => {
    assert.deepEqual(exec({ type: "application", value: "org.gnome.Nautilus.desktop" }).argv, ["uwsm-app", "--", "org.gnome.Nautilus.desktop"])
    assert.deepEqual(exec({ type: "application", value: "firefox --new-window 'https://a b'" }).argv, ["uwsm-app", "--", "firefox", "--new-window", "https://a b"])
    assert.deepEqual(exec({ type: "application", argv: ["code", "$(rm -rf ~)"] }).argv, ["uwsm-app", "--", "code", "$(rm -rf ~)"])
    assert.deepEqual(exec({ type: "application", value: "'/usr/share/applications/My App.desktop'" }).argv, ["uwsm-app", "--", "/usr/share/applications/My App.desktop"])
    assert.deepEqual(exec({ type: "application", argv: ["/usr/share/applications/My App.desktop"] }).argv, ["uwsm-app", "--", "/usr/share/applications/My App.desktop"])
  })

  test("splits words before treating a value as a desktop entry", () => {
    assert.deepEqual(exec({ type: "application", value: "code report.desktop" }).argv, ["uwsm-app", "--", "code", "report.desktop"])
    assert.deepEqual(exec({ type: "application", value: "  org.gnome.Nautilus.desktop  " }).argv, ["uwsm-app", "--", "org.gnome.Nautilus.desktop"])
    assert.deepEqual(exec({ type: "application", value: "xdg-open \"My Notes.desktop\"" }).argv, ["uwsm-app", "--", "xdg-open", "My Notes.desktop"])
    assert.match(exec({ type: "application", argv: [42] }).error, /invalid/)
    assert.match(exec({ type: "application", argv: [""] }).error, /empty/)
  })

  test("reads an application argv array from the config", () => {
    const result = parseOk([{ key: "a", type: "application", value: ["code", "--new-window", "/tmp/a b"] }])
    assert.deepEqual(exec(result.root.actions[0]).argv, ["uwsm-app", "--", "code", "--new-window", "/tmp/a b"])
  })

  test("rejects unsafe or foreign application values", () => {
    assert.match(exec({ type: "application", value: "--help" }).error, /must not start/)
    assert.match(exec({ type: "application", value: "/Applications/Safari.app" }).error, /macOS/)
    assert.match(exec({ type: "application", value: "firefox 'unclosed" }).error, /quote/)
    assert.match(exec({ type: "application", value: "bad;id.desktop" }).error, /desktop entry/)
    assert.equal(exec({ type: "application", value: "" }).kind, "none")
  })

  test("opens URLs with a scheme and refuses scriptable schemes", () => {
    for (const url of ["https://example.com/?q=a&b=c", "http://x", "mailto:me@example.com", "obsidian://open?vault=x"]) {
      assert.deepEqual(exec({ type: "url", value: url }).argv, ["xdg-open", url])
    }
    for (const url of ["-x", "--help", "example.com", "javascript:alert(1)", "DATA:text/html,x", "https://a b", "https://x\ny", ""]) {
      assert.equal(exec({ type: "url", value: url }).kind, "none", url)
    }
  })

  test("expands ~ for folders and requires absolute paths", () => {
    assert.deepEqual(exec({ type: "folder", value: "~/Downloads" }).argv, ["xdg-open", "/home/tester/Downloads"])
    assert.deepEqual(exec({ type: "folder", value: "~" }).argv, ["xdg-open", "/home/tester"])
    assert.deepEqual(exec({ type: "folder", value: "/tmp/$(id)" }).argv, ["xdg-open", "/tmp/$(id)"])
    assert.equal(exec({ type: "folder", value: "-rf" }).kind, "none")
    assert.equal(exec({ type: "folder", value: "relative/path" }).kind, "none")
    assert.equal(exec({ type: "folder", value: "~other/x" }).kind, "none")
    assert.equal(plain(Logic.buildActionExec({ type: "folder", value: "~/x" }, "")).kind, "none")
  })

  test("routes omarchy values as argv words", () => {
    assert.deepEqual(exec({ type: "omarchy", value: "capture screenshot region" }).argv, ["omarchy", "capture", "screenshot", "region"])
    assert.deepEqual(exec({ type: "omarchy", value: "omarchy toggle nightlight" }).argv, ["omarchy", "toggle", "nightlight"])
    assert.deepEqual(exec({ type: "omarchy", value: "capture screenrecording --fullscreen" }).argv, ["omarchy", "capture", "screenrecording", "--fullscreen"])
    for (const value of ["theme set $(whoami)", "toggle idle; reboot", "launch `id`", "--help", "a|b", ""]) {
      assert.equal(exec({ type: "omarchy", value }).kind, "none", value)
    }
  })

  test("copies text to the clipboard with wl-copy instead of typing it", () => {
    const snippet = "--help $(rm -rf ~) `id` \"quoted\" 'single'\nsecond line\ttab"
    const result = exec({ type: "text", value: snippet })
    assert.deepEqual(result, { kind: "argv", command: "", argv: ["wl-copy", "--", snippet], error: "" })
    assert.equal(exec({ type: "text", value: "" }).kind, "none")
    assert.equal(exec({ type: "text", value: "a\u0000b" }).kind, "none")
    assert.equal(Logic.TEXT_SCRIPT, undefined)
    assert.doesNotMatch(readFileSync(join(repo, "KeywinkLogic.js"), "utf8"), /wtype|sleep/)
  })

  test("refuses groups, shortcuts, and unknown types", () => {
    assert.equal(exec({ type: "group", actions: [] }).kind, "none")
    assert.match(exec({ type: "shortcut", value: "ctrl+t" }).error, /not supported/)
    assert.equal(exec({ type: "nope", value: "x" }).kind, "none")
    assert.equal(exec(null).kind, "none")
  })

  test("never returns a shell string for non-command types", () => {
    const hostile = "x'; rm -rf ~; echo '"
    for (const type of ["application", "url", "folder", "omarchy", "text"]) {
      const result = exec({ type, value: hostile })
      assert.notEqual(result.kind, "shell", type)
      assert.equal(result.command, "", type)
    }
  })
})

describe("summarizeConfig", () => {
  test("counts nested groups and actions and collects top-level hints", () => {
    const { root } = parseOk([
      {
        key: "g", type: "group", label: "Go", shortcutHint: "✦ G", actions: [
          { key: "t", type: "application", value: "foot" },
          { key: "n", type: "group", label: "Nested", shortcutHint: "nested hint", actions: [
            { key: "a", type: "url", value: "https://example.com" },
            { key: "d", type: "group", actions: [] }
          ] }
        ]
      },
      { key: "c", type: "command", value: "true", shortcutHint: "✦ C" },
      { key: "s", type: "group", label: "Capture", actions: [] }
    ])
    assert.deepEqual(plain(Logic.summarizeConfig(root)), { groups: 4, actions: 3, hints: ["✦ G", "✦ C"] })
  })

  test("matches the starter config shipped in examples/config.json", () => {
    const text = readFileSync(join(repo, "examples", "config.json"), "utf8")
    const result = Logic.parseConfig(text)
    assert.equal(result.ok, true, result.error)
    const summary = plain(Logic.summarizeConfig(result.root))
    assert.deepEqual(summary.hints, ["✦ G", "✦ S", "✦ X", "✦ W"])
    assert.equal(summary.groups, 4)
    assert.ok(summary.actions > 0)
    assert.deepEqual(plain(Logic.summarizeConfig(Logic.starterConfig().root)), summary)
  })

  test("treats missing or malformed input as empty", () => {
    const empty = { groups: 0, actions: 0, hints: [] }
    for (const input of [undefined, null, "", 42, {}, { actions: "nope" }, Logic.emptyRoot()]) {
      assert.deepEqual(plain(Logic.summarizeConfig(input)), empty, JSON.stringify(input))
    }
  })

  test("skips junk entries, de-duplicates hints, and caps them", () => {
    const actions = [null, "x", { type: "group" }]
    for (let i = 0; i < 10; i++) actions.push({ type: "command", shortcutHint: "✦ " + (i % 8) })
    actions.push({ type: "command", shortcutHint: "line\nbreak <b>" })
    const summary = plain(Logic.summarizeConfig({ type: "group", actions }))
    assert.equal(summary.groups, 1)
    assert.equal(summary.actions, 11)
    assert.deepEqual(summary.hints, ["✦ 0", "✦ 1", "✦ 2", "✦ 3", "✦ 4", "✦ 5"])
    const single = plain(Logic.summarizeConfig({ actions: [{ type: "text", shortcutHint: "line\nbreak <b>" }] }))
    assert.deepEqual(single.hints, ["line break <b>"])
  })

  test("stays bounded on a hand-built deep tree", () => {
    let node = { type: "group", actions: [] }
    const root = { type: "group", actions: [node] }
    for (let i = 0; i < 100; i++) {
      const child = { type: "group", actions: [] }
      node.actions.push(child, { type: "command" })
      node = child
    }
    const summary = Logic.summarizeConfig(root)
    assert.ok(summary.groups <= Logic.LIMITS.maxDepth + 2)
    assert.ok(summary.groups + summary.actions <= Logic.LIMITS.maxTotalItems)
  })
})

describe("hasKeywinkBindings", () => {
  const ID = "io.github.niklas-heer.keywink"

  test("finds the shipped example snippet", () => {
    const text = readFileSync(join(repo, "examples", "bindings.lua"), "utf8")
    assert.equal(Logic.hasKeywinkBindings(text, ID), true)
    assert.equal(Logic.hasKeywinkBindings(text), true, "defaults to the plugin id")
  })

  test("finds an active Keywink reference", () => {
    assert.equal(Logic.hasKeywinkBindings(`o.bind("SUPER + SEMICOLON", "Keywink", { panel = "${ID}" })`, ID), true)
    assert.equal(Logic.hasKeywinkBindings(`local K = '${ID}'\no.bind("X", "K", { panel = K })`, ID), true)
    assert.equal(Logic.hasKeywinkBindings(`local K = [[${ID}]]`, ID), true)
    assert.equal(Logic.hasKeywinkBindings(`local s = "--" o.bind("X", "${ID}")`, ID), true, "-- inside a string is no comment")
    assert.equal(Logic.hasKeywinkBindings(`--[[ off ]] o.bind("X", "K", { panel = "${ID}" })`, ID), true)
  })

  test("ignores commented-out Keywink references", () => {
    const lines = [
      `-- o.bind("SUPER + SEMICOLON", "Keywink", { panel = "${ID}" })`,
      `  --o.bind("X", "${ID}")`,
      `--[[\no.bind("X", "K", { panel = "${ID}" })\n]]`,
      `--[==[ "${ID}" ]] still a comment ]==]`,
      `o.bind("SUPER + RETURN", "Terminal", "foot") -- ${ID}`
    ]
    for (const line of lines) assert.equal(Logic.hasKeywinkBindings(line, ID), false, line)
    assert.equal(Logic.hasKeywinkBindings(lines.join("\n"), ID), false)
    assert.equal(Logic.hasKeywinkBindings(lines.join("\n") + `\no.bind("A", "K", { panel = "${ID}" })`, ID), true)
  })

  test("needs the whole id", () => {
    assert.equal(Logic.hasKeywinkBindings(`o.bind("X", "K", { panel = "${ID}-dev" })`, ID), false)
    assert.equal(Logic.hasKeywinkBindings(`o.bind("X", "K", { panel = "com.${ID}" })`, ID), false)
    assert.equal(Logic.hasKeywinkBindings(`o.bind("X", "K", { panel = "io.github.niklas-heer.keywinks" })`, ID), false)
  })

  test("returns false for empty or missing input", () => {
    for (const input of [undefined, null, "", 42, {}, "-- nothing here", "o.bind('SUPER + B', 'Browser', 'firefox')"]) {
      assert.equal(Logic.hasKeywinkBindings(input, ID), false, String(input))
    }
  })

  test("handles unterminated strings and comments without throwing", () => {
    assert.equal(Logic.hasKeywinkBindings(`local s = "unterminated\n"${ID}"`, ID), true)
    assert.equal(Logic.hasKeywinkBindings(`--[[ never closed "${ID}"`, ID), false)
    assert.equal(Logic.hasKeywinkBindings(`local s = [[ never closed ${ID}`, ID), true)
  })
})

describe("localPathFromUrl", () => {
  test("decodes local file URLs", () => {
    assert.equal(Logic.localPathFromUrl("file:///home/a%20b/plugin/examples/config.json"), "/home/a b/plugin/examples/config.json")
    assert.equal(Logic.localPathFromUrl("/already/a/path"), "/already/a/path")
  })

  test("rejects anything that is not a local absolute path", () => {
    for (const input of [undefined, null, "", "qrc:/x", "https://example.com/x", "file://host/x", "relative/path", "file:///bad%E0%A4", "file:///a%0Ab", "/a\nb"]) {
      assert.equal(Logic.localPathFromUrl(input), "", String(input))
    }
  })
})

describe("abbreviateHome", () => {
  test("shortens paths inside the home folder only", () => {
    assert.equal(Logic.abbreviateHome(HOME + "/.config/keywink/config.json", HOME), "~/.config/keywink/config.json")
    assert.equal(Logic.abbreviateHome(HOME, HOME), "~")
    assert.equal(Logic.abbreviateHome(HOME + "er/x", HOME), HOME + "er/x")
    assert.equal(Logic.abbreviateHome("/etc/x", ""), "/etc/x")
    assert.equal(Logic.abbreviateHome(undefined, HOME), "")
  })
})

describe("buildHyperSetupArgv", () => {
  test("hands off to omarchy agent prompt as an argv vector", () => {
    const argv = Array.from(Logic.buildHyperSetupArgv())
    assert.deepEqual(argv.slice(0, 3), ["omarchy", "agent", "prompt"])
    assert.equal(argv.length, 4)
    assert.equal(typeof argv[3], "string")
    assert.ok(argv[3].includes("keyd"))
    assert.ok(argv[3].includes("hyprctl devices"))
  })
})
