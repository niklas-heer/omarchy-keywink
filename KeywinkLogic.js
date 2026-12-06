.pragma library

// Pure logic for Keywink for Omarchy. Nothing here touches Qt or the shell,
// so the same file loads in QML (import "KeywinkLogic.js" as Logic) and in
// Node's test runner (test/logic.test.mjs strips the .pragma line).
//
// The configuration file is user-owned but still treated as untrusted input:
// every string is bounded, every structure is depth- and size-limited, and
// only the explicit `command` type ever reaches a shell.

var LIMITS = {
  maxConfigBytes: 262144, // 256 KiB of UTF-8 JSON text
  maxDepth: 12,            // group nesting below the root
  maxItemsPerGroup: 100,
  maxTotalItems: 2000,
  maxKeyChars: 16,
  maxLabelChars: 120,
  maxValueChars: 4096,
  maxIconCodePoints: 8,
  maxHintChars: 24,
  maxArgvItems: 64,
  maxUrlChars: 2048,
  maxPathKeys: 13,         // maxDepth groups plus one final action
  maxTrailParts: 4,
  maxWarnings: 50,
  maxErrorChars: 240
}

var ACTION_TYPES = ["group", "application", "url", "folder", "command", "omarchy", "text", "shortcut"]

// Nerd Font Material Design glyphs (the md- set the Omarchy bar uses).
var TYPE_ICONS = {
  group: "\u{F024B}",       // md-folder
  application: "\u{F08C6}", // md-application
  command: "\u{F018D}",     // md-console
  url: "\u{F059F}",         // md-web
  folder: "\u{F0770}",      // md-folder_open
  omarchy: "\u{F0493}",     // md-cog
  text: "\u{F0284}",        // md-format_text
  shortcut: "\u{F030C}"     // md-keyboard
}

// Keys with a name. Textual names match Keywink's JSON (KeyMaps.text).
var NAMED_KEYS = {
  space: "␣",     // ␣
  enter: "↵",     // ↵
  tab: "⇥",       // ⇥
  delete: "⌦",    // ⌦
  left: "←",
  up: "↑",
  right: "→",
  down: "↓",
  f1: "F1", f2: "F2", f3: "F3", f4: "F4", f5: "F5", f6: "F6",
  f7: "F7", f8: "F8", f9: "F9", f10: "F10", f11: "F11", f12: "F12"
}

// Keys the guide itself uses; a config may not bind them.
var RESERVED_KEYS = { escape: true, backspace: true }

var KEY_ALIASES = {
  "return": "enter",
  "spacebar": "space",
  "esc": "escape",
  "del": "delete",
  "arrowleft": "left",
  "arrowup": "up",
  "arrowright": "right",
  "arrowdown": "down",
  "␣": "space",  // ␣
  "↵": "enter",  // ↵
  "⏎": "enter",  // ⏎
  "⇥": "tab",    // ⇥
  "⌦": "delete", // ⌦
  "⌫": "backspace", // ⌫
  "⎋": "escape", // ⎋
  "←": "left",
  "↑": "up",
  "→": "right",
  "↓": "down"
}

// Qt::Key values (stable across Qt 5 and 6) so normalizeKey works without Qt.
var QT_KEYS = {
  0x01000000: "escape",
  0x01000001: "tab",
  0x01000002: "tab", // Backtab (Shift+Tab)
  0x01000003: "backspace",
  0x01000004: "enter", // Return
  0x01000005: "enter", // keypad Enter
  0x01000007: "delete",
  0x01000012: "left",
  0x01000013: "up",
  0x01000014: "right",
  0x01000015: "down",
  0x20: "space"
}
var QT_KEY_F1 = 0x01000030
var QT_KEY_0 = 0x30
var QT_KEY_9 = 0x39
var QT_KEY_A = 0x41
var QT_KEY_Z = 0x5A
var QT_MOD_CONTROL = 0x04000000
var QT_MOD_ALT = 0x08000000
var QT_MOD_META = 0x10000000

// ----------------------------------------------------------------- strings

// Split a string into code points by hand. QML's V4 engine does not iterate
// strings by code point, so its array-from-string splits surrogate pairs;
// reading code points goes through codePointOf for the same reason.
function codePoints(value) {
  var text = String(value)
  var out = []
  for (var i = 0; i < text.length; i++) {
    var high = text.charCodeAt(i)
    if (high >= 0xD800 && high <= 0xDBFF && i + 1 < text.length) {
      var low = text.charCodeAt(i + 1)
      if (low >= 0xDC00 && low <= 0xDFFF) {
        out.push(text.substr(i, 2))
        i++
        continue
      }
    }
    out.push(text.charAt(i))
  }
  return out
}

function codePointOf(ch) {
  var high = ch.charCodeAt(0)
  if (ch.length > 1 && high >= 0xD800 && high <= 0xDBFF) {
    var low = ch.charCodeAt(1)
    return (high - 0xD800) * 0x400 + (low - 0xDC00) + 0x10000
  }
  return high
}

function isControlCodePoint(cp) {
  return cp < 0x20 || (cp >= 0x7F && cp < 0xA0) || cp === 0x2028 || cp === 0x2029
}

// Single-line display text: control characters become spaces, runs of
// whitespace collapse, and the result is cut to `max` code points.
function cleanText(value, max) {
  if (typeof value !== "string") return ""
  var chars = codePoints(value)
  var out = ""
  for (var i = 0; i < chars.length; i++) {
    var cp = codePointOf(chars[i])
    out += isControlCodePoint(cp) ? " " : chars[i]
  }
  out = out.replace(/\s+/g, " ").trim()
  var limited = codePoints(out)
  if (limited.length > max) out = limited.slice(0, Math.max(0, max - 1)).join("") + "…"
  return out
}

function hasControlChars(value) {
  var chars = codePoints(value)
  for (var i = 0; i < chars.length; i++) {
    if (isControlCodePoint(codePointOf(chars[i]))) return true
  }
  return false
}

function hasNul(value) {
  return String(value).indexOf("\u0000") !== -1
}

// A short, printable description of any JSON value. Never calls a value's
// own toString, so {"toString": null} cannot throw.
function describeValue(value) {
  if (typeof value === "string") return cleanText(value, 24)
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  return typeof value
}

// Size of a string in UTF-8 bytes, as it was on disk. A lone surrogate
// counts as the 3-byte replacement character.
function utf8ByteLength(value) {
  if (typeof value !== "string") return 0
  var bytes = 0
  for (var i = 0; i < value.length; i++) {
    var unit = value.charCodeAt(i)
    if (unit < 0x80) bytes += 1
    else if (unit < 0x800) bytes += 2
    else if (unit >= 0xD800 && unit <= 0xDBFF && i + 1 < value.length) {
      var low = value.charCodeAt(i + 1)
      if (low >= 0xDC00 && low <= 0xDFFF) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else bytes += 3
  }
  return bytes
}

function shorten(value, max) {
  var text = String(value)
  return text.length > max ? text.slice(0, max - 1) + "…" : text
}

// ----------------------------------------------------------------- keys

// Canonical form of a configured key: one character (case-sensitive, as in
// Keywink) or a lowercase key name. Returns "" when the key is unusable.
function normalizeConfigKey(value) {
  if (typeof value !== "string") return ""
  if (value.length === 0 || value.length > LIMITS.maxKeyChars) return ""
  if (value === " ") return "space"
  var chars = codePoints(value)
  if (chars.length === 1) {
    var cp = codePointOf(chars[0])
    if (isControlCodePoint(cp)) return ""
    if (KEY_ALIASES[value]) return KEY_ALIASES[value]
    return value
  }
  var lowered = value.trim().toLowerCase()
  if (KEY_ALIASES[lowered]) lowered = KEY_ALIASES[lowered]
  if (NAMED_KEYS[lowered] || RESERVED_KEYS[lowered]) return lowered
  return ""
}

// The key a key press means: a configured-key string, or a Qt key event
// shaped as { key, text, modifiers }. Returns "" for presses to ignore
// (bare modifiers, chords with Ctrl/Alt/Super, unknown keys).
function normalizeKey(keyEventOrString) {
  if (typeof keyEventOrString === "string") return normalizeConfigKey(keyEventOrString)
  var event = keyEventOrString
  if (!event || typeof event !== "object") return ""

  var code = Number(event.key)
  var modifiers = Number(event.modifiers) || 0
  if (QT_KEYS[code] === "escape") return "escape"
  if (QT_KEYS[code] === "backspace") return "backspace"
  if (modifiers & (QT_MOD_CONTROL | QT_MOD_ALT | QT_MOD_META)) {
    // Rollover: a group shortcut such as Hyper + S leaves Ctrl, Alt, and
    // Super down for a moment after the guide opens. Read a letter or digit
    // pressed then as the plain key instead of dropping it.
    if (code >= QT_KEY_A && code <= QT_KEY_Z) return String.fromCharCode(code).toLowerCase()
    if (code >= QT_KEY_0 && code <= QT_KEY_9) return String.fromCharCode(code)
    return ""
  }
  if (QT_KEYS[code]) return QT_KEYS[code]
  if (code >= QT_KEY_F1 && code < QT_KEY_F1 + 12) return "f" + (code - QT_KEY_F1 + 1)

  var text = typeof event.text === "string" ? event.text : ""
  var chars = codePoints(text)
  if (chars.length !== 1) return ""
  var cp = codePointOf(chars[0])
  if (isControlCodePoint(cp)) return ""
  return text === " " ? "space" : text
}

function displayKeyGlyph(key) {
  var normalized = normalizeConfigKey(key)
  if (!normalized) return ""
  if (NAMED_KEYS[normalized]) return NAMED_KEYS[normalized]
  if (normalized === "escape") return "⎋"
  if (normalized === "backspace") return "⌫"
  return normalized
}

// ----------------------------------------------------------------- emoji

// Emoji_Presentation code points below U+1F000 that render as emoji
// without a variation selector.
var BMP_EMOJI_PRESENTATION = [
  [0x231A, 0x231B], [0x23E9, 0x23EC], [0x23F0, 0x23F0], [0x23F3, 0x23F3],
  [0x25FD, 0x25FE], [0x2614, 0x2615], [0x2648, 0x2653], [0x267F, 0x267F],
  [0x2693, 0x2693], [0x26A1, 0x26A1], [0x26AA, 0x26AB], [0x26BD, 0x26BE],
  [0x26C4, 0x26C5], [0x26CE, 0x26CE], [0x26D4, 0x26D4], [0x26EA, 0x26EA],
  [0x26F2, 0x26F3], [0x26F5, 0x26F5], [0x26FA, 0x26FA], [0x26FD, 0x26FD],
  [0x2705, 0x2705], [0x270A, 0x270B], [0x2728, 0x2728], [0x274C, 0x274C],
  [0x274E, 0x274E], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797],
  [0x27B0, 0x27B0], [0x27BF, 0x27BF], [0x2B1B, 0x2B1C], [0x2B50, 0x2B50],
  [0x2B55, 0x2B55]
]

// BMP symbols that become emoji when followed by U+FE0F.
var BMP_EMOJI_WITH_SELECTOR = [
  [0x00A9, 0x00A9], [0x00AE, 0x00AE], [0x203C, 0x203C], [0x2049, 0x2049],
  [0x2122, 0x2122], [0x2139, 0x2139], [0x2194, 0x21AA], [0x2300, 0x23FF],
  [0x24C2, 0x24C2], [0x25AA, 0x25FE], [0x2600, 0x27BF], [0x2934, 0x2935],
  [0x2B05, 0x2B55], [0x3030, 0x3030], [0x303D, 0x303D], [0x3297, 0x3297],
  [0x3299, 0x3299]
]

function inRanges(cp, ranges) {
  for (var i = 0; i < ranges.length; i++) {
    if (cp >= ranges[i][0] && cp <= ranges[i][1]) return true
  }
  return false
}

function isRegionalIndicator(cp) { return cp >= 0x1F1E6 && cp <= 0x1F1FF }
function isSkinTone(cp) { return cp >= 0x1F3FB && cp <= 0x1F3FF }
function isTag(cp) { return cp >= 0xE0020 && cp <= 0xE007F }

function isEmojiBase(cp, nextCp) {
  if (cp >= 0x1F000 && cp <= 0x1FAFF) return true
  if (inRanges(cp, BMP_EMOJI_PRESENTATION)) return true
  return nextCp === 0xFE0F && inRanges(cp, BMP_EMOJI_WITH_SELECTOR)
}

// Length in code points of the emoji sequence at the start of `chars`, or 0.
function leadingEmojiLength(chars) {
  if (chars.length === 0) return 0
  var cps = chars.map(codePointOf)

  // Keycaps: 0-9, # or * followed by an optional FE0F and U+20E3.
  if (/^[0-9#*]$/.test(chars[0])) {
    if (cps[1] === 0x20E3) return 2
    if (cps[1] === 0xFE0F && cps[2] === 0x20E3) return 3
    return 0
  }

  // Flags: a pair of regional indicators.
  if (isRegionalIndicator(cps[0])) return isRegionalIndicator(cps[1]) ? 2 : 0

  if (!isEmojiBase(cps[0], cps[1])) return 0
  var i = 1
  while (i < cps.length) {
    var cp = cps[i]
    if (cp === 0xFE0F || isSkinTone(cp) || isTag(cp) || cp === 0x20E3) {
      i++
    } else if (cp === 0x200D && i + 1 < cps.length && isEmojiBase(cps[i + 1], cps[i + 2])) {
      i += 2
    } else {
      break
    }
  }
  return i
}

// ----------------------------------------------------------------- labels

function basename(path) {
  var trimmed = String(path).replace(/\/+$/, "")
  var parts = trimmed.split("/")
  return parts[parts.length - 1] || trimmed
}

function guessLabel(item) {
  var value = Array.isArray(item.argv)
    ? item.argv.filter(function(arg) { return typeof arg === "string" }).join(" ")
    : (typeof item.value === "string" ? item.value : "")
  switch (item.type) {
  case "group":
    return "Group"
  case "application":
    return basename(String(value.split(/\s+/)[0] || "")).replace(/\.desktop$/, "")
  case "command":
    return value.trim().split(/\s+/)[0] || value
  case "folder":
    return basename(value) || value
  case "url":
    var match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^\/?#]+)/.exec(value)
    return match ? match[1] : "URL"
  case "omarchy":
    return value.replace(/^omarchy\s+/, "")
  case "text":
    var firstLine = value.split(/\r?\n/)[0] || value
    return firstLine.length > 24 ? firstLine.slice(0, 24) + "…" : firstLine
  default:
    return value
  }
}

// { icon, iconIsEmoji, label } for a row. A label that starts with an emoji
// donates it to the icon slot; otherwise the item's own icon or a type
// default is used.
function extractIconAndLabel(item) {
  var safe = item && typeof item === "object" ? item : {}
  var type = ACTION_TYPES.indexOf(safe.type) >= 0 ? safe.type : "command"
  var label = cleanText(typeof safe.label === "string" ? safe.label : "", LIMITS.maxLabelChars)
  var icon = ""
  var iconIsEmoji = false

  var chars = codePoints(label)
  var emojiLength = leadingEmojiLength(chars)
  if (emojiLength > 0) {
    icon = chars.slice(0, emojiLength).join("")
    iconIsEmoji = true
    label = chars.slice(emojiLength).join("").trim()
  }

  if (!label) label = cleanText(guessLabel({ type: type, value: safe.value, argv: safe.argv }), LIMITS.maxLabelChars)

  if (!icon) {
    var custom = typeof safe.icon === "string" ? safe.icon.trim() : ""
    var customChars = codePoints(custom)
    if (custom && customChars.length <= LIMITS.maxIconCodePoints && !hasControlChars(custom)) {
      icon = custom
      iconIsEmoji = leadingEmojiLength(customChars) > 0
    } else {
      icon = TYPE_ICONS[type] || TYPE_ICONS.command
    }
  }
  return { icon: icon, iconIsEmoji: iconIsEmoji, label: label }
}

// ----------------------------------------------------------------- parsing

function defaultConfig() {
  return {
    type: "group",
    actions: [
      {
        key: "g", type: "group", label: "Go to app", icon: "\u{F003B}", shortcutHint: "✦ G",
        actions: [
          { key: "t", type: "application", label: "Terminal", value: "xdg-terminal-exec", icon: "\u{F018D}" },
          { key: "b", type: "omarchy", label: "Browser", value: "launch browser", icon: "\u{F059F}" },
          { key: "f", type: "omarchy", label: "Files", value: "launch files", icon: "\u{F0770}" },
          { key: "a", type: "omarchy", label: "About this system", value: "launch about", icon: "\u{F0379}" }
        ]
      },
      {
        key: "s", type: "group", label: "Capture", icon: "\u{F0100}", shortcutHint: "✦ S",
        actions: [
          { key: "s", type: "omarchy", label: "Smart screenshot", value: "screenshot", icon: "\u{F0E51}" },
          { key: "c", type: "omarchy", label: "Region", value: "capture screenshot region", icon: "\u{F0A6D}" },
          { key: "w", type: "omarchy", label: "Window", value: "capture screenshot windows", icon: "\u{F05B2}" },
          { key: "f", type: "omarchy", label: "Full screen", value: "capture screenshot fullscreen", icon: "\u{F0293}" },
          { key: "t", type: "omarchy", label: "Text from screen (OCR)", value: "capture text", icon: "\u{F113D}" },
          { key: "r", type: "omarchy", label: "Start or stop recording", value: "capture screenrecording", icon: "\u{F044B}" }
        ]
      },
      {
        key: "x", type: "group", label: "System", icon: "\u{F0493}", shortcutHint: "✦ X",
        actions: [
          { key: "l", type: "omarchy", label: "Lock", value: "system lock", icon: "\u{F033E}" },
          { key: "i", type: "omarchy", label: "Toggle idle lock", value: "toggle idle", icon: "\u{F0176}" },
          { key: "n", type: "omarchy", label: "Toggle night light", value: "toggle nightlight", icon: "\u{F0594}" },
          { key: "t", type: "omarchy", label: "Theme switcher", value: "theme switcher", icon: "\u{F03D8}" },
          { key: "b", type: "omarchy", label: "Next background", value: "theme bg next", icon: "\u{F0E09}" }
        ]
      },
      {
        key: "w", type: "group", label: "Windows", icon: "\u{F10AC}", shortcutHint: "✦ W",
        actions: [
          { key: "t", type: "command", label: "Toggle floating", value: "hyprctl dispatch 'hl.dsp.window.float({ action = \"toggle\" })'", icon: "\u{F0248}" },
          { key: "f", type: "command", label: "Full screen", value: "hyprctl dispatch 'hl.dsp.window.fullscreen({ mode = \"fullscreen\" })'", icon: "\u{F0293}" },
          { key: "m", type: "command", label: "Full width", value: "hyprctl dispatch 'hl.dsp.window.fullscreen({ mode = \"maximized\" })'", icon: "\u{F05AF}" },
          { key: "p", type: "omarchy", label: "Pop out and pin", value: "hyprland window pop", icon: "\u{F003D}" },
          { key: "g", type: "omarchy", label: "Toggle gaps", value: "hyprland window gaps toggle", icon: "\u{F0328}" }
        ]
      }
    ]
  }
}

function makeResult(ok, root, warnings, error, isStarter) {
  return { ok: ok, root: root, warnings: warnings, error: error, isStarter: isStarter }
}

function pushWarning(state, message) {
  if (state.warnings.length < LIMITS.maxWarnings) state.warnings.push(message)
}

function describeItem(path, key) {
  var trail = path.concat(key ? [key] : [])
  return trail.length > 0 ? "\"" + trail.join(" › ") + "\"" : "an item"
}

function readValue(raw, type, where, state) {
  if (type === "application" && Array.isArray(raw.value)) {
    if (raw.value.length === 0 || raw.value.length > LIMITS.maxArgvItems) {
      pushWarning(state, "Skipped " + where + ": application argv must hold 1-" + LIMITS.maxArgvItems + " strings.")
      return null
    }
    var argv = []
    for (var i = 0; i < raw.value.length; i++) {
      var arg = raw.value[i]
      if (typeof arg !== "string" || arg.length > LIMITS.maxValueChars || hasNul(arg)) {
        pushWarning(state, "Skipped " + where + ": every argv entry must be a string.")
        return null
      }
      argv.push(arg)
    }
    return { argv: argv }
  }
  if (typeof raw.value !== "string" || raw.value.trim().length === 0) {
    pushWarning(state, "Skipped " + where + ": \"" + type + "\" needs a non-empty string value.")
    return null
  }
  if (raw.value.length > LIMITS.maxValueChars) {
    pushWarning(state, "Skipped " + where + ": value is longer than " + LIMITS.maxValueChars + " characters.")
    return null
  }
  if (hasNul(raw.value)) {
    pushWarning(state, "Skipped " + where + ": value contains a NUL character.")
    return null
  }
  return { value: raw.value }
}

function normalizeItem(raw, depth, path, state) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    pushWarning(state, "Skipped an entry in " + describeItem(path) + ": not an object.")
    return null
  }
  var rawKey = typeof raw.key === "string" ? raw.key : ""
  var keyLabel = cleanText(rawKey, LIMITS.maxKeyChars) || "?"
  var where = describeItem(path, keyLabel)

  var type = typeof raw.type === "string" ? raw.type : (Array.isArray(raw.actions) ? "group" : "")
  if (ACTION_TYPES.indexOf(type) === -1) {
    pushWarning(state, "Skipped " + where + ": unknown type \"" + describeValue(raw.type) + "\".")
    return null
  }

  var key = normalizeConfigKey(rawKey)
  if (!key) {
    pushWarning(state, "Skipped " + where + ": key must be one character or a key name such as \"space\".")
    return null
  }
  if (RESERVED_KEYS[key]) {
    pushWarning(state, "Skipped " + where + ": " + key + " is reserved for the guide.")
    return null
  }

  var item = { key: key, type: type, label: cleanText(raw.label, LIMITS.maxLabelChars) }
  if (typeof raw.icon === "string" && raw.icon.trim()) item.icon = raw.icon.trim()
  if (typeof raw.shortcutHint === "string" && raw.shortcutHint.trim()) item.shortcutHint = cleanText(raw.shortcutHint, LIMITS.maxHintChars)

  if (type === "group") {
    if (!Array.isArray(raw.actions)) {
      pushWarning(state, "Skipped " + where + ": a group needs an \"actions\" array.")
      return null
    }
    if (depth >= LIMITS.maxDepth) {
      pushWarning(state, "Skipped " + where + ": groups nest deeper than " + LIMITS.maxDepth + " levels.")
      return null
    }
    state.total++
    item.actions = normalizeActions(raw.actions, depth + 1, path.concat([key]), state)
    return item
  }

  var value = readValue(raw, type, where, state)
  if (!value) return null
  state.total++
  if (value.argv) item.argv = value.argv
  else item.value = value.value
  if (type === "shortcut") item.unsupported = true
  return item
}

function normalizeActions(list, depth, path, state) {
  var out = []
  var seen = ({})
  if (list.length > LIMITS.maxItemsPerGroup) {
    pushWarning(state, "Only the first " + LIMITS.maxItemsPerGroup + " items of " + describeItem(path) + " are shown.")
  }
  var count = Math.min(list.length, LIMITS.maxItemsPerGroup)
  for (var i = 0; i < count; i++) {
    if (state.total >= LIMITS.maxTotalItems) {
      if (!state.totalWarned) {
        state.totalWarned = true
        pushWarning(state, "Stopped after " + LIMITS.maxTotalItems + " items in total.")
      }
      break
    }
    // Check duplicates before normalizing so a skipped group's children
    // are neither walked nor counted.
    var raw = list[i]
    var rawKey = raw && typeof raw === "object" ? normalizeConfigKey(raw.key) : ""
    if (rawKey && Object.prototype.hasOwnProperty.call(seen, rawKey)) {
      pushWarning(state, "Skipped " + describeItem(path, rawKey) + ": the key is already used in this group.")
      continue
    }
    var item = normalizeItem(raw, depth, path, state)
    if (!item) continue
    seen[item.key] = true
    out.push(item)
  }
  return out
}

var DEFAULT_CONFIG_DISPLAY_PATH = "~/.config/keywink/config.json"

// A JSON syntax error as the footer shows it. QML's engine only says
// "JSON.parse: Parse error", so that case points at a tool that shows the
// line; a parser that names the problem keeps its detail.
function formatJsonError(error, displayPath) {
  var path = typeof displayPath === "string" && displayPath ? displayPath : DEFAULT_CONFIG_DISPLAY_PATH
  var message = ""
  try {
    message = error && typeof error.message === "string" ? error.message : (typeof error === "string" ? error : "")
  } catch (e) {
    message = ""
  }
  var detail = cleanText(message, LIMITS.maxErrorChars).replace(/^JSON\.parse:\s*/i, "")
  if (!detail || /^(parse error|syntax error)\.?$/i.test(detail)) {
    return shorten("Invalid JSON in config.json (check with: jq . " + path + ")", LIMITS.maxErrorChars)
  }
  return shorten("Invalid JSON in config.json: " + detail, LIMITS.maxErrorChars)
}

// Validate a Keywink JSON configuration. Returns { ok, root, warnings,
// error, isStarter }; on failure root is null and error is plain text.
// `displayPath` only shapes error messages.
function parseConfig(rawText, displayPath) {
  if (typeof rawText !== "string") return makeResult(false, null, [], "The configuration could not be read.", false)
  // Every UTF-16 unit is at least one UTF-8 byte, so the cheap length test
  // settles most oversized files before counting bytes.
  if (rawText.length > LIMITS.maxConfigBytes || utf8ByteLength(rawText) > LIMITS.maxConfigBytes) {
    return makeResult(false, null, [], "The configuration is larger than " + Math.round(LIMITS.maxConfigBytes / 1024) + " KiB.", false)
  }
  var text = rawText.charCodeAt(0) === 0xFEFF ? rawText.slice(1) : rawText
  if (text.trim().length === 0) return makeResult(false, null, [], "The configuration file is empty.", false)

  var data
  try {
    data = JSON.parse(text)
  } catch (e) {
    return makeResult(false, null, [], formatJsonError(e, displayPath), false)
  }

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return makeResult(false, null, [], "The configuration must be a JSON object with an \"actions\" array.", false)
  }
  if (data.type !== undefined && data.type !== "group") {
    return makeResult(false, null, [], "The root \"type\" must be \"group\".", false)
  }
  if (!Array.isArray(data.actions)) {
    return makeResult(false, null, [], "The root needs an \"actions\" array.", false)
  }

  var state = { warnings: [], total: 0, totalWarned: false }
  var root = { key: "", type: "group", label: cleanText(data.label, LIMITS.maxLabelChars), actions: normalizeActions(data.actions, 0, [], state) }
  return makeResult(true, root, state.warnings, "", false)
}

// The built-in starter, run through the same validation as a user file.
function starterConfig() {
  var result = parseConfig(JSON.stringify(defaultConfig()))
  result.isStarter = true
  return result
}

function emptyRoot() {
  return { key: "", type: "group", label: "", actions: [] }
}

// ----------------------------------------------------------------- navigation

function findItem(group, key) {
  if (!group || !Array.isArray(group.actions)) return null
  var normalized = normalizeConfigKey(key)
  if (!normalized) return null
  for (var i = 0; i < group.actions.length; i++) {
    if (group.actions[i].key === normalized) return group.actions[i]
  }
  return null
}

// The item a typed key selects: the exact key first, then the same letter
// in the other case, so Caps Lock or a held Shift never silently misses.
function findBoundItem(group, key) {
  var exact = findItem(group, key)
  if (exact) return exact
  var normalized = normalizeConfigKey(key)
  if (codePoints(normalized).length !== 1) return null
  var lower = normalized.toLowerCase()
  var upper = normalized.toUpperCase()
  if (lower !== normalized) return findItem(group, lower)
  if (upper !== normalized) return findItem(group, upper)
  return null
}

// Walk `keys` from the root through groups. Stops at the first key that is
// missing or names an action. Returns { group, crumbs, keys, ok, action,
// missingKey, hints }: `keys` holds the keys actually walked, `action` the
// item a final key names when it is not a group, and `hints` the
// shortcutHint of each walked group.
function resolvePath(rootGroup, keysArray) {
  var group = rootGroup && Array.isArray(rootGroup.actions) ? rootGroup : emptyRoot()
  var keys = Array.isArray(keysArray) ? keysArray.slice(0, LIMITS.maxPathKeys) : []
  var crumbs = []
  var walked = []
  var hints = []
  function result(ok, action, missingKey) {
    return { group: group, crumbs: crumbs, keys: walked, ok: ok, action: action, missingKey: missingKey, hints: hints }
  }
  for (var i = 0; i < keys.length; i++) {
    var item = findItem(group, keys[i])
    if (!item) return result(false, null, describeValue(keys[i]))
    if (item.type !== "group") {
      var last = i === keys.length - 1
      return result(last, last ? item : null, last ? "" : describeValue(keys[i + 1]))
    }
    group = item
    walked.push(item.key)
    hints.push(item.shortcutHint || "")
    crumbs.push(extractIconAndLabel(item).label)
  }
  return result(true, null, "")
}

// Where an open() payload lands. Returns { keys, action, missingKey }:
// `keys` is the group to show and `action` the item to run at once, if any.
// A "group" payload only ever opens a group: when its key names an action,
// nothing runs and the guide opens at the root. A "path" runs its final
// action unless the payload says "execute": false.
function resolveJump(rootGroup, payload) {
  var none = { keys: [], action: null, missingKey: "" }
  if (!payload || (payload.kind !== "group" && payload.kind !== "path")) return none
  var target = resolvePath(rootGroup, payload.keys)
  if (payload.kind === "group") {
    if (target.action) return { keys: [], action: null, missingKey: target.action.key }
    return { keys: target.keys, action: null, missingKey: target.ok ? "" : target.missingKey }
  }
  return {
    keys: target.keys,
    action: target.action && payload.execute ? target.action : null,
    missingKey: target.ok ? "" : target.missingKey
  }
}

// The item at `keys` in a freshly loaded config when it still matches
// `item` (same key, type, and value), otherwise null. Keeps "repeat" from
// running something the user has since changed or removed.
function revalidateAction(rootGroup, keys, item) {
  if (!item || typeof item !== "object" || !Array.isArray(keys) || keys.length === 0) return null
  var target = resolvePath(rootGroup, keys)
  var found = target.action
  if (!found || found.type !== item.type || found.key !== item.key) return null
  if (JSON.stringify(found.value) !== JSON.stringify(item.value)) return null
  if (JSON.stringify(found.argv) !== JSON.stringify(item.argv)) return null
  return found
}

// What a key press in the guide does, in order: Escape and Backspace, then
// a key the group binds, then the arrows and Enter for whatever the config
// leaves free. `key` comes from normalizeKey, with Left and Right already
// mirrored for right-to-left layouts. Held keys only repeat Up and Down.
// Returns { kind, item, delta } with kind one of "dismiss", "back",
// "activate", "move", "enterSelected", "activateSelected", "unbound", or
// "ignore".
function keyIntent(group, key, isAutoRepeat) {
  var intent = { kind: "ignore", item: null, delta: 0 }
  if (!key) return intent
  if (key === "escape" || key === "backspace") {
    if (!isAutoRepeat) intent.kind = key === "escape" ? "dismiss" : "back"
    return intent
  }
  var bound = findBoundItem(group, key)
  if (bound) {
    if (!isAutoRepeat) {
      intent.kind = "activate"
      intent.item = bound
    }
    return intent
  }
  if (key === "up" || key === "down") {
    intent.kind = "move"
    intent.delta = key === "up" ? -1 : 1
    return intent
  }
  if (isAutoRepeat) return intent
  if (key === "left") intent.kind = "back"
  else if (key === "right") intent.kind = "enterSelected"
  else if (key === "enter") intent.kind = "activateSelected"
  else intent.kind = "unbound"
  return intent
}

// The path one level up; the root stays the root.
function parentPath(keys) {
  return Array.isArray(keys) && keys.length > 0 ? keys.slice(0, keys.length - 1) : []
}

// Row view models for the Key Guide card.
function buildRows(group) {
  var items = group && Array.isArray(group.actions) ? group.actions : []
  return items.map(function(item) {
    var display = extractIconAndLabel(item)
    return {
      key: item.key,
      keyGlyph: displayKeyGlyph(item.key),
      icon: display.icon,
      iconIsEmoji: display.iconIsEmoji,
      label: display.label,
      hint: item.shortcutHint || "",
      isGroup: item.type === "group",
      type: item.type,
      disabled: item.unsupported === true
    }
  })
}

// Right-hand header trail: "✦ S › r" after a group shortcut whose group
// carries the hint "✦ S", "s › r" after typing. Empty at the root. Long
// trails keep their last keys behind a leading "…".
function sequenceTrail(keys, viaShortcut, shortcutHint) {
  if (!Array.isArray(keys) || keys.length === 0) return ""
  var hint = typeof shortcutHint === "string" ? cleanText(shortcutHint, LIMITS.maxHintChars) : ""
  var parts = keys.map(function(key, index) {
    return index === 0 && viaShortcut && hint ? hint : displayKeyGlyph(key)
  })
  if (parts.length > LIMITS.maxTrailParts) parts = ["…"].concat(parts.slice(parts.length - (LIMITS.maxTrailParts - 1)))
  return parts.join(" › ")
}

// Decode an open() payload. Returns { kind, keys, execute, viaShortcut,
// error } where kind is "root", "group", "path", "repeat" or "reload".
// {"group": "s"} only navigates; {"path": [...]} may run its final action.
function parsePayload(payloadJson) {
  var result = { kind: "root", keys: [], execute: true, viaShortcut: false, error: "" }
  var raw = typeof payloadJson === "string" ? payloadJson.trim() : ""
  if (!raw) return result
  if (raw.length > 4096) {
    result.error = "Payload is too large."
    return result
  }
  var data
  try {
    data = JSON.parse(raw)
  } catch (e) {
    result.error = "Payload is not valid JSON."
    return result
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    result.error = "Payload must be a JSON object."
    return result
  }
  if (data.action === "repeat" || data.action === "reload") {
    result.kind = data.action
    return result
  }
  if (data.action !== undefined) {
    result.error = "Unknown payload action."
    return result
  }
  var keys = null
  var kind = ""
  if (data.group !== undefined && data.path !== undefined) {
    result.error = "Payload must use either \"group\" or \"path\"."
    return result
  }
  if (typeof data.group === "string") {
    keys = [data.group]
    kind = "group"
  } else if (data.group !== undefined) {
    result.error = "Payload group must be one key."
    return result
  } else if (Array.isArray(data.path)) {
    keys = data.path
    kind = "path"
  }
  if (keys === null) return result
  if (keys.length > LIMITS.maxPathKeys) {
    result.error = "Payload path is too deep."
    return result
  }
  var normalized = []
  for (var i = 0; i < keys.length; i++) {
    var key = normalizeConfigKey(keys[i])
    if (!key) {
      result.error = "Payload path holds an invalid key."
      return result
    }
    normalized.push(key)
  }
  result.kind = kind
  result.keys = normalized
  result.viaShortcut = normalized.length > 0
  result.execute = kind === "path" && data.execute !== false
  return result
}

// ----------------------------------------------------------------- actions

// Simple word splitting for application values: whitespace separates words,
// single or double quotes group them. No expansion of any kind happens.
function splitWords(value) {
  var words = []
  var current = ""
  var quote = ""
  var started = false
  for (var i = 0; i < value.length; i++) {
    var ch = value[i]
    if (quote) {
      if (ch === quote) quote = ""
      else current += ch
    } else if (ch === "'" || ch === "\"") {
      quote = ch
      started = true
    } else if (/\s/.test(ch)) {
      if (started) words.push(current)
      current = ""
      started = false
    } else {
      current += ch
      started = true
    }
  }
  if (quote) return null
  if (started) words.push(current)
  return words
}

function expandHome(path, homeDir) {
  if (path === "~") return homeDir
  if (path.indexOf("~/") === 0) return homeDir.replace(/\/+$/, "") + path.slice(1)
  return path
}

var OMARCHY_TOKEN = /^[A-Za-z0-9._:=,+@%\/-]+$/
var URL_SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/
var BLOCKED_URL_SCHEMES = { javascript: true, data: true, vbscript: true }

function execError(message) {
  return { kind: "none", command: "", argv: [], error: message }
}

// How to run an action. Returns { kind: "shell"|"argv"|"none", command,
// argv, error }. Only `command` produces a shell string; everything else is
// an argv vector whose entries are never re-parsed.
function buildActionExec(item, homeDir) {
  if (!item || typeof item !== "object") return execError("Nothing to run.")
  var type = item.type
  var value = typeof item.value === "string" ? item.value : ""
  var home = typeof homeDir === "string" ? homeDir : ""

  switch (type) {
  case "group":
    return execError("Groups open; they do not run.")

  case "command":
    if (!value.trim()) return execError("The command is empty.")
    if (hasNul(value)) return execError("The command contains a NUL character.")
    return { kind: "shell", command: value, argv: [], error: "" }

  case "application": {
    var argv = Array.isArray(item.argv) ? item.argv.slice() : null
    if (!argv) {
      var trimmed = value.trim()
      if (/^\/(System\/)?Applications\/.*\.app\/?$/.test(trimmed) || /\.app\/?$/.test(trimmed)) {
        return execError("macOS app bundles do not run here; use a .desktop id or a command name.")
      }
      // Split first: "code report.desktop" is a command with an argument.
      // A desktop file path with spaces needs quotes or an argv array.
      argv = splitWords(trimmed)
      if (argv === null) return execError("The application value has an unclosed quote.")
    }
    if (argv.length === 0) return execError("The application value is empty.")
    if (argv.length > LIMITS.maxArgvItems) return execError("The application has too many arguments.")
    for (var i = 0; i < argv.length; i++) {
      if (typeof argv[i] !== "string" || hasNul(argv[i])) return execError("The application arguments are invalid.")
    }
    if (!argv[0]) return execError("The application value is empty.")
    if (argv[0].charAt(0) === "-") return execError("The application must not start with \"-\".")
    if (/\.desktop$/.test(argv[0]) && argv.length === 1 && !/^(\/[^\u0000]+|[A-Za-z0-9._@+-]+)\.desktop$/.test(argv[0])) {
      return execError("The desktop entry id is invalid.")
    }
    return { kind: "argv", command: "", argv: ["uwsm-app", "--"].concat(argv), error: "" }
  }

  case "url": {
    var url = value.trim()
    if (!url || url.length > LIMITS.maxUrlChars) return execError("The URL is empty or too long.")
    if (/\s/.test(url) || hasControlChars(url)) return execError("The URL contains spaces or control characters.")
    var scheme = URL_SCHEME.exec(url)
    if (!scheme) return execError("The URL needs a scheme such as https://.")
    if (BLOCKED_URL_SCHEMES[scheme[1].toLowerCase()]) return execError("The URL scheme \"" + scheme[1] + "\" is not allowed.")
    return { kind: "argv", command: "", argv: ["xdg-open", url], error: "" }
  }

  case "folder": {
    var raw = value.trim()
    if (!raw) return execError("The folder path is empty.")
    if ((raw === "~" || raw.indexOf("~/") === 0) && !home) return execError("The home folder is unknown.")
    var path = expandHome(raw, home)
    if (path.charAt(0) !== "/") return execError("The folder path must start with / or ~/.")
    if (hasControlChars(path)) return execError("The folder path contains control characters.")
    return { kind: "argv", command: "", argv: ["xdg-open", path], error: "" }
  }

  case "omarchy": {
    var tokens = value.trim().split(/\s+/)
    if (tokens[0] === "omarchy") tokens = tokens.slice(1)
    if (tokens.length === 0 || !tokens[0]) return execError("The Omarchy command is empty.")
    if (tokens.length > LIMITS.maxArgvItems) return execError("The Omarchy command is too long.")
    if (tokens[0].charAt(0) === "-") return execError("The Omarchy command must start with a subcommand.")
    for (var t = 0; t < tokens.length; t++) {
      if (!OMARCHY_TOKEN.test(tokens[t])) return execError("Omarchy commands take plain words; use a \"command\" item for shell syntax.")
    }
    return { kind: "argv", command: "", argv: ["omarchy"].concat(tokens), error: "" }
  }

  case "text":
    // Copy, never type: typing could land in the wrong window, collide with
    // modifiers still held, or turn a newline into Enter.
    if (!value) return execError("The text is empty.")
    if (hasNul(value)) return execError("The text contains a NUL character.")
    return { kind: "argv", command: "", argv: ["wl-copy", "--", value], error: "" }

  case "shortcut":
    return execError("Shortcut actions are not supported on Omarchy yet.")

  default:
    return execError("Unknown action type.")
  }
}

// ----------------------------------------------------------------- bar widget

var PLUGIN_ID = "io.github.niklas-heer.keywink"
var MAX_SUMMARY_HINTS = 6
// bindings.lua is only searched for the plugin id; a larger file is read up
// to this many UTF-16 units.
var MAX_BINDINGS_CHARS = 1048576

// Counts for the bar popup's status line: every group and action below the
// root, plus the shortcut hints of the top-level items in config order.
// Works on a root from parseConfig() or starterConfig(); anything else
// counts as empty. The walk is iterative and bounded by LIMITS, so a
// hand-built tree cannot run it away.
function summarizeConfig(rootGroup) {
  var summary = { groups: 0, actions: 0, hints: [] }
  if (!rootGroup || typeof rootGroup !== "object" || !Array.isArray(rootGroup.actions)) return summary

  var top = rootGroup.actions
  for (var h = 0; h < top.length && summary.hints.length < MAX_SUMMARY_HINTS; h++) {
    var item = top[h]
    if (!item || typeof item.shortcutHint !== "string") continue
    var hint = cleanText(item.shortcutHint, LIMITS.maxHintChars)
    if (hint && summary.hints.indexOf(hint) === -1) summary.hints.push(hint)
  }

  var stack = [{ items: top, depth: 0 }]
  var visited = 0
  while (stack.length > 0) {
    var frame = stack.pop()
    for (var i = 0; i < frame.items.length; i++) {
      if (++visited > LIMITS.maxTotalItems) return summary
      var entry = frame.items[i]
      if (!entry || typeof entry !== "object") continue
      if (entry.type === "group") {
        summary.groups++
        if (Array.isArray(entry.actions) && frame.depth < LIMITS.maxDepth) {
          stack.push({ items: entry.actions, depth: frame.depth + 1 })
        }
      } else {
        summary.actions++
      }
    }
  }
  return summary
}

function luaLongBracketLevel(text, index) {
  // Returns the number of "=" in a long bracket opening at `index`
  // ("[[", "[=[", ...), or -1 when there is none.
  if (text.charAt(index) !== "[") return -1
  var j = index + 1
  while (text.charAt(j) === "=") j++
  return text.charAt(j) === "[" ? j - index - 1 : -1
}

// Lua source with every comment replaced by a space. Strings, including
// long strings, stay, so a comment marker inside a string is not a comment.
function stripLuaComments(source) {
  var text = typeof source === "string" ? source : ""
  var out = []
  var i = 0
  var n = text.length
  while (i < n) {
    var ch = text.charAt(i)
    if (ch === "-" && text.charAt(i + 1) === "-") {
      var level = luaLongBracketLevel(text, i + 2)
      if (level >= 0) {
        var close = "]" + new Array(level + 1).join("=") + "]"
        var end = text.indexOf(close, i + 2 + level + 2)
        i = end === -1 ? n : end + close.length
      } else {
        var newline = text.indexOf("\n", i)
        i = newline === -1 ? n : newline
      }
      out.push(" ")
      continue
    }
    if (ch === "\"" || ch === "'") {
      var start = i
      i++
      while (i < n) {
        var c = text.charAt(i)
        if (c === "\\") { i += 2; continue }
        if (c === ch || c === "\n") { i++; break }
        i++
      }
      out.push(text.slice(start, Math.min(i, n)))
      continue
    }
    var stringLevel = luaLongBracketLevel(text, i)
    if (stringLevel >= 0) {
      var closing = "]" + new Array(stringLevel + 1).join("=") + "]"
      var stop = text.indexOf(closing, i + stringLevel + 2)
      var next = stop === -1 ? n : stop + closing.length
      out.push(text.slice(i, next))
      i = next
      continue
    }
    out.push(ch)
    i++
  }
  return out.join("")
}

var PLUGIN_ID_CHAR = /[A-Za-z0-9._-]/

// Whether a Hyprland bindings.lua refers to the plugin outside comments.
// The id must stand on its own: "io.github.niklas-heer.keywink-dev" does
// not count as Keywink.
function hasKeywinkBindings(bindingsLuaText, pluginId) {
  if (typeof bindingsLuaText !== "string" || bindingsLuaText.length === 0) return false
  var id = typeof pluginId === "string" && pluginId ? pluginId : PLUGIN_ID
  var code = stripLuaComments(bindingsLuaText.slice(0, MAX_BINDINGS_CHARS))
  var from = 0
  while (true) {
    var at = code.indexOf(id, from)
    if (at === -1) return false
    var before = at > 0 ? code.charAt(at - 1) : ""
    var after = code.charAt(at + id.length)
    if (!PLUGIN_ID_CHAR.test(before) && !PLUGIN_ID_CHAR.test(after)) return true
    from = at + 1
  }
}

// A local file path from a file:// URL such as Qt.resolvedUrl() returns, or
// "" for anything that is not a local absolute path.
function localPathFromUrl(url) {
  var text = String(url === undefined || url === null ? "" : url)
  if (text.charAt(0) === "/") return hasControlChars(text) ? "" : text
  if (text.indexOf("file://") !== 0) return ""
  var rest = text.slice("file://".length)
  if (rest.charAt(0) !== "/") return ""
  var path
  try {
    path = rest.split("/").map(decodeURIComponent).join("/")
  } catch (e) {
    return ""
  }
  return hasControlChars(path) ? "" : path
}

// The path as shown to people, with the home folder abbreviated to "~".
function abbreviateHome(path, homeDir) {
  var text = typeof path === "string" ? path : ""
  if (!homeDir || typeof homeDir !== "string") return text
  if (text === homeDir) return "~"
  return text.indexOf(homeDir + "/") === 0 ? "~" + text.slice(homeDir.length) : text
}

var HYPER_SETUP_PROMPT =
  "Help me set up a Hyper key (Caps Lock held = Ctrl+Alt+Shift+Super, tapped = Escape) for Keywink on Omarchy using keyd. " +
  "First inspect my connected keyboards with hyprctl devices so we only remap the keyboard(s) that need it and do not interfere with programmable keyboards. " +
  "Check whether keyd is already installed or configured so nothing is overwritten, then walk me through installing, configuring, and enabling it step by step."

// Argv to hand Hyper key setup off to Omarchy's default coding agent without
// running any privileged command inside the plugin itself.
function buildHyperSetupArgv() {
  return ["omarchy", "agent", "prompt", HYPER_SETUP_PROMPT]
}
