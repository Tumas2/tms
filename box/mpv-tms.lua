-- The TMS box's video player controls (native/src-tauri/src/desktop/player.rs): drawn by mpv in TMS's look, like
-- the browser's player. At the top the show and the title; at the bottom the time, the bar and the
-- time left, with the subtitles and audio in use; in the middle play or pause. They show when the
-- video starts, pauses or jumps, or a button is pressed (script-message tms-show), and go after a few
-- seconds while playing. mpv's own messages are off (--osd-level=0).
local mp = require "mp"
local utils = require "mp.utils"

local W, H = 1920, 1080
local SHOW_FOR = 3.5
-- TMS's font, as plain regular and bold files (box/fonts/README.md).
local FONT = "TMS Figtree"
local RED = "373EF4" -- #f43e37, as BGR
local WHITE = "FFFFFF"
local GREY = "9A938B" -- #8b939a

local title = os.getenv("TMS_TITLE") or ""
local context = os.getenv("TMS_CONTEXT") or ""

local overlay = mp.create_osd_overlay("ass-events")
overlay.res_x, overlay.res_y = W, H
local shown_until = 0
local note, note_until = nil, 0

local function clock(seconds)
  if not seconds or seconds < 0 then seconds = 0 end
  seconds = math.floor(seconds + 0.5)
  local h, m, s = math.floor(seconds / 3600), math.floor(seconds % 3600 / 60), seconds % 60
  if h > 0 then return string.format("%d:%02d:%02d", h, m, s) end
  return string.format("%d:%02d", m, s)
end

local function escape(text)
  return (text:gsub("\\", "\\\\"):gsub("{", "\\{"):gsub("}", "\\}"):gsub("\n", " "))
end

-- A filled shape: alpha 00 = solid, FF = clear.
local function shape(color, alpha, drawing)
  return string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H%s&\\1a&H%s&\\p1}%s{\\p0}", color, alpha, drawing)
end

local function rect(x, y, w, h)
  return string.format("m %d %d l %d %d l %d %d l %d %d", x, y, x + w, y, x + w, y + h, x, y + h)
end

local function circle(cx, cy, r)
  local k = r * 0.5523
  return string.format("m %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d",
    cx, cy - r,
    cx + k, cy - r, cx + r, cy - k, cx + r, cy,
    cx + r, cy + k, cx + k, cy + r, cx, cy + r,
    cx - k, cy + r, cx - r, cy + k, cx - r, cy,
    cx - r, cy - k, cx - k, cy - r, cx, cy - r)
end

local function text(x, y, align, size, bold, color, value)
  return string.format("{\\an%d\\pos(%d,%d)\\fn%s\\fs%d\\b%d\\bord0\\shad0\\1c&H%s&\\1a&H00&}%s",
    align, x, y, FONT, size, bold and 700 or 400, color, escape(value))
end

-- A shade from the edge: darker at the edge, clear towards the middle.
local function shade(top, height)
  local out = {}
  local bands = 16
  for i = 0, bands - 1 do
    local y = top and i * height / bands or H - (i + 1) * height / bands
    local alpha = math.floor(0x50 + (0xFF - 0x50) * i / bands)
    table.insert(out, shape("000000", string.format("%02X", alpha), rect(0, math.floor(y), W, math.ceil(height / bands))))
  end
  return table.concat(out, "\n")
end

local LANGUAGES = {
  eng = "English", en = "English", swe = "Swedish", sv = "Swedish", nor = "Norwegian", nob = "Norwegian", no = "Norwegian",
  dan = "Danish", da = "Danish", fin = "Finnish", fi = "Finnish", ger = "German", deu = "German", de = "German",
  fre = "French", fra = "French", fr = "French", spa = "Spanish", es = "Spanish", ita = "Italian", it = "Italian",
  por = "Portuguese", pt = "Portuguese", dut = "Dutch", nld = "Dutch", nl = "Dutch", pol = "Polish", pl = "Polish",
  rus = "Russian", ru = "Russian", jpn = "Japanese", ja = "Japanese", kor = "Korean", ko = "Korean",
  chi = "Chinese", zho = "Chinese", zh = "Chinese", ara = "Arabic", ar = "Arabic", hin = "Hindi", tur = "Turkish",
}

-- "English", "English · Forced": the language's name and the track's own name when it says more.
local function track_name(kind)
  local id = mp.get_property(kind == "sub" and "sid" or "aid")
  if not id or id == "no" then return "Off" end
  for _, t in ipairs(mp.get_property_native("track-list") or {}) do
    if t.type == kind and t.selected then
      local language = t.lang and (LANGUAGES[t.lang:lower()] or t.lang) or nil
      local name = t.title
      if name and language and name:lower() ~= language:lower() and name:lower() ~= (t.lang or ""):lower() then
        return language .. " · " .. name
      end
      return language or name or ("Track " .. t.id)
    end
  end
  return "Off"
end

-- The buttons that switch subtitles and audio, drawn as the controller in use shows them (TMS_PAD, its
-- name): the left and top face buttons, which mpv-input.conf binds whatever they're called.
local pad = (os.getenv("TMS_PAD") or ""):lower()
local style = pad:find("n64") and "n64"
  or (pad:find("playstation") or pad:find("dualsense") or pad:find("dualshock") or pad:find("sony") or pad:find("ps%d")) and "ps"
  or (pad:find("switch") or pad:find("pro controller") or pad:find("joy%-con") or pad:find("nintendo")) and "switch"
  or "xbox"

local DARK = "1A1716" -- #16171a

local function triangle(cx, cy, r, direction)
  if direction == "left" then
    return string.format("m %d %d l %d %d l %d %d", cx - r, cy, cx + r * 0.7, cy - r, cx + r * 0.7, cy + r)
  end
  return string.format("m %d %d l %d %d l %d %d", cx, cy - r, cx + r, cy + r * 0.7, cx - r, cy + r * 0.7)
end

local function outline(color, drawing)
  return string.format("{\\an7\\pos(0,0)\\bord3\\shad0\\3c&H%s&\\1a&HFF&\\p1}%s{\\p0}", color, drawing)
end

-- A cross, for PlayStation's ✕: two bars corner to corner.
local function cross(cx, cy, r, t)
  return string.format("m %d %d l %d %d l %d %d l %d %d m %d %d l %d %d l %d %d l %d %d",
    cx - r, cy - r + t, cx - r + t, cy - r, cx + r, cy + r - t, cx + r - t, cy + r,
    cx + r - t, cy - r, cx + r, cy - r + t, cx - r + t, cy + r, cx - r, cy + r - t)
end

-- A face button, centred on cx, cy, by what it does here: "sub" (the left one), "audio" (the top
-- one), "play" (the bottom one: A on Xbox) or "back" (the right one: B on Xbox).
local function button(kind, cx, cy)
  local r = 19
  if style == "n64" and (kind == "sub" or kind == "audio") then
    -- The yellow C buttons, with their arrows.
    return shape("2DC8F5", "00", circle(cx, cy, r)) .. "\n" .. shape(DARK, "00", triangle(cx, cy, 8, kind == "sub" and "left" or "up"))
  elseif style == "ps" then
    local out = shape("3A3530", "00", circle(cx, cy, r)) .. "\n"
    if kind == "sub" then return out .. outline("C38BE8", rect(cx - 7, cy - 7, 14, 14)) end
    if kind == "audio" then return out .. outline("A1D94C", triangle(cx, cy + 1, 8, "up")) end
    if kind == "play" then return out .. shape("E8A67F", "00", cross(cx, cy, 8, 3)) end
    return out .. outline("6A6AF0", circle(cx, cy, 8))
  end
  -- Letters: Xbox's coloured ones, the N64's A and B, or the Switch's (the same places, other letters).
  local letters = {
    xbox = { sub = { "X", "D97C2B", WHITE }, audio = { "Y", "2BC5F5", DARK }, play = { "A", "1EC25D", WHITE }, back = { "B", "3F37E2", WHITE } },
    n64 = { play = { "A", "D65B2E", WHITE }, back = { "B", "4AA82B", WHITE } },
    switch = { sub = { "Y", "3A3530", WHITE }, audio = { "X", "3A3530", WHITE }, play = { "B", "3A3530", WHITE }, back = { "A", "3A3530", WHITE } },
  }
  local entry = letters[style][kind]
  local letter, fill, ink = entry[1], entry[2], entry[3]
  return shape(fill, "00", circle(cx, cy, r)) .. "\n" .. text(cx, cy + 1, 5, 26, true, ink, letter)
end

-- How wide a text is drawn, to put the buttons next to it (mpv works it out; remembered per text).
local measure = mp.create_osd_overlay("ass-events")
measure.res_x, measure.res_y = W, H
measure.hidden = true
measure.compute_bounds = true
local widths = {}
local function width(ass)
  if not widths[ass] then
    measure.data = ass
    local bounds = measure:update()
    widths[ass] = bounds and bounds.x1 and (bounds.x1 - bounds.x0) or 0
  end
  return widths[ass]
end

-- Bottom right: [button] Subtitles: …    [button] Audio: …, laid out from the right.
local function tracks_line(y)
  local out, right = {}, W - 200
  for _, kind in ipairs({ "audio", "sub" }) do
    local label = (kind == "sub" and "Subtitles: " or "Audio: ") .. track_name(kind)
    local w = width(text(0, 0, 7, 28, false, GREY, label))
    table.insert(out, text(right, y, 6, 28, false, GREY, label))
    table.insert(out, button(kind, right - w - 30, y))
    right = right - w - 90
  end
  return table.concat(out, "\n")
end

-- What plays next (TMS_NEXT_LABEL "Next episode", TMS_NEXT_TITLE), as in the browser's player: a card
-- 40 seconds before the end, counting down 10 seconds while playing (when autoplay is on,
-- TMS_AUTOPLAY), then the next one. A plays it now, B hides the card. Going on is the page's job:
-- "script-message tms-next" reaches the TV app's player (player.rs), which tells the page.
local NEXT_CARD_SECONDS = 40
local COUNTDOWN_SECONDS = 10
local next_label = os.getenv("TMS_NEXT_LABEL") or ""
local next_title = os.getenv("TMS_NEXT_TITLE") or ""
local autoplay = os.getenv("TMS_AUTOPLAY") ~= "no"
local next_hidden, next_gone = false, false
local countdown = nil -- seconds left, while counting
local card_keys = false

local function go_next()
  if next_gone then return end
  next_gone = true
  mp.commandv("script-message", "tms-next")
end

local function hide_card()
  next_hidden = true
  countdown = nil
end

-- The film's length: TMS's own (TMS_LENGTH) when given, since with the file's index mpv only learns the length as it
-- reads, and the bar's end time and size would keep changing; else mpv's.
local KNOWN_LENGTH = tonumber(os.getenv("TMS_LENGTH") or "")
local function length()
  if KNOWN_LENGTH and KNOWN_LENGTH > 0 then return KNOWN_LENGTH end
  return mp.get_property_number("duration")
end

local function card_wanted()
  if next_title == "" or next_hidden or next_gone then return false end
  local position = mp.get_property_number("time-pos")
  local duration = length()
  return position and duration and duration > 0 and duration - position <= NEXT_CARD_SECONDS
end

-- While the card shows, A and B are its buttons (in place of play/pause and leaving).
local function card_bindings(on)
  if on == card_keys then return end
  card_keys = on
  local play = { "ENTER", "KP_ENTER", "GAMEPAD_ACTION_DOWN" }
  local back = { "ESC", "BS", "GAMEPAD_ACTION_RIGHT" }
  for i, key in ipairs(play) do
    if on then mp.add_forced_key_binding(key, "tms-next-play-" .. i, go_next) else mp.remove_key_binding("tms-next-play-" .. i) end
  end
  for i, key in ipairs(back) do
    if on then mp.add_forced_key_binding(key, "tms-next-hide-" .. i, hide_card) else mp.remove_key_binding("tms-next-hide-" .. i) end
  end
end

local function short(value, most)
  if #value <= most then return value end
  return value:sub(1, most - 1):gsub("[\128-\191]*$", ""):gsub("%s+%S*$", "") .. "…"
end

local function rounded(x, y, w, h, r)
  return string.format("m %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d",
    x + r, y, x + w - r, y, x + w, y, x + w, y, x + w, y + r, x + w, y + h - r, x + w, y + h, x + w, y + h, x + w - r, y + h,
    x + r, y + h, x, y + h, x, y + h, x, y + h - r, x, y + r, x, y, x, y, x + r, y)
end

-- The card, bottom right above the bar.
local function next_card()
  local out = {}
  local cw, ch = 620, 190
  local x, y = W - 80 - cw, 700
  table.insert(out, shape("312C2A", "10", rounded(x, y, cw, ch, 14)))
  table.insert(out, text(x + 32, y + 28, 7, 28, false, GREY, next_label ~= "" and next_label or "Next"))
  table.insert(out, text(x + 32, y + 64, 7, 38, true, WHITE, short(next_title, 30)))
  -- [A] Play in 7   [B] Hide
  local by = y + 148
  local play = countdown and string.format("Play in %d", countdown) or "Play now"
  local pw = width(text(0, 0, 7, 30, true, WHITE, play)) + 96
  table.insert(out, shape(RED, "00", rounded(x + 32, by - 28, pw, 56, 28)))
  table.insert(out, button("play", x + 32 + 34, by))
  table.insert(out, text(x + 32 + 64, by, 4, 30, true, WHITE, play))
  local hx = x + 32 + pw + 18
  local hw = width(text(0, 0, 7, 30, true, WHITE, "Hide")) + 96
  table.insert(out, shape("443D3A", "00", rounded(hx, by - 28, hw, 56, 28)))
  table.insert(out, button("back", hx + 34, by))
  table.insert(out, text(hx + 64, by, 4, 30, true, WHITE, "Hide"))
  return table.concat(out, "\n")
end

-- Each second: the countdown, while playing.
mp.add_periodic_timer(1, function()
  if not card_wanted() then
    countdown = nil
    return
  end
  if not autoplay or mp.get_property_native("pause") then return end
  if countdown == nil then
    countdown = COUNTDOWN_SECONDS
  else
    countdown = countdown - 1
    if countdown <= 0 then go_next() end
  end
end)

-- Subtitles go up while the controls show, above the bar (in mpv's 720-high units).
local raised = nil
local function raise_subtitles(up)
  if up == raised then return end
  raised = up
  mp.set_property_number("sub-margin-y", up and 150 or 22)
end

local function render()
  local now = mp.get_time()
  local paused = mp.get_property_native("pause")
  local loading = mp.get_property_native("paused-for-cache") or mp.get_property_native("seeking")
  local visible = paused or now < shown_until
  local lines = {}

  if visible then
    table.insert(lines, shade(true, 240))
    table.insert(lines, shade(false, 300))
    local y = 60
    if context ~= "" then
      table.insert(lines, text(80, y, 7, 32, false, GREY, context))
      y = y + 44
    end
    table.insert(lines, text(80, y, 7, 52, true, WHITE, title))

    -- The bar: the track, how far it has loaded, how far it has played, the knob.
    local position = mp.get_property_number("time-pos") or 0
    local duration = length() or 0
    local x, w, by = 200, W - 400, 960
    local played = duration > 0 and math.min(1, position / duration) or 0
    local cache = mp.get_property_native("demuxer-cache-state")
    local loaded = played
    if cache and cache["cache-end"] and duration > 0 then loaded = math.max(played, math.min(1, cache["cache-end"] / duration)) end
    table.insert(lines, shape("FFFFFF", "B0", rect(x, by - 3, w, 6)))
    table.insert(lines, shape("FFFFFF", "80", rect(x, by - 3, math.floor(w * loaded), 6)))
    table.insert(lines, shape(RED, "00", rect(x, by - 3, math.floor(w * played), 6)))
    table.insert(lines, shape(RED, "00", circle(x + math.floor(w * played), by, 13)))
    table.insert(lines, text(160, by, 6, 38, true, WHITE, clock(position)))
    table.insert(lines, text(W - 160, by, 4, 38, true, WHITE, "-" .. clock(duration - position)))
    table.insert(lines, tracks_line(1018))

    -- The middle: play when paused, pause while playing.
    local cx, cy = W / 2, H / 2
    table.insert(lines, shape("FFFFFF", "D8", circle(cx, cy, 72)))
    if paused then
      table.insert(lines, shape(WHITE, "00", string.format("m %d %d l %d %d l %d %d", cx - 22, cy - 34, cx + 36, cy, cx - 22, cy + 34)))
    else
      table.insert(lines, shape(WHITE, "00", rect(cx - 26, cy - 32, 18, 64)))
      table.insert(lines, shape(WHITE, "00", rect(cx + 8, cy - 32, 18, 64)))
    end
  end

  raise_subtitles(visible)
  local card = card_wanted()
  card_bindings(card)
  if card then table.insert(lines, next_card()) end

  if loading and not paused then
    table.insert(lines, text(W / 2, H / 2 + 120, 8, 34, true, WHITE, "Loading…"))
  end
  if note and now < note_until then
    table.insert(lines, shape("FFFFFF", "D8", rect(W / 2 - 330, 150, 660, 80)))
    table.insert(lines, text(W / 2, 190, 5, 36, true, WHITE, note))
  end

  overlay.data = table.concat(lines, "\n")
  overlay:update()
end

local function show(seconds)
  shown_until = mp.get_time() + (seconds or SHOW_FOR)
  render()
end

mp.register_script_message("tms-show", function() show() end)
-- After switching subtitles or audio: say which one is on now.
mp.register_script_message("tms-track", function(kind)
  note = (kind == "sub" and "Subtitles: " or "Audio: ") .. track_name(kind)
  note_until = mp.get_time() + 2.5
  show()
end)
-- The user's audio language (TMS_AUDIO_LANG, codes like "en,eng"): the first track in it that isn't a
-- commentary, as the browser's player does (app/ui/public/languages.ts). None: the file's default stays.
local audio_codes = {}
for code in (os.getenv("TMS_AUDIO_LANG") or ""):gmatch("[^,]+") do audio_codes[code:lower()] = true end

local function pick_audio()
  local first, plain
  for _, t in ipairs(mp.get_property_native("track-list") or {}) do
    local lang = t.type == "audio" and t.lang and t.lang:lower():match("^[a-z]+")
    if lang and audio_codes[lang] then
      first = first or t
      if not plain and not (t.title or ""):lower():find("comment") then plain = t end
    end
  end
  local pick = plain or first
  if pick and not pick.selected then mp.set_property_number("aid", pick.id) end
end

mp.register_event("file-loaded", function()
  pick_audio()
  show(5)
end)
mp.register_event("seek", function() show() end)
mp.observe_property("pause", "bool", function() show() end)
mp.observe_property("paused-for-cache", "bool", function() render() end)
mp.add_periodic_timer(0.25, render)
