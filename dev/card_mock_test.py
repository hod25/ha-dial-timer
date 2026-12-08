"""Mock-hass tests for the Dial Timer card's device countdown mode (issue #17).

Run: python dev/card_mock_test.py custom_components/hourly_timer/frontend/hourly-timer-card.js
(needs `pip install playwright` and Chrome; not part of the pytest suite)
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

CARD = Path(sys.argv[1]).read_text(encoding="utf-8")

HARNESS = r"""
<html><body><div id="host"></div><script>
window.calls = [];
const iso = (ms) => new Date(ms).toISOString();
const mk = (id, state, attrs, ms) => ({ entity_id: id, state: String(state), attributes: attrs,
  last_changed: iso(ms ?? Date.now()), last_updated: iso(ms ?? Date.now()) });
window.setup = (opts) => {
  const unit = opts.unit || "s";
  const max = unit === "s" ? 86400 : 1440;
  const states = {
    "number.plug_countdown": mk("number.plug_countdown", opts.countdown ?? 0,
      { device_class: "duration", unit_of_measurement: unit, min: 0, max, step: 1, friendly_name: "Plug Countdown" },
      opts.countdownSince),
    "switch.plug_socket": mk("switch.plug_socket", opts.on ? "on" : "off", { friendly_name: "Plug Socket" }),
    "switch.plug_child_lock": mk("switch.plug_child_lock", "off", { friendly_name: "Plug Child lock" }),
    "switch.plug_socket_2": mk("switch.plug_socket_2", "off", { friendly_name: "Plug Socket 2" }),
    "number.boiler_timer_duration": mk("number.boiler_timer_duration", opts.boilerRunning ? 30 : 0,
      Object.assign({ target_entity: "switch.boiler", min: 0, max: 1440, step: 1, unit_of_measurement: "min" },
        opts.boilerRunning ? { ends_at: iso(Date.now() + 30 * 60000) } : {})),
    "switch.boiler": mk("switch.boiler", opts.boilerRunning ? "on" : "off", {}),
  };
  const entities = {
    "number.plug_countdown": { entity_id: "number.plug_countdown", device_id: "d1", entity_category: "config" },
    "switch.plug_socket": { entity_id: "switch.plug_socket", device_id: "d1" },
    "switch.plug_child_lock": { entity_id: "switch.plug_child_lock", device_id: "d1", entity_category: "config" },
    "switch.plug_socket_2": { entity_id: "switch.plug_socket_2", device_id: opts.twoSwitches ? "d1" : "d2" },
    "number.boiler_timer_duration": { entity_id: "number.boiler_timer_duration", device_id: "d9" },
  };
  window.H = { states, entities, language: "en", locale: { language: "en" },
    callService: async (domain, service, data) => {
      calls.push([domain, service, data.value ?? data.minutes ?? null]);
      const id = data.entity_id;
      if (domain === "number" && service === "set_value") window.put(id, String(data.value));
      if (domain === "switch") {
        const want = service === "turn_on" ? "on" : "off";
        setTimeout(() => window.put(id, want), opts.switchDelay ?? 300);
      }
      return {};
    } };
  const card = document.createElement("hourly-timer-card");
  card.setConfig(Object.assign({ entity: "number.plug_countdown", show_controls: true, show_presets: true,
    presets: [10], dial_step: 5 }, opts.config || {}));
  document.getElementById("host").appendChild(card);
  card.hass = window.H;
  window.card = card;
};
window.put = (id, state) => {
  const old = window.H.states[id];
  const now = Date.now();
  const s = { ...old, state, last_updated: iso(now), last_changed: old.state === state ? old.last_changed : iso(now) };
  window.H = { ...window.H, states: { ...window.H.states, [id]: s } };
  window.card.hass = window.H;
};
window.el = (id) => window.card.shadowRoot.getElementById(id);
window.click = (sel) => window.card.shadowRoot.querySelector(sel).click();
</script></body></html>
"""

results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")

    def fresh(opts):
        page = browser.new_page()
        page.set_content(HARNESS)
        page.add_script_tag(content=CARD)
        page.evaluate("(o) => setup(o)", opts)
        return page

    def calls(page):
        return page.evaluate("calls")

    # 1. Off, quick time 10 min: turn on, wait for on, then 600 s.
    pg = fresh({"on": False})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(1200)
    c = calls(pg)
    check("off+10min: turn_on then set 600", c == [["switch", "turn_on", None], ["number", "set_value", 600]], c)
    big = pg.evaluate("el('big').textContent")
    check("off+10min: shows countdown", big.startswith("10:00") or big.startswith("9:5"), big)
    # 1b. then stop: clear first, then off.
    pg.evaluate("calls.length = 0; el('stop').click()")
    pg.wait_for_timeout(800)
    c = calls(pg)
    check("running+stop: set 0 then turn_off", c == [["number", "set_value", 0], ["switch", "turn_off", None]], c)

    # 2. On, quick time: only the countdown.
    pg = fresh({"on": True})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("on+10min: only set 600", c == [["number", "set_value", 600]], c)
    # 2b. −: 10 → 5 min = 300 s, after the commit delay.
    pg.evaluate("calls.length = 0; el('minus').click()")
    pg.wait_for_timeout(1300)
    c = calls(pg)
    check("running+minus: about 300 s", len(c) == 1 and c[0][:2] == ["number", "set_value"] and 296 <= c[0][2] <= 300, c)
    # 2c. +: 5 → 10 min.
    pg.evaluate("calls.length = 0; el('plus').click()")
    pg.wait_for_timeout(1300)
    c = calls(pg)
    check("running+plus: about 600 s (keeps seconds)", len(c) == 1 and c[0][:2] == ["number", "set_value"] and 594 <= c[0][2] <= 600, c)

    # 2d. − below zero turns it off: clear first.
    pg.evaluate("calls.length = 0; el('minus').click(); el('minus').click(); el('minus').click()")
    pg.wait_for_timeout(1500)
    c = calls(pg)
    check("running+minus to 0: set 0 then turn_off", c == [["number", "set_value", 0], ["switch", "turn_off", None]], c)

    # 3. Manual on, center tap: off without touching the countdown (it's 0).
    pg = fresh({"on": True})
    sub = pg.evaluate("el('sub').textContent")
    check("manual: shows No timer", sub == "No timer", sub)
    pg.evaluate("el('center-tap').click()")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("manual+tap: just turn_off", c == [["switch", "turn_off", None]], c)

    # 4. Off with a pending countdown (would turn it on later): idle, tap clears it first.
    pg = fresh({"on": False, "countdown": 30})
    big = pg.evaluate("el('big').textContent")
    check("off+pending countdown: shows Off", big == "Off", big)
    pg.evaluate("el('center-tap').click()")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("pending+tap: set 0 then turn_on", c == [["number", "set_value", 0], ["switch", "turn_on", None]], c)

    # 5. Running countdown found on load: end from last_changed.
    import time
    since = int(time.time() * 1000) - 60_000
    pg = fresh({"on": True, "countdown": 600, "countdownSince": since})
    big = pg.evaluate("el('big').textContent")
    check("loaded running: 9:00 left", big.startswith("9:00") or big.startswith("8:59"), big)

    # 6. Minutes unit: 10 min = 10.
    pg = fresh({"on": True, "unit": "min"})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("min unit: set 10", c == [["number", "set_value", 10]], c)

    # 7. Two switches on the device: ask for target, no center tap.
    pg = fresh({"on": False, "twoSwitches": True})
    sub = pg.evaluate("el('sub').textContent")
    check("two switches: asks for target", "target" in sub, sub)
    # 7b. With target set it works.
    pg = fresh({"on": False, "twoSwitches": True, "config": {"target": "switch.plug_socket"}})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(1200)
    c = calls(pg)
    check("two switches+target: turn_on then 600", c == [["switch", "turn_on", None], ["number", "set_value", 600]], c)

    # 8. Device never reports on: error, no countdown sent.
    pg = fresh({"on": False, "switchDelay": 999999})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(6000)
    c = calls(pg)
    sub = pg.evaluate("el('sub').textContent")
    check("no on report: no countdown, error", c == [["switch", "turn_on", None]] and "Error" in sub, (c, sub))

    # 9. Regression: the integration's entity still gets minutes via set_value.
    pg = fresh({"config": {"entity": "number.boiler_timer_duration"}})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("integration entity: set 10 (minutes)", c == [["number", "set_value", 10]], c)

    # 10. Two switches, no target: nothing is sent, controls disabled.
    pg = fresh({"on": False, "twoSwitches": True})
    pg.evaluate("click('.chip')")
    pg.evaluate("el('plus').click()")
    pg.wait_for_timeout(1300)
    c = calls(pg)
    dis = pg.evaluate("card.shadowRoot.querySelector('.chip').disabled")
    check("two switches, no target: no calls, disabled", c == [] and dis, (c, dis))

    # 11. Hour unit: 10 min mustn't round to 0 (= off).
    pg = fresh({"on": True, "unit": "h"})
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("h unit: at least 1, not off", c == [["number", "set_value", 1]], c)

    # 12. Off with a pending countdown: says when it turns on.
    pg = fresh({"on": False, "countdown": 30})
    sub = pg.evaluate("el('sub').textContent")
    check("pending: Turns on at", sub.startswith("Turns on at"), sub)

    # 13. Editor swaps the entity: the cached target must not stick.
    pg = fresh({"on": False})
    pg.evaluate("card.setConfig({entity: 'number.boiler_timer_duration', show_presets: true, presets: [10]}); card.hass = H")
    pg.evaluate("click('.chip')")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("entity swap: integration path", c == [["number", "set_value", 10]], c)

    # 14-16. Integration entity regressions: stop, extend, center tap.
    pg = fresh({"boilerRunning": True, "config": {"entity": "number.boiler_timer_duration"}})
    pg.evaluate("el('minus').click()")
    pg.wait_for_timeout(1300)
    c = calls(pg)
    check("integration minus: hourly_timer.extend -5", c == [["hourly_timer", "extend", -5]], c)
    pg = fresh({"boilerRunning": True, "config": {"entity": "number.boiler_timer_duration"}})
    pg.evaluate("el('stop').click()")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("integration stop: set 0 only", c == [["number", "set_value", 0]], c)
    pg = fresh({"config": {"entity": "number.boiler_timer_duration"}})
    pg.evaluate("el('center-tap').click()")
    pg.wait_for_timeout(500)
    c = calls(pg)
    check("integration tap: turn_on only", c == [["switch", "turn_on", None]], c)

    browser.close()

for name, ok, detail in results:
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))
print(f"{sum(ok for _, ok, _ in results)}/{len(results)} passed")
