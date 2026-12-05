-- Keywink for Omarchy: append to ~/.config/hypr/bindings.lua, for example with
--   cat examples/bindings.lua >> ~/.config/hypr/bindings.lua
--
-- HYPER is all four modifiers at once. A keyboard rarely has a Hyper key, so
-- map one with keyd (see the README) or press the four keys together.
-- The guide shows "✦" for Hyper. Release Hyper before the next key: Hyprland
-- reads Hyper + C as its own screen recording shortcut.

local KEYWINK = "io.github.niklas-heer.keywink"
local HYPER = "CTRL + ALT + SHIFT + SUPER"

-- Summon Keywink with a JSON payload. The payloads are fixed strings here;
-- never build them from untrusted input.
local function keywink(payload)
  return "omarchy-shell shell summon " .. KEYWINK .. " '" .. payload .. "'"
end

-- Open the guide at the root. Pressing the shortcut again closes it.
o.bind(HYPER .. " + SPACE", "Keywink", { panel = KEYWINK })
o.bind("SUPER + SEMICOLON", "Keywink", { panel = KEYWINK })

-- Jump straight into a group, even when another group is open. A group
-- shortcut only opens the group; it never runs an action.
o.bind(HYPER .. " + G", "Keywink: Go to app", keywink('{"group":"g"}'))
o.bind(HYPER .. " + S", "Keywink: Capture", keywink('{"group":"s"}'))
o.bind(HYPER .. " + X", "Keywink: System", keywink('{"group":"x"}'))
o.bind(HYPER .. " + W", "Keywink: Windows", keywink('{"group":"w"}'))

-- Run the last action again without opening the guide.
o.bind(HYPER .. " + PERIOD", "Keywink: Repeat last action", keywink('{"action":"repeat"}'))

-- A path runs its final action directly. This one captures a region.
-- o.bind(HYPER .. " + R", "Keywink: Capture region", keywink('{"path":["s","c"]}'))
