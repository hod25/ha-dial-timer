/**
 * Dial Timer Card for Home Assistant
 *
 * A circular slider in a single card. The ring is a timeline starting now:
 * - the end handle (on the ring) sets how long the device stays on;
 * - the start handle (▶ on the outer track) delays the start to a later time.
 * Release to apply. Tapping the center turns the device on or off without a
 * timer (can be disabled with `center_tap: none`). While running or scheduled, the ring shows the remaining
 * time with a live countdown.
 *
 * `dial_scale: progressive` moves the first `fine_minutes` (15) one minute at a
 * time and the rest by `dial_step`, each step taking the same space on the ring.
 *
 * The ⏰ button (top corner) schedules a start at a clock time, such as
 * tomorrow at 06:30, past the ring's length (`show_start_at: false` hides it).
 *
 * While a timer runs or waits, −/+ add or take away one step from it, to the
 * second (the integration's `hourly_timer.extend` action).
 *
 * While the device is on, the card shows how long it has been on (from the
 * device's last state change; `show_on_time: false` hides it).
 *
 * A long press (on the dial's center or the tile) opens Home Assistant's
 * more-info dialog for the device, like the built-in cards. `hold_action`
 * takes Home Assistant's usual action config (`action: none` turns it off).
 *
 * The card is compact by default. `show_controls` adds −/+ buttons,
 * `show_presets` adds quick time chips and `show_hints` adds a help line.
 *
 * `layout: tile` shows a one-row tile instead (icon with a small progress ring,
 * name and countdown). Tapping it opens the dial in a popup, which shows −/+
 * and the quick times unless `show_controls` / `show_presets` are set to false.
 *
 * Works with the integration's `number.*_timer_duration` entity (recommended)
 * or with any `input_number` (without scheduling or countdown).
 *
 * It also drives a device's own countdown (a `number` with device class
 * `duration`, such as a Tuya socket's Countdown), so the device turns itself
 * off even if Home Assistant is down. The card links it to the device's switch
 * (found on the same device, or set with `target`), turns the switch on first,
 * converts the entity's unit (s/min/h) and clears the countdown whenever it
 * turns the switch off, so a countdown left behind can't turn it back on.
 */

(() => {
const CARD_VERSION = "3.6.0";
const DEFAULT_PRESETS = [15, 30, 60];

// Geometry (SVG user units). The ring is a 270° arc with the gap at the bottom.
const CX = 100;
const CY = 100;
const R = 80; // main ring (end handle)
const R_START = 101; // outer track (start handle)
const START_ANGLE = 135; // degrees, SVG coordinates (clockwise from +x)
const SWEEP = 270;
const COMMIT_DELAY = 800; // ms after the last change before it is applied
const MINUTE = 60000;
const UNIT_SECONDS = { s: 1, min: 60, h: 3600, d: 86400 };
// Domains a device countdown can belong to (the entity it turns on and off).
const TARGET_DOMAINS = ["switch", "light", "fan"];
const TARGET_WAIT = 5000; // ms to wait for the device to report it turned on
const HOLD_TIME = 500; // ms for a long press
const HOLD_SLOP = 10; // px the pointer may move during a long press

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);

const formatMinutes = (minutes) => {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
};

const formatCountdown = (seconds) => {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
};

/** A rough length of time for text: "<1 min", "25 min", "1 h 5 min", "2 d 3 h". */
const formatElapsed = (seconds) => {
  const m = Math.floor(Math.max(0, seconds) / 60);
  if (m < 1) return "<1 min";
  if (m < 24 * 60) return formatMinutes(m);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return h === 0 ? `${d} d` : `${d} d ${h} h`;
};

const formatClock = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** "Today", "Tomorrow" or a weekday, for a time within the next week. */
const formatDay = (ms) => {
  const day = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const diff = Math.round((day(ms) - day(Date.now())) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return new Date(ms).toLocaleDateString([], { weekday: "long" });
};

/** The next time the clock shows "HH:MM": today if it is still ahead, else tomorrow. */
const nextAt = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  // Only a time before the current minute moves to tomorrow: the current
  // minute starts now, the next one starts in under a minute.
  if (d.getTime() <= Date.now() - MINUTE) d.setDate(d.getDate() + 1);
  return d.getTime();
};

const pad2 = (n) => String(n).padStart(2, "0");

const polar = (angleDeg, radius) => {
  const a = (angleDeg * Math.PI) / 180;
  return [CX + radius * Math.cos(a), CY + radius * Math.sin(a)];
};

/** SVG path for the ring between fractions f0 and f1 (0..1). */
const arcPath = (f0, f1, radius = R) => {
  const a = Math.min(1, Math.max(0, f0));
  const b = Math.min(1, Math.max(0, f1));
  if (b - a <= 0.0005) return "";
  const [x1, y1] = polar(START_ANGLE + SWEEP * a, radius);
  const [x2, y2] = polar(START_ANGLE + SWEEP * b, radius);
  const large = SWEEP * (b - a) > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2}`;
};

class HourlyTimerCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    // What the user has chosen but Home Assistant hasn't confirmed yet:
    // { startAt: ms timestamp or null (= now), duration: minutes }
    this._preview = null;
    this._sending = false;
    this._drag = null; // { handle: "start" | "end", startAt, duration }
    this._commitTimer = null;
    this._previewTimeout = null;
    this._tick = null;
  }

  static getStubConfig(hass) {
    const entity = Object.keys(hass.states).find(
      (id) => id.startsWith("number.") && "target_entity" in hass.states[id].attributes
    );
    return { entity: entity || "" };
  }

  setConfig(config) {
    if (!config || !config.entity) {
      throw new Error("Please define an entity (the timer's number entity)");
    }
    const domain = config.entity.split(".")[0];
    if (domain !== "number" && domain !== "input_number") {
      throw new Error("The entity must be a number or input_number entity");
    }
    // A presets list the user wrote themselves means they want the chips
    // (cards configured before the compact default keep them).
    const userPresets = Array.isArray(config.presets) && config.presets.length > 0;
    this._rawConfig = config;
    this._autoTargetCache = null;
    this.config = {
      max_minutes: 240,
      dial_step: 5,
      center_tap: "toggle",
      layout: "dial",
      show_controls: false,
      show_presets: userPresets,
      show_hints: false,
      show_on_time: true,
      show_start_at: true,
      ...config,
      presets: Array.isArray(config.presets) ? config.presets : DEFAULT_PRESETS,
    };
    if (this.shadowRoot.firstChild) {
      this.shadowRoot.innerHTML = "";
      this._els = null;
    }
    if (this._hass) this.hass = this._hass;
  }

  set hass(hass) {
    this._hass = hass;
    if (!this.config) return;
    if (!this._els) {
      if (this._isTile) this._renderTile();
      else this._render();
    }
    this._update();
    if (this._popupCard) this._popupCard.hass = hass;
  }

  connectedCallback() {
    if (this._els) this._update();
  }

  disconnectedCallback() {
    this._stopTick();
    if (this._els && this._els.dialog && this._els.dialog.open) this._els.dialog.close();
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "entity", required: true, selector: { entity: { domain: ["number", "input_number"] } } },
        { name: "target", selector: { entity: { domain: TARGET_DOMAINS } } },
        { name: "title", selector: { text: {} } },
        {
          name: "layout",
          selector: { select: { mode: "box", options: [
            { value: "dial", label: "Dial" },
            { value: "tile", label: "Tile (opens the dial)" },
          ] } },
        },
        { name: "icon", selector: { icon: {} } },
        {
          type: "grid",
          name: "",
          schema: [
            { name: "max_minutes", selector: { number: { min: 10, max: 1440, step: 5, mode: "box", unit_of_measurement: "min" } } },
            { name: "dial_step", selector: { number: { min: 1, max: 60, step: 1, mode: "box", unit_of_measurement: "min" } } },
          ],
        },
        {
          name: "dial_scale",
          selector: { select: { mode: "dropdown", options: [
            { value: "linear", label: "Even steps" },
            { value: "progressive", label: "1-minute steps first, then the step above" },
          ] } },
        },
        {
          name: "center_tap",
          selector: { select: { mode: "dropdown", options: [
            { value: "toggle", label: "Turn on/off without a timer" },
            { value: "none", label: "Do nothing" },
          ] } },
        },
        { name: "show_controls", selector: { boolean: {} } },
        { name: "show_presets", selector: { boolean: {} } },
        { name: "show_hints", selector: { boolean: {} } },
        { name: "show_on_time", selector: { boolean: {} } },
        { name: "show_start_at", selector: { boolean: {} } },
        { name: "hold_action", selector: { ui_action: { default_action: "more-info" } } },
      ],
      computeLabel: (s) => ({
        entity: "Timer entity",
        target: "Device (for a device countdown)",
        title: "Title",
        layout: "Layout",
        icon: "Icon (tile)",
        max_minutes: "Ring length",
        dial_step: "Step",
        center_tap: "Tapping the center",
        dial_scale: "Ring scale",
        show_controls: "Show −/+ buttons",
        show_presets: "Show quick times",
        show_hints: "Show hints",
        show_on_time: "Show how long the device has been on",
        show_start_at: "Show the ⏰ button (turn on at a time)",
        hold_action: "Long press",
      })[s.name],
      computeHelper: (s) => ({
        show_presets: "Times come from the presets option (default 15, 30, 60 min)",
        target: "Only for a device's own countdown (e.g. a Tuya socket's Countdown). Found by itself when the device has one switch.",
      })[s.name],
    };
  }

  get _compact() {
    return !this.config.show_controls && !this.config.show_presets && !this.config.show_hints;
  }

  get _isTile() {
    return this.config.layout === "tile";
  }

  getCardSize() {
    if (this._isTile) return 1;
    return this._compact ? 4 : 6;
  }

  getGridOptions() {
    if (this._isTile) return { columns: 6, rows: 1, min_columns: 4, min_rows: 1 };
    return this._compact
      ? { columns: 6, rows: "auto", min_columns: 4 }
      : { columns: 12, rows: "auto", min_columns: 6 };
  }

  // ---------------------------------------------------------------------------
  // State helpers
  // ---------------------------------------------------------------------------

  get _stateObj() {
    return this._hass && this._hass.states[this.config.entity];
  }

  get _available() {
    const s = this._stateObj;
    return Boolean(s) && s.state !== "unavailable";
  }

  /** Scheduling needs the integration's entity (it has a target_entity attribute). */
  get _canSchedule() {
    const s = this._stateObj;
    return Boolean(s) && "target_entity" in s.attributes && this.config.entity.startsWith("number.");
  }

  /**
   * Seconds in one unit of the entity's value. The integration's entity and
   * input_number are minutes; another number (a device countdown) says its unit.
   */
  get _unitSeconds() {
    const s = this._stateObj;
    if (!s || "target_entity" in s.attributes || !this.config.entity.startsWith("number.")) return 60;
    return UNIT_SECONDS[s.attributes.unit_of_measurement] || 60;
  }

  /** The entity's max in minutes. */
  get _entityMaxMinutes() {
    const attrs = (this._stateObj && this._stateObj.attributes) || {};
    if (attrs.max === undefined || attrs.max === null) return 1440;
    return (Number(attrs.max) * this._unitSeconds) / 60 || 1440;
  }

  /** Largest value on the ring: the card option, capped by the entity's max. */
  get _max() {
    return Math.min(this._entityMaxMinutes, Number(this.config.max_minutes) || 240);
  }

  get _step() {
    const attrs = (this._stateObj && this._stateObj.attributes) || {};
    const entityStep = Math.ceil(((Number(attrs.step ?? 1) || 1) * this._unitSeconds) / 60);
    return Math.max(Number(this.config.dial_step) || 1, entityStep);
  }

  /** A device's own countdown (not the integration's entity), linked to the device it switches. */
  get _isDeviceCountdown() {
    const s = this._stateObj;
    return Boolean(s) && this.config.entity.startsWith("number.") && !("target_entity" in s.attributes) && Boolean(this._targetId);
  }

  /**
   * The switch, light or fan on the same device as a countdown entity, when
   * there is exactly one. `count` tells the card to ask for `target` instead.
   */
  _autoTarget() {
    const reg = this._hass && this._hass.entities;
    const s = this._stateObj;
    const own = reg && reg[this.config.entity];
    if (!own || !own.device_id || !s || s.attributes.device_class !== "duration") return { id: null, count: 0 };
    const cache = this._autoTargetCache;
    if (cache && cache.reg === reg && cache.entity === this.config.entity) return cache;
    const found = Object.values(reg).filter(
      (e) => e.device_id === own.device_id && !e.entity_category && !e.hidden &&
        TARGET_DOMAINS.includes(e.entity_id.split(".")[0])
    );
    this._autoTargetCache = {
      reg, entity: this.config.entity, id: found.length === 1 ? found[0].entity_id : null, count: found.length,
    };
    return this._autoTargetCache;
  }

  /**
   * A device countdown we can't link to its switch. Its value isn't minutes and
   * setting it while the device is off would turn it on, so the card sends nothing.
   */
  get _needsTarget() {
    const s = this._stateObj;
    return Boolean(s) && this.config.entity.startsWith("number.") && !("target_entity" in s.attributes) &&
      s.attributes.device_class === "duration" && !this._targetId;
  }

  /** When a device countdown will turn the device on (it is off), or null. */
  _pendingTurnOn() {
    const s = this._stateObj;
    if (!this._isDeviceCountdown || this._targetOn()) return null;
    const v = Number(s.state) || 0;
    if (v <= 0) return null;
    const since = new Date(s.last_changed).getTime();
    const at = (Number.isNaN(since) ? Date.now() : since) + v * this._unitSeconds * 1000;
    return at > Date.now() ? at : null;
  }

  /**
   * The timer as Home Assistant reports it.
   * mode: "idle" | "running" | "scheduled"; startAt/endAt are ms timestamps.
   */
  _entityTimer() {
    const s = this._stateObj;
    const now = Date.now();
    if (!s) return { mode: "idle" };
    const a = s.attributes;
    const endAt = a.ends_at ? new Date(a.ends_at).getTime() : null;
    const startAt = a.starts_at ? new Date(a.starts_at).getTime() : null;
    if (startAt && endAt && startAt > now) return { mode: "scheduled", startAt, endAt };
    if (endAt && endAt > now) return { mode: "running", startAt: now, endAt };
    if (this._isDeviceCountdown) {
      // The device reports the value it was set to and 0 when it ends, so the
      // end is counted from the last change (it resets if Home Assistant restarts).
      // A countdown while the device is off would turn it on: not a timer to show.
      const v = Number(s.state) || 0;
      if (v > 0 && this._targetOn()) {
        const since = new Date(s.last_changed).getTime();
        const end = (Number.isNaN(since) ? now : since) + v * this._unitSeconds * 1000;
        if (end > now) return { mode: "running", startAt: now, endAt: end };
      }
      return { mode: "idle" };
    }
    if (!a.ends_at && !("target_entity" in a)) {
      // input_number fallback: a non-zero value means running, no end time known.
      const v = Number(s.state) || 0;
      if (v > 0) {
        return { mode: "running", startAt: now, endAt: now + v * this._unitSeconds * 1000, approximate: true };
      }
    }
    return { mode: "idle" };
  }

  /**
   * The device the timer controls: the integration's target, or for a device
   * countdown the `target` option or the one switch on the same device.
   */
  get _targetId() {
    const s = this._stateObj;
    if (!s) return null;
    if (s.attributes.target_entity) return s.attributes.target_entity;
    if (!this.config.entity.startsWith("number.")) return null;
    return this.config.target || this._autoTarget().id;
  }

  get _centerTapEnabled() {
    return this.config.center_tap !== "none" && Boolean(this._targetId);
  }

  /** Whether the controlled device is on, including a toggle we just sent. */
  _targetOn() {
    const id = this._targetId;
    if (!id) return false;
    const t = this._hass.states[id];
    const real = Boolean(t) && !["off", "unavailable", "unknown"].includes(t.state);
    const pending = this._targetPending;
    if (pending) {
      if (Date.now() > pending.until || real === (pending.want === "on")) {
        this._targetPending = null;
      } else {
        return pending.want === "on";
      }
    }
    return real;
  }

  /**
   * Seconds the controlled device has been on, from its last state change,
   * or null when it is off, unknown or we just toggled it (the old time would show).
   */
  _onSeconds() {
    if (this.config.show_on_time === false || this._targetPending) return null;
    const id = this._targetId;
    const t = id && this._hass.states[id];
    if (!t || ["off", "unavailable", "unknown"].includes(t.state) || !t.last_changed) return null;
    const since = new Date(t.last_changed).getTime();
    if (Number.isNaN(since)) return null;
    return Math.max(0, (Date.now() - since) / 1000);
  }

  _toggleTarget(on) {
    const id = this._targetId;
    if (!id) return;
    this._targetPending = { want: on ? "on" : "off", until: Date.now() + 4000 };
    this._update();
    // On or off without a timer: clear a device countdown first, or it would
    // switch the device again later.
    const s = this._stateObj;
    const clear = this._isDeviceCountdown && Number(s.state) > 0
      ? this._hass.callService("number", "set_value", { entity_id: this.config.entity, value: 0 })
      : Promise.resolve();
    clear
      .then(() => this._hass.callService(id.split(".")[0], on ? "turn_on" : "turn_off", { entity_id: id }))
      .catch((err) => {
        this._targetPending = null;
        this._update();
        this._els.sub.textContent = `Error: ${err.message || err}`;
      });
  }

  /** What the ring shows: the preview while the user is choosing, else the entity. */
  _view() {
    const now = Date.now();
    if (this._preview) {
      const startAt = this._preview.startAt ?? now;
      return {
        mode: this._preview.duration === 0 ? "off" : this._preview.startAt ? "scheduled" : "running",
        preview: true,
        startAt,
        endAt: this._preview.endAt ?? startAt + this._preview.duration * MINUTE,
        duration: this._preview.duration,
        extend: this._preview.extend,
        device: Boolean(this._preview.device),
      };
    }
    const t = this._entityTimer();
    if (t.mode === "idle" && this._targetOn()) return { mode: "manual", preview: false };
    return { ...t, preview: false };
  }

  /** Round a timestamp to the step on the clock (e.g. 14:00, 14:05), never into the past. */
  _snapStart(ms) {
    const now = Date.now();
    const stepMs = this._stepAt((ms - now) / MINUTE) * MINUTE;
    const snapped = Math.round(ms / stepMs) * stepMs;
    return snapped - now < stepMs / 2 ? null : snapped;
  }

  _snapDuration(minutes, at = minutes) {
    const step = this._stepAt(at);
    return Math.max(0, Math.round(minutes / step) * step);
  }

  /**
   * `dial_scale: progressive`: the first `fine_minutes` move one minute at a
   * time, the rest by `dial_step`. Every step takes the same space on the ring.
   */
  get _progressive() {
    return this.config.dial_scale === "progressive" && this._step > 1 && this._max > this._fine;
  }

  get _fine() {
    return Math.max(1, Number(this.config.fine_minutes) || 15);
  }

  /** The step at a point on the ring; `dir` says which way a −/+ press goes. */
  _stepAt(minutes, dir = 0) {
    if (!this._progressive) return this._step;
    const fine = this._fine;
    if (dir < 0) return minutes <= fine ? 1 : this._step;
    return minutes < fine ? 1 : this._step;
  }

  /** Minutes from now → fraction of the ring (0..1). */
  _toFrac(minutes) {
    const max = this._max;
    const m = Math.min(max, Math.max(0, minutes));
    if (!this._progressive) return m / max;
    const fine = this._fine;
    const steps = (x) => Math.min(x, fine) + Math.max(0, x - fine) / this._step;
    return steps(m) / steps(max);
  }

  /** Fraction of the ring (0..1) → minutes from now. */
  _fromFrac(frac) {
    const max = this._max;
    if (!this._progressive) return frac * max;
    const fine = this._fine;
    const total = fine + (max - fine) / this._step;
    const st = Math.min(1, Math.max(0, frac)) * total;
    return st <= fine ? st : fine + (st - fine) * this._step;
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  _render() {
    const title = this.config.title ? escapeHtml(this.config.title) : "";
    const presets = (this.config.show_presets ? this.config.presets : [])
      .map((p) => `<button class="chip" type="button" data-minutes="${Number(p)}">${formatMinutes(p)}</button>`)
      .join("");

    // With −/+ shown, the stop button sits between them in the ring's opening.
    const stopButton = `<button class="stop" id="stop" type="button" title="Turn off" aria-label="Turn off" hidden>
      <svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"></rect></svg>
    </button>`;

    this.shadowRoot.innerHTML = `
      <style>
        :host { --ht-color: var(--hourly-timer-color, var(--state-active-color, var(--primary-color))); }
        ha-card { height: 100%; box-sizing: border-box; padding: 12px 16px 16px; display: flex; flex-direction: column; }
        ha-card.compact { padding: 10px 12px 12px; justify-content: center; }
        .title { font-size: 16px; font-weight: 500; color: var(--primary-text-color); margin-bottom: 4px; }
        .compact .title { font-size: 14px; text-align: center; margin-bottom: 0; }
        .title:empty { display: none; }
        /* The ring's opening leaves empty space at the bottom: let the card end there (11% of the dial). */
        .dial-wrap { position: relative; width: 100%; max-width: 320px; margin: 0 auto calc(min(100%, 320px) * -0.11); container-type: inline-size; }
        .dial { display: block; width: 100%; height: auto; touch-action: none; user-select: none; -webkit-user-select: none; }
        .dial:focus { outline: none; }
        .dial:focus-visible .track { stroke: var(--primary-color); }
        .hit { fill: none; stroke: transparent; stroke-linecap: round; cursor: pointer; }
        .track { fill: none; stroke: var(--divider-color, rgba(127,127,127,0.3)); stroke-width: 14; stroke-linecap: round; pointer-events: none; }
        .outer-track { fill: none; stroke: var(--divider-color, rgba(127,127,127,0.3)); stroke-width: 2; stroke-dasharray: 1 5; stroke-linecap: round; pointer-events: none; }
        .wait { fill: none; stroke: var(--ht-color); stroke-width: 3; stroke-dasharray: 2 6; stroke-linecap: round; opacity: 0.7; pointer-events: none; }
        .fine-tick { stroke: var(--card-background-color, #fff); stroke-width: 2.5; pointer-events: none; }
        .on { fill: none; stroke: var(--ht-color); stroke-width: 14; stroke-linecap: round; pointer-events: none; }
        .knob { fill: var(--card-background-color, #fff); stroke: var(--ht-color); stroke-width: 4; pointer-events: none; }
        .start-knob circle { fill: var(--card-background-color, #fff); stroke: var(--ht-color); stroke-width: 2.5; }
        .start-knob path { fill: var(--ht-color); }
        .start-knob { pointer-events: none; }
        .idle .knob, .idle .start-knob circle { stroke: var(--secondary-text-color); }
        .idle .start-knob path { fill: var(--secondary-text-color); }
        .no-schedule .start-knob, .no-schedule .outer-track { display: none; }
        .unavailable .on, .unavailable .knob, .unavailable .start-knob, .unavailable .wait { display: none; }

        .center {
          position: absolute; inset: 19% 20% 23%; display: flex; flex-direction: column;
          align-items: center; justify-content: center; text-align: center; pointer-events: none; gap: 2px;
        }
        .cap { font-size: clamp(11px, 5cqw, 13px); color: var(--secondary-text-color); min-height: 1.2em; }
        .big { font-size: clamp(24px, 12cqw, 42px); font-weight: 500; line-height: 1.1; color: var(--primary-text-color); font-variant-numeric: tabular-nums; white-space: nowrap; }
        .sub { font-size: clamp(11px, 5cqw, 14px); color: var(--secondary-text-color); min-height: 1.3em; white-space: nowrap; }
        @container (max-width: 200px) { .sub-prefix { display: none; } .sub { font-size: 10px; } .cap:not(.keep) { display: none; } .cap { font-size: 10px; } }
        .center-tap {
          position: absolute; left: 25.5%; top: 25.5%; width: 49%; aspect-ratio: 1; border-radius: 50%;
          border: none; background: transparent; cursor: pointer; padding: 0; -webkit-tap-highlight-color: transparent;
        }
        .center-tap:hover { background: rgba(127, 127, 127, 0.08); }
        .center-tap:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
        .manual .on { opacity: 0.55; animation: ht-pulse 2.4s ease-in-out infinite; }
        @keyframes ht-pulse { 50% { opacity: 0.25; } }
        @media (prefers-reduced-motion: reduce) { .manual .on { animation: none; } }
        .manual .knob, .manual .start-knob, .manual .outer-track, .manual .wait { display: none; }
        .sub.warn { color: var(--warning-color, #ffa600); font-weight: 500; }
        .stop {
          pointer-events: auto; margin-top: clamp(2px, 2cqw, 6px); width: clamp(28px, 14cqw, 42px); height: clamp(28px, 14cqw, 42px); flex-shrink: 0;
          border-radius: 50%; border: none; cursor: pointer; padding: 0;
          background: rgba(127, 127, 127, 0.15); color: var(--primary-text-color);
          display: flex; align-items: center; justify-content: center;
        }
        .stop:hover { background: rgba(127, 127, 127, 0.28); }
        .stop svg { width: 16px; height: 16px; }

        /* −/+ sit in the ring's opening at the bottom. */
        .controls {
          position: absolute; left: 0; right: 0; bottom: 15%; display: flex; align-items: center; justify-content: center;
          gap: clamp(4px, 3.5cqw, 12px); pointer-events: none;
        }
        .controls .stop { margin-top: 0; width: clamp(24px, 11cqw, 36px); height: clamp(24px, 11cqw, 36px); }
        /* The time sits a little higher so it clears the row below. */
        .with-controls .center { inset: 17% 20% 30%; }
        /* With −/+ in the opening and nothing below the dial, the card must not end above them. */
        .with-controls.nothing-below .dial-wrap { margin-bottom: 0; }
        .round {
          width: clamp(24px, 11cqw, 36px); height: clamp(24px, 11cqw, 36px); border-radius: 50%; cursor: pointer;
          font-size: clamp(16px, 7cqw, 22px); line-height: 1; padding: 0; pointer-events: auto;
          border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color);
        }
        .round:hover { border-color: var(--ht-color); }
        .chips { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin-top: 6px; }
        /* The dial's negative bottom margin makes it overlap what follows: keep these on top so taps reach them. */
        .chips, .hint { position: relative; z-index: 2; }
        .chips:empty { display: none; }
        .chip {
          border: 1px solid var(--divider-color); border-radius: 16px; padding: 6px 12px; cursor: pointer;
          background: none; color: var(--primary-text-color); font: inherit; font-size: 13px;
        }
        .chip:hover { border-color: var(--ht-color); }
        .hint { text-align: center; font-size: 12px; color: var(--secondary-text-color); margin-top: 10px; }
        .hint:empty { display: none; }
        button:disabled { opacity: 0.4; cursor: default; }
        /* ⏰ start at a clock time */
        ha-card { position: relative; }
        .at-btn {
          position: absolute; top: 6px; right: 6px; z-index: 3; width: 32px; height: 32px; border-radius: 50%;
          border: none; background: none; color: var(--secondary-text-color); cursor: pointer; padding: 4px;
          display: flex; align-items: center; justify-content: center;
        }
        .at-btn:hover { background: rgba(127, 127, 127, 0.12); color: var(--ht-color); }
        .at-btn svg { width: 20px; height: 20px; }
        /* The panel takes the dial's place, so the card grows to fit it. */
        .at-panel { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 4px 0; }
        .at-open > .title, .at-open > .dial-wrap, .at-open > .chips, .at-open > .hint, .at-open > .at-btn { display: none !important; }
        .at-head { font-size: 15px; font-weight: 500; color: var(--primary-text-color); text-align: center; }
        .at-row { display: flex; align-items: center; justify-content: center; gap: 8px; }
        .at-label { font-size: 12px; color: var(--secondary-text-color); text-align: center; margin-bottom: -6px; }
        .at-time {
          font: inherit; font-size: 28px; font-weight: 500; font-variant-numeric: tabular-nums; text-align: center;
          color: var(--primary-text-color); background: rgba(127, 127, 127, 0.1); border: 1px solid transparent;
          border-radius: 10px; padding: 4px 10px; color-scheme: light dark;
        }
        .at-time:focus { outline: none; border-color: var(--ht-color); }
        .at-durbox {
          display: inline-flex; align-items: baseline; gap: 4px; padding: 2px 8px; border-radius: 10px;
          background: rgba(127, 127, 127, 0.1); border: 1px solid transparent; cursor: text;
          font-size: 16px; font-weight: 500; color: var(--primary-text-color);
        }
        .at-durbox:focus-within { border-color: var(--ht-color); }
        .at-dur {
          font: inherit; width: 3.2em; text-align: center; border: 0; background: none; color: inherit; padding: 4px 0;
          font-variant-numeric: tabular-nums; -moz-appearance: textfield; appearance: textfield;
        }
        .at-dur::-webkit-outer-spin-button, .at-dur::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        .at-dur:focus { outline: none; }
        .at-durhint { font-size: 12px; color: var(--secondary-text-color); text-align: center; min-height: 1.2em; margin-top: -6px; }
        .at-panel .chip.sel { border-color: var(--ht-color); background: var(--ht-color); color: var(--text-primary-color, #fff); }
        .at-sum { font-size: 13px; color: var(--secondary-text-color); text-align: center; min-height: 1.3em; }
        .at-actions { display: flex; gap: 8px; justify-content: center; }
        .at-actions button {
          font: inherit; font-size: 14px; border-radius: 18px; padding: 7px 16px; cursor: pointer;
          border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color);
        }
        .at-actions .at-go { background: var(--ht-color); border-color: var(--ht-color); color: var(--text-primary-color, #fff); font-weight: 500; }
        [hidden] { display: none !important; }
      </style>

      <ha-card class="${this._compact ? "compact" : ""} ${this.config.show_controls ? "with-controls" : "no-controls"} ${!this.config.show_presets && !this.config.show_hints ? "nothing-below" : ""}">
        <div class="title">${title}</div>
        <div class="dial-wrap">
          <svg class="dial" id="dial" viewBox="-14 -14 228 228" role="slider" tabindex="0"
            aria-label="Timer duration" aria-valuemin="0" aria-valuemax="${this._max}" aria-valuenow="0">
            <path class="hit" d="${arcPath(0, 1, R)}" stroke-width="34"></path>
            <path class="hit" id="hit-start" d="${arcPath(0, 1, R_START)}" stroke-width="22"></path>
            <path class="outer-track" d="${arcPath(0, 1, R_START)}"></path>
            <path class="track" d="${arcPath(0, 1, R)}"></path>
            <path class="wait" id="wait" d=""></path>
            <path class="on" id="on" d=""></path>
            <line class="fine-tick" id="fine-tick" hidden></line>
            <circle class="knob" id="knob" r="11"></circle>
            <g class="start-knob" id="start-knob">
              <circle r="9"></circle>
              <path d="M -2.5 -4 L 4 0 L -2.5 4 Z"></path>
            </g>
          </svg>
          <button class="center-tap" id="center-tap" type="button" aria-label="Turn on" hidden></button>
          <div class="center">
            <div class="cap" id="cap"></div>
            <div class="big" id="big">Off</div>
            <div class="sub" id="sub-wrap"><span class="sub-prefix" id="sub-prefix"></span><span id="sub"></span></div>
            ${this.config.show_controls ? "" : stopButton}
          </div>
          <div class="controls" ${this.config.show_controls ? "" : "hidden"}>
            <button class="round" id="minus" type="button" aria-label="Less time">−</button>
            ${this.config.show_controls ? stopButton : ""}
            <button class="round" id="plus" type="button" aria-label="More time">+</button>
          </div>
        </div>
        <div class="chips" id="chips">${presets}</div>
        <div class="hint" id="hint" ${this.config.show_hints ? "" : "hidden"}></div>
        <button class="at-btn" id="at-btn" type="button" title="Turn on at a time" aria-label="Turn on at a time" hidden>
          <svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 20a7 7 0 0 1-7-7 7 7 0 0 1 7-7 7 7 0 0 1 7 7 7 7 0 0 1-7 7m0-16a9 9 0 0 0-9 9 9 9 0 0 0 9 9 9 9 0 0 0 9-9 9 9 0 0 0-9-9m.5 4H11v6l4.75 2.85.75-1.23-4-2.37V8M7.88 3.39 6.6 1.86 2 5.71l1.29 1.53 4.59-3.85M22 5.72l-4.6-3.86-1.29 1.53 4.6 3.86L22 5.72Z"/></svg>
        </button>
        <div class="at-panel" id="at-panel" role="dialog" aria-label="Turn on at a time" hidden>
          <div class="at-head">Turn on at</div>
          <div class="at-row"><input class="at-time" id="at-time" type="time" required></div>
          <div class="at-label">for</div>
          <div class="at-row">
            <button class="round" id="at-minus" type="button" aria-label="Shorter">−</button>
            <label class="at-durbox" title="Type any number of minutes"><input class="at-dur" id="at-dur" type="number" inputmode="numeric" min="1" step="1" aria-label="Minutes"><span>min</span></label>
            <button class="round" id="at-plus" type="button" aria-label="Longer">+</button>
          </div>
          <div class="at-durhint" id="at-durhint"></div>
          <div class="at-row chips" id="at-chips" style="margin-top:0">${(this.config.presets || [])
            .map((p) => `<button class="chip" type="button" data-minutes="${Number(p)}">${formatMinutes(p)}</button>`)
            .join("")}</div>
          <div class="at-sum" id="at-sum"></div>
          <div class="at-actions">
            <button type="button" id="at-cancel">Cancel</button>
            <button type="button" class="at-go" id="at-go">Schedule</button>
          </div>
        </div>
      </ha-card>
    `;

    const $ = (id) => this.shadowRoot.getElementById(id);
    this._els = {
      dial: $("dial"),
      wait: $("wait"),
      on: $("on"),
      knob: $("knob"),
      fineTick: $("fine-tick"),
      startKnob: $("start-knob"),
      cap: $("cap"),
      big: $("big"),
      sub: $("sub"),
      subPrefix: $("sub-prefix"),
      subWrap: $("sub-wrap"),
      centerTap: $("center-tap"),
      stop: $("stop"),
      minus: $("minus"),
      plus: $("plus"),
      chips: $("chips"),
      hint: $("hint"),
      card: this.shadowRoot.querySelector("ha-card"),
      atBtn: $("at-btn"),
      atPanel: $("at-panel"),
      atTime: $("at-time"),
      atDur: $("at-dur"),
      atDurHint: $("at-durhint"),
      atChips: $("at-chips"),
      atSum: $("at-sum"),
    };
    this._bindEvents();
    this._bindStartAt();
  }

  _bindEvents() {
    const els = this._els;
    this._bindHold(this.shadowRoot.querySelector("ha-card"), (e) => {
      // Buttons keep their own job; the ring keeps dragging.
      const button = e.target.closest && e.target.closest("button");
      if (button && button !== els.centerTap) return false;
      if (e.target.closest && e.target.closest(".dial") && this._handleAt(e)) return false;
      return true;
    });

    els.dial.addEventListener("pointerdown", (e) => {
      if (!this._available || this._needsTarget) return;
      const handle = this._handleAt(e);
      if (!handle) return;
      e.preventDefault();
      els.dial.setPointerCapture(e.pointerId);
      this._cancelCommit();
      const v = this._view();
      const now = Date.now();
      this._drag = {
        handle,
        startAt: v.mode === "scheduled" ? v.startAt : null,
        duration: ["idle", "off", "manual"].includes(v.mode) ? 0 : Math.max(0, (v.endAt - Math.max(v.startAt, now)) / MINUTE),
      };
      if (handle === "start" && this._drag.duration === 0) {
        // Starting a schedule from idle: give it a sensible length to move around.
        this._drag.duration = this._defaultDuration();
      }
      this._applyPointer(e, false);
    });
    els.dial.addEventListener("pointermove", (e) => {
      if (this._drag) this._applyPointer(e, true);
    });
    const endDrag = (e) => {
      if (!this._drag) return;
      this._drag = null;
      if (els.dial.hasPointerCapture(e.pointerId)) els.dial.releasePointerCapture(e.pointerId);
      this._scheduleCommit();
    };
    els.dial.addEventListener("pointerup", endDrag);
    els.dial.addEventListener("pointercancel", endDrag);

    els.dial.addEventListener("keydown", (e) => {
      const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (delta) {
        e.preventDefault();
        this._nudge(delta);
      }
    });

    els.minus.addEventListener("click", () => this._nudge(-1));
    els.plus.addEventListener("click", () => this._nudge(1));
    els.stop.addEventListener("click", () => {
      this._cancelCommit();
      if (this._view().mode === "manual") {
        this._toggleTarget(false);
        return;
      }
      this._preview = { startAt: null, duration: 0 };
      this._send();
    });
    els.centerTap.addEventListener("click", () => {
      if (this._swallowClick()) return;
      if (!this._available || !this._centerTapEnabled) return;
      const mode = this._view().mode;
      if (mode === "idle") this._toggleTarget(true);
      else if (mode === "manual") this._toggleTarget(false);
    });
    els.chips.addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip || !this._available) return;
      this._cancelCommit();
      const v = this._view();
      this._preview = {
        startAt: v.mode === "scheduled" ? v.startAt : null,
        duration: Math.max(0, Math.round(Number(chip.dataset.minutes))),
      };
      this._send();
    });
  }

  // ---------------------------------------------------------------------------
  // ⏰ Turn on at a clock time
  // ---------------------------------------------------------------------------

  get _showStartAt() {
    return this.config.show_start_at !== false && this._canSchedule;
  }

  _bindStartAt() {
    const els = this._els;
    const $ = (id) => this.shadowRoot.getElementById(id);
    els.atBtn.addEventListener("click", () => this._openStartAt());
    $("at-cancel").addEventListener("click", () => this._closeStartAt());
    $("at-go").addEventListener("click", () => this._commitStartAt());
    $("at-minus").addEventListener("click", () => this._setAtDuration(this._atStepTo(-1)));
    $("at-plus").addEventListener("click", () => this._setAtDuration(this._atStepTo(1)));
    // Typed minutes: apply while typing (without rewriting the field), tidy up on leave.
    els.atDur.addEventListener("input", () => {
      const v = Number(els.atDur.value);
      if (Number.isFinite(v) && v >= 1) this._setAtDuration(v, true);
    });
    els.atDur.addEventListener("change", () => this._setAtDuration(Number(els.atDur.value) || this._atDuration));
    els.atDur.addEventListener("focus", () => els.atDur.select());
    els.atTime.addEventListener("input", () => this._updateStartAt());
    els.atChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (chip) this._setAtDuration(Number(chip.dataset.minutes));
    });
    els.atPanel.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this._closeStartAt();
      if (e.key === "Enter") this._commitStartAt();
    });
  }

  /** −/+ in the panel: 5-minute steps up to an hour, then 15; a typed odd value snaps to the next step. */
  _atStepTo(direction) {
    const d = this._atDuration;
    const step = direction > 0 ? (d < 60 ? 5 : 15) : (d <= 60 ? 5 : 15);
    return direction > 0 ? Math.floor(d / step) * step + step : Math.ceil(d / step) * step - step;
  }

  _openStartAt() {
    const els = this._els;
    const v = this._view();
    let at;
    if (v.mode === "scheduled") {
      at = new Date(v.startAt);
      this._atDuration = Math.round((v.endAt - v.startAt) / MINUTE);
    } else {
      // Remember the last time chosen (e.g. 06:30 every evening); else the next round hour.
      const last = this._lastAt;
      at = new Date();
      if (last) at.setHours(last[0], last[1], 0, 0);
      else at.setHours(at.getHours() + 1, 0, 0, 0);
      this._atDuration = this._lastAtDuration || this._defaultDuration();
    }
    els.atTime.value = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
    els.atPanel.hidden = false;
    els.card.classList.add("at-open");
    this._updateStartAt();
    els.atTime.focus();
  }

  _closeStartAt() {
    this._els.atPanel.hidden = true;
    this._els.card.classList.remove("at-open");
    this._els.atBtn.focus();
  }

  _setAtDuration(minutes, typing = false) {
    this._atDuration = Math.min(this._entityMaxMinutes, Math.max(1, Math.round(minutes)));
    this._updateStartAt(typing);
  }

  _updateStartAt(typing = false) {
    const els = this._els;
    if (!typing) els.atDur.value = String(this._atDuration);
    els.atDur.max = String(this._entityMaxMinutes);
    els.atDurHint.textContent = this._atDuration >= 60 ? `= ${formatMinutes(this._atDuration)}` : "";
    els.atChips.querySelectorAll(".chip").forEach((c) =>
      c.classList.toggle("sel", Number(c.dataset.minutes) === this._atDuration));
    if (!els.atTime.value) {
      els.atSum.textContent = "";
      return;
    }
    const start = nextAt(els.atTime.value);
    const end = start + this._atDuration * MINUTE;
    els.atSum.textContent = `${formatDay(start)} ${formatClock(start)} → ${formatClock(end)}`;
  }

  _commitStartAt() {
    const els = this._els;
    if (!els.atTime.value || !this._available) return;
    const [h, m] = els.atTime.value.split(":").map(Number);
    this._lastAt = [h, m];
    this._lastAtDuration = this._atDuration;
    this._cancelCommit();
    this._preview = { startAt: nextAt(els.atTime.value), duration: this._atDuration };
    els.atPanel.hidden = true;
    els.card.classList.remove("at-open");
    this._send();
  }

  /**
   * Long press on `el` runs the hold action. `accept(e)` says whether a press
   * may become a long press. The click that follows a long press is swallowed.
   */
  _bindHold(el, accept) {
    let timer = null;
    let origin = null;
    const cancel = () => {
      clearTimeout(timer);
      timer = null;
    };
    el.addEventListener("pointerdown", (e) => {
      cancel();
      // A new press: the last long press's click (if it ever comes) is gone.
      this._heldAt = null;
      if (e.button !== 0 || this._holdAction().action === "none" || !accept(e)) return;
      origin = [e.clientX, e.clientY];
      timer = setTimeout(() => {
        timer = null;
        this._heldAt = Date.now();
        this._runHoldAction();
      }, HOLD_TIME);
    });
    el.addEventListener("pointermove", (e) => {
      if (timer && Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) > HOLD_SLOP) cancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach((t) => el.addEventListener(t, cancel));
    // A long press on a phone would otherwise open the browser's menu.
    el.addEventListener("contextmenu", (e) => {
      if (this._holdAction().action !== "none") e.preventDefault();
    });
  }

  /** True (once) for the click that ends a long press. */
  _swallowClick() {
    if (this._heldAt && Date.now() - this._heldAt < 1500) {
      this._heldAt = null;
      return true;
    }
    return false;
  }

  /** The device for more-info: the controlled device, else the timer entity. */
  get _moreInfoEntity() {
    return this._targetId || this.config.entity;
  }

  _holdAction() {
    return { action: "more-info", ...(this.config.hold_action || {}) };
  }

  _runHoldAction() {
    const action = this._holdAction();
    if (action.action === "none") return;
    const fire = (type, detail) =>
      this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
    if (action.action === "more-info") {
      fire("hass-more-info", { entityId: action.entity || this._moreInfoEntity });
      return;
    }
    // Other actions (navigate, toggle, perform-action…) go to Home Assistant's handler.
    fire("hass-action", {
      config: { entity: this._moreInfoEntity, hold_action: action },
      action: "hold",
    });
  }

  _defaultDuration() {
    const presets = this.config.presets || [];
    return presets.length ? Number(presets[Math.min(1, presets.length - 1)]) : 30;
  }

  _toSvg(e) {
    const rect = this._els.dial.getBoundingClientRect();
    return [
      -14 + ((e.clientX - rect.left) / rect.width) * 228,
      -14 + ((e.clientY - rect.top) / rect.height) * 228,
    ];
  }

  /** Which handle a press grabs: the outer track moves the start, the ring the end. */
  _handleAt(e) {
    const [x, y] = this._toSvg(e);
    const d = Math.hypot(x - CX, y - CY);
    if (d >= 56 && d < 91) return "end";
    if (d >= 91 && d <= 114 && this._canSchedule && this._view().mode !== "manual") return "start";
    return null;
  }

  /** Minutes from now at the pointer's angle (0..max). */
  _minutesAt(e) {
    const [x, y] = this._toSvg(e);
    const angle = (Math.atan2(y - CY, x - CX) * 180) / Math.PI;
    let rel = (angle - START_ANGLE + 720) % 360;
    if (rel > SWEEP) rel = rel > SWEEP + (360 - SWEEP) / 2 ? 0 : SWEEP; // pointer is in the gap
    return this._fromFrac(rel / SWEEP);
  }

  _applyPointer(e, moving) {
    const drag = this._drag;
    const now = Date.now();
    const max = this._max;
    let at = this._minutesAt(e);
    const startOff = drag.startAt ? (drag.startAt - now) / MINUTE : 0;

    if (drag.handle === "end") {
      const current = startOff + drag.duration;
      // Don't jump from one end of the ring to the other while dragging.
      if (moving && Math.abs(this._toFrac(at) - this._toFrac(current)) > 0.5) {
        at = this._toFrac(current) > 0.5 ? max : 0;
      }
      drag.duration = this._snapDuration(Math.max(0, at - startOff), at);
    } else {
      if (moving && Math.abs(this._toFrac(at) - this._toFrac(startOff)) > 0.5) {
        at = this._toFrac(startOff) > 0.5 ? max : 0;
      }
      // Move the whole block; keep its end on the ring.
      const latest = Math.max(0, max - drag.duration);
      const off = Math.min(at, latest);
      drag.startAt = this._snapStart(now + off * MINUTE);
    }
    this._preview = { startAt: drag.startAt, duration: drag.duration };
    this._update();
  }

  _nudge(direction) {
    if (!this._available || this._needsTarget) return;
    this._cancelCommit();
    if (this._nudgeExtend(direction)) return;
    if (this._nudgeDeviceCountdown(direction)) return;
    const v = this._view();
    const startAt = v.mode === "scheduled" ? v.startAt : null;
    const base = ["idle", "off", "manual"].includes(v.mode) ? 0 : (v.endAt - Math.max(v.startAt, Date.now())) / MINUTE;
    const step = this._stepAt(base, direction);
    const snapped = direction > 0 ? Math.floor(base / step) * step : Math.ceil(base / step) * step;
    const startOff = startAt ? (startAt - Date.now()) / MINUTE : 0;
    const duration = Math.min(Math.max(0, snapped + direction * step), Math.max(0, this._max - startOff));
    this._preview = { startAt, duration };
    this._scheduleCommit();
  }

  /**
   * While a timer runs or waits, −/+ move its end by one step, to the second,
   * with the integration's extend action. Quick presses add up into one call.
   * Returns false when this doesn't apply (no timer, or not our entity).
   */
  _nudgeExtend(direction) {
    const t = this._entityTimer();
    if (!this._canSchedule || (t.mode !== "running" && t.mode !== "scheduled")) return false;
    const pending = this._preview;
    if (pending && pending.extend === undefined) return false; // a drag is still being applied
    const now = Date.now();
    const begin = t.mode === "scheduled" ? t.startAt : now;
    const left = (t.endAt - begin) / MINUTE; // minutes left, or the schedule's length
    const extend0 = pending ? pending.extend : 0;
    const step = this._stepAt(left + extend0, direction);
    let extend = extend0 + direction * step;
    // Keep the end on the ring; below zero just means "off".
    const room = this._max - (begin - now) / MINUTE - left;
    if (direction > 0) extend = Math.min(extend, Math.max(extend0, Math.floor(room)));
    extend = Math.max(extend, -Math.ceil(left));
    const newLeft = Math.max(0, left + extend);
    this._preview = {
      startAt: t.mode === "scheduled" ? t.startAt : null,
      duration: newLeft,
      endAt: begin + newLeft * MINUTE,
      extend,
    };
    this._scheduleCommit();
    return true;
  }

  /**
   * While a device countdown runs, −/+ add or take away one step from the time
   * left, to the second (the countdown is set again). Quick presses add up.
   */
  _nudgeDeviceCountdown(direction) {
    if (!this._isDeviceCountdown) return false;
    const pending = this._preview;
    const t = this._entityTimer();
    if (!pending && t.mode !== "running") return false;
    if (pending && !pending.device) return false; // a drag is still being applied
    const now = Date.now();
    const left = pending ? pending.duration : (t.endAt - now) / MINUTE;
    const step = this._stepAt(left, direction);
    const duration = Math.min(this._max, Math.max(0, left + direction * step));
    this._preview = { startAt: null, duration, endAt: now + duration * MINUTE, device: true };
    this._scheduleCommit();
    return true;
  }

  _scheduleCommit() {
    this._cancelCommit();
    this._commitTimer = setTimeout(() => {
      this._commitTimer = null;
      if (this._preview) this._send();
    }, COMMIT_DELAY);
    this._update();
  }

  _cancelCommit() {
    if (this._commitTimer) {
      clearTimeout(this._commitTimer);
      this._commitTimer = null;
    }
  }

  _send() {
    const stateObj = this._stateObj;
    const preview = this._preview;
    if (!stateObj || !preview) return;
    if (this._needsTarget) {
      this._clearPreview();
      return;
    }
    if (preview.extend !== undefined) {
      if (preview.extend === 0) {
        this._clearPreview();
        return;
      }
      this._sendCall(stateObj, ["hourly_timer", "extend", {
        entity_id: this.config.entity,
        minutes: preview.extend,
      }]);
      return;
    }
    const domain = this.config.entity.split(".")[0];
    const exact = Math.min(this._entityMaxMinutes, Math.max(0, preview.duration));
    const duration = Math.round(exact);
    if (duration === 0 && this._entityTimer().mode === "idle") {
      // Nothing to start or cancel: don't send 0, which would turn the device off.
      this._clearPreview();
      return;
    }
    if (this._isDeviceCountdown) {
      // −/+ keep the seconds left; other changes are whole minutes.
      this._sendDeviceCountdown(stateObj, preview.device ? exact : duration);
      return;
    }

    let call;
    if (preview.startAt && duration > 0 && this._canSchedule) {
      call = ["hourly_timer", "schedule", {
        entity_id: this.config.entity,
        duration,
        start_at: new Date(preview.startAt).toISOString(),
      }];
    } else {
      call = [domain, "set_value", { entity_id: this.config.entity, value: duration }];
    }
    this._sendCall(stateObj, call);
  }

  _sendCall(stateObj, call) {
    this._sending = true;
    this._sentAt = stateObj.last_updated;
    // Keep showing the chosen value until Home Assistant reports the new state.
    clearTimeout(this._previewTimeout);
    this._previewTimeout = setTimeout(() => this._clearPreview(), 3000);
    this._update();
    this._hass.callService(...call).catch((err) => {
      this._clearPreview();
      this._els.sub.textContent = `Error: ${err.message || err}`;
    });
  }

  /**
   * Run a device countdown for `minutes` (the device turns itself off at the end).
   * The device toggles when its countdown ends, so the order matters: turn it on
   * and wait until it reports on before setting the countdown; to turn it off,
   * clear the countdown first so it can't switch the device back on.
   */
  async _sendDeviceCountdown(stateObj, minutes) {
    const target = this._targetId;
    const targetDomain = target.split(".")[0];
    const entity = this.config.entity;
    // A coarse unit (hours) mustn't round a real time down to 0, which means "off".
    const value = minutes > 0 ? Math.max(1, Math.round((minutes * 60) / this._unitSeconds)) : 0;
    this._sending = true;
    this._sentAt = stateObj.last_updated;
    clearTimeout(this._previewTimeout);
    this._previewTimeout = setTimeout(() => this._clearPreview(), TARGET_WAIT + 3000);
    this._update();
    try {
      if (value > 0) {
        if (!this._targetReallyOn()) {
          await this._hass.callService(targetDomain, "turn_on", { entity_id: target });
          await this._waitForTarget(true);
        }
        await this._hass.callService("number", "set_value", { entity_id: entity, value });
      } else {
        await this._hass.callService("number", "set_value", { entity_id: entity, value: 0 });
        await this._hass.callService(targetDomain, "turn_off", { entity_id: target });
      }
    } catch (err) {
      this._clearPreview();
      if (this._els && this._els.sub) this._els.sub.textContent = `Error: ${err.message || err}`;
    }
  }

  /** The target's reported state, ignoring a toggle we just sent. */
  _targetReallyOn() {
    const t = this._hass.states[this._targetId];
    return Boolean(t) && !["off", "unavailable", "unknown"].includes(t.state);
  }

  /** Resolve when the target reports on (or off); reject after TARGET_WAIT. */
  _waitForTarget(on) {
    const deadline = Date.now() + TARGET_WAIT;
    return new Promise((resolve, reject) => {
      const check = () => {
        if (this._targetReallyOn() === on) resolve();
        else if (Date.now() > deadline) reject(new Error(`${this._targetId} didn't turn ${on ? "on" : "off"}`));
        else setTimeout(check, 100);
      };
      check();
    });
  }

  _clearPreview() {
    clearTimeout(this._previewTimeout);
    this._preview = null;
    this._sending = false;
    this._update();
  }

  // ---------------------------------------------------------------------------
  // Display updates
  // ---------------------------------------------------------------------------

  _update() {
    if (this._isTile) {
      this._updateTile();
      return;
    }
    const els = this._els;
    const stateObj = this._stateObj;
    const dial = els.dial;

    // A state update from Home Assistant confirms what we sent.
    if (this._sending && stateObj && stateObj.last_updated !== this._sentAt) {
      clearTimeout(this._previewTimeout);
      this._preview = null;
      this._sending = false;
    }

    els.subPrefix.textContent = "";
    els.cap.textContent = "";
    els.cap.classList.remove("keep");
    els.hint.textContent = "";
    els.subWrap.classList.remove("warn");
    els.centerTap.hidden = true;
    const controls = [els.minus, els.plus, ...els.chips.querySelectorAll("button")];
    dial.classList.toggle("no-schedule", !this._canSchedule);
    els.atBtn.hidden = !this._showStartAt || !this._available;

    if (!this._available) {
      this._stopTick();
      dial.classList.add("unavailable");
      els.big.textContent = "—";
      els.sub.textContent = stateObj ? "Unavailable" : `Entity not found: ${this.config.entity}`;
      els.stop.hidden = true;
      controls.forEach((b) => (b.disabled = true));
      return;
    }
    dial.classList.remove("unavailable");
    controls.forEach((b) => (b.disabled = false));

    if (this._needsTarget) {
      // We can't tell which switch this countdown belongs to: don't let it be set.
      this._stopTick();
      const count = this._autoTarget().count;
      els.big.textContent = "—";
      els.sub.textContent = count > 1
        ? `Set "target": this device has ${count} switches`
        : 'Set "target": the switch this countdown controls';
      els.subWrap.classList.add("warn");
      els.stop.hidden = true;
      controls.forEach((b) => (b.disabled = true));
      return;
    }

    const now = Date.now();
    const max = this._max;
    const v = this._view();
    const manual = v.mode === "manual";
    const active = v.mode === "running" || v.mode === "scheduled";
    const startOff = active ? Math.max(0, (v.startAt - now) / MINUTE) : 0;
    const endOff = active ? Math.max(startOff, (v.endAt - now) / MINUTE) : 0;
    const fs = this._toFrac(startOff);
    const fe = manual ? 1 : this._toFrac(endOff);
    dial.classList.toggle("manual", manual);

    // Progressive scale: a notch in the track where the one-minute steps end.
    els.fineTick.toggleAttribute("hidden", !this._progressive); // SVG has no .hidden property
    if (this._progressive) {
      const a = START_ANGLE + SWEEP * this._toFrac(this._fine);
      const [x1, y1] = polar(a, R - 8);
      const [x2, y2] = polar(a, R + 8);
      Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => els.fineTick.setAttribute(k, String(v)));
    }
    els.wait.setAttribute("d", arcPath(0, fs, R));
    els.on.setAttribute("d", arcPath(fs, fe, R));
    const [kx, ky] = polar(START_ANGLE + SWEEP * fe, R);
    els.knob.setAttribute("cx", String(kx));
    els.knob.setAttribute("cy", String(ky));
    const [sx, sy] = polar(START_ANGLE + SWEEP * fs, R_START);
    els.startKnob.setAttribute("transform", `translate(${sx} ${sy})`);
    dial.classList.toggle("idle", !active && !manual);
    dial.setAttribute("aria-valuemax", String(max));
    dial.setAttribute("aria-valuenow", String(Math.round(endOff - startOff)));
    dial.setAttribute("aria-valuetext", formatMinutes(endOff - startOff));

    if (v.preview) {
      this._stopTick();
      const nudged = v.extend !== undefined || v.device;
      els.stop.hidden = !nudged || v.mode === "off";
      const dragging = Boolean(this._drag);
      if (nudged && v.mode === "running") {
        els.big.textContent = formatCountdown((v.endAt - now) / 1000);
        els.subPrefix.textContent = "Off at ";
        els.sub.textContent = formatClock(v.endAt);
      } else if (v.mode === "off") {
        els.big.textContent = "Off";
        els.sub.textContent = this._sending ? "Turning off…" : "";
      } else if (v.mode === "scheduled") {
        const day = formatDay(v.startAt);
        els.cap.textContent = day === "Today" ? "Starts at" : `Starts ${day.toLowerCase()} at`;
        els.big.textContent = formatClock(v.startAt);
        els.sub.textContent = `for ${formatMinutes(v.duration)}`;
        if (!dragging) els.hint.textContent = this._sending ? "Scheduling…" : "";
      } else {
        els.big.textContent = formatMinutes(v.duration);
        els.sub.textContent = dragging
          ? (this._targetOn() ? "Release to set the timer" : "Release to start")
          : "Starting…";
      }
      return;
    }

    if (v.mode === "scheduled") {
      if (v.startAt - now > max * MINUTE) {
        // Past the ring (e.g. tomorrow morning): the clock time says more than a long countdown.
        const day = formatDay(v.startAt);
        els.cap.textContent = day === "Today" ? "Starts at" : `Starts ${day.toLowerCase()} at`;
        els.big.textContent = formatClock(v.startAt);
        els.subPrefix.textContent = "for ";
        els.sub.textContent = formatMinutes((v.endAt - v.startAt) / MINUTE);
      } else {
        els.cap.textContent = "Starts in";
        els.big.textContent = formatCountdown((v.startAt - now) / 1000);
        els.sub.textContent = `${formatClock(v.startAt)} → ${formatClock(v.endAt)}`;
      }
      els.stop.hidden = false;
      els.stop.title = "Cancel";
      els.stop.setAttribute("aria-label", "Cancel");
      this._startTick();
      return;
    }

    if (v.mode === "running") {
      els.stop.hidden = false;
      els.stop.title = "Turn off";
      els.stop.setAttribute("aria-label", "Turn off");
      if (v.approximate) {
        this._stopTick();
        els.big.textContent = formatMinutes(((Number(stateObj.state) || 0) * this._unitSeconds) / 60);
        els.sub.textContent = "Running";
      } else {
        els.big.textContent = formatCountdown((v.endAt - now) / 1000);
        els.subPrefix.textContent = "Off at ";
        els.sub.textContent = formatClock(v.endAt);
        const on = this._onSeconds();
        if (on !== null) els.cap.textContent = `On for ${formatElapsed(on)}`;
        this._startTick();
      }
      return;
    }

    this._stopTick();
    if (manual) {
      // The time it has been on counts up in place of the countdown.
      const on = this._onSeconds();
      if (on === null) {
        els.big.textContent = "On";
      } else {
        els.cap.textContent = "On for";
        els.cap.classList.add("keep"); // the number alone wouldn't say what it is
        els.big.textContent = on < 86400 ? formatCountdown(on) : formatElapsed(on);
        this._startTick();
      }
      els.sub.textContent = "No timer";
      els.subWrap.classList.add("warn");
      els.stop.hidden = false;
      els.stop.title = "Turn off";
      els.stop.setAttribute("aria-label", "Turn off");
      els.hint.textContent = "Drag the ring to turn it off later";
      if (this._centerTapEnabled) {
        els.centerTap.hidden = false;
        els.centerTap.setAttribute("aria-label", "Turn off");
      }
      return;
    }

    els.big.textContent = "Off";
    els.stop.hidden = true;
    const turnOnAt = this._pendingTurnOn();
    if (turnOnAt) {
      // A countdown set while the device is off (e.g. from the device's app) will turn it on.
      els.sub.textContent = `Turns on at ${formatClock(turnOnAt)}`;
      els.subWrap.classList.add("warn");
      if (this._centerTapEnabled) {
        els.centerTap.hidden = false;
        els.centerTap.setAttribute("aria-label", "Turn on");
      }
      els.hint.textContent = "Tap to turn on now without a timer";
      return;
    }
    if (this._centerTapEnabled) {
      els.sub.textContent = "Tap to turn on";
      els.centerTap.hidden = false;
      els.centerTap.setAttribute("aria-label", "Turn on");
      els.hint.textContent = this._canSchedule
        ? "Drag the ring for a timer, or ▶ to start later"
        : "Drag the ring for a timer";
    } else {
      els.sub.textContent = "Drag the ring to start";
      if (this._canSchedule) els.hint.textContent = "Drag ▶ on the outer ring to start later";
    }
  }

  // ---------------------------------------------------------------------------
  // Tile layout
  // ---------------------------------------------------------------------------

  get _tileName() {
    if (this.config.title) return this.config.title;
    const target = this._targetId && this._hass.states[this._targetId];
    const s = target || this._stateObj;
    return (s && s.attributes.friendly_name) || this.config.entity;
  }

  get _tileIcon() {
    if (this.config.icon) return this.config.icon;
    const target = this._targetId && this._hass.states[this._targetId];
    return (target && target.attributes.icon) || "mdi:timer-outline";
  }

  _renderTile() {
    this.shadowRoot.innerHTML = `
      <style>
        :host { --ht-color: var(--hourly-timer-color, var(--state-active-color, var(--primary-color))); }
        ha-card {
          height: 100%; min-height: 56px; box-sizing: border-box; padding: 0 12px 0 10px;
          display: flex; align-items: center; gap: 10px; cursor: pointer; -webkit-tap-highlight-color: transparent;
        }
        ha-card:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
        .ring { position: relative; width: 40px; height: 40px; flex: none; }
        .ring > svg { position: absolute; inset: 0; width: 100%; height: 100%; transform: rotate(-90deg); overflow: visible; }
        .bg { fill: rgba(127, 127, 127, 0.12); transition: fill 0.3s; }
        .prog { fill: none; stroke: var(--ht-color); stroke-width: 2.5; stroke-linecap: round; transition: stroke-dashoffset 0.4s; }
        ha-icon {
          position: absolute; inset: 0; margin: auto; width: 22px; height: 22px; --mdc-icon-size: 22px;
          color: var(--secondary-text-color); display: flex;
        }
        .active .bg { fill: color-mix(in srgb, var(--ht-color) 18%, transparent); }
        .active ha-icon { color: var(--ht-color); }
        .scheduled .prog { opacity: 0.45; }
        .manual .prog { animation: ht-pulse 2.4s ease-in-out infinite; }
        @keyframes ht-pulse { 50% { opacity: 0.35; } }
        @media (prefers-reduced-motion: reduce) { .manual .prog { animation: none; } }
        .info { min-width: 0; flex: 1; display: flex; flex-direction: column; }
        .name, .state { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .name { font-size: 14px; font-weight: 500; line-height: 20px; color: var(--primary-text-color); }
        .state { font-size: 12px; line-height: 16px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
        .state.warn { color: var(--warning-color, #ffa600); }

        dialog {
          border: none; padding: 0; width: min(92vw, 400px); box-sizing: border-box;
          border-radius: var(--ha-dialog-border-radius, 24px);
          background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
          color: var(--primary-text-color); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
        }
        dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
        .dlg-head { display: flex; align-items: center; gap: 8px; padding: 14px 10px 0 22px; }
        .dlg-title { flex: 1; font-size: 18px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .close {
          width: 40px; height: 40px; border-radius: 50%; border: none; background: none; cursor: pointer;
          color: var(--secondary-text-color); display: flex; align-items: center; justify-content: center; padding: 0;
        }
        .close:hover { background: rgba(127, 127, 127, 0.15); }
        .close svg { width: 22px; height: 22px; }
        .dlg-body {
          padding: 0 10px 14px;
          --ha-card-border-width: 0; --ha-card-box-shadow: none; --ha-card-background: transparent;
        }
      </style>
      <ha-card id="tile" tabindex="0" role="button" aria-haspopup="dialog">
        <div class="ring">
          <svg viewBox="0 0 40 40">
            <circle class="bg" cx="20" cy="20" r="20"></circle>
            <circle class="prog" id="prog" cx="20" cy="20" r="18.75" pathLength="100"
              stroke-dasharray="100 100" stroke-dashoffset="100"></circle>
          </svg>
          <ha-icon id="icon"></ha-icon>
        </div>
        <div class="info">
          <div class="name" id="name"></div>
          <div class="state" id="state"></div>
        </div>
      </ha-card>
      <dialog id="dialog">
        <div class="dlg-head">
          <span class="dlg-title" id="dlg-title"></span>
          <button class="close" id="close" type="button" aria-label="Close">
            <svg viewBox="0 0 24 24"><path fill="currentColor" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"></path></svg>
          </button>
        </div>
        <div class="dlg-body" id="dlg-body"></div>
      </dialog>
    `;
    const $ = (id) => this.shadowRoot.getElementById(id);
    this._els = {
      tile: $("tile"), prog: $("prog"), icon: $("icon"), name: $("name"), state: $("state"),
      dialog: $("dialog"), dlgTitle: $("dlg-title"), dlgBody: $("dlg-body"), close: $("close"),
    };
    const els = this._els;
    this._bindHold(els.tile, () => true);
    els.tile.addEventListener("click", () => {
      if (!this._swallowClick()) this._openPopup();
    });
    els.tile.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this._openPopup();
      }
    });
    els.close.addEventListener("click", () => els.dialog.close());
    // A click on the backdrop lands on the dialog element itself.
    els.dialog.addEventListener("click", (e) => {
      if (e.target === els.dialog) els.dialog.close();
    });
    // Home Assistant's dialogs can't show above this modal one: close it first.
    ["hass-more-info", "hass-action"].forEach((t) =>
      els.dialog.addEventListener(t, () => els.dialog.close()));
    els.dialog.addEventListener("close", () => {
      els.dlgBody.innerHTML = "";
      this._popupCard = null;
    });
  }

  /** Open the full dial in a popup, with the same options as this tile. */
  _openPopup() {
    const els = this._els;
    if (els.dialog.open) return;
    const { title, layout, ...rest } = this.config;
    const raw = this._rawConfig || {};
    const card = document.createElement("hourly-timer-card");
    // The popup has room for the extras: show −/+ and the quick times
    // unless the card's config turns them off.
    card.setConfig({
      ...rest,
      layout: "dial",
      show_controls: raw.show_controls ?? true,
      show_presets: raw.show_presets ?? true,
    });
    els.dlgTitle.textContent = this._tileName;
    els.dlgBody.appendChild(card);
    this._popupCard = card;
    card.hass = this._hass;
    els.dialog.showModal();
  }

  _updateTile() {
    const els = this._els;
    const tile = els.tile;
    els.name.textContent = this._tileName;
    els.icon.setAttribute("icon", this._tileIcon);
    els.state.classList.remove("warn");
    tile.classList.remove("active", "scheduled", "manual");
    const setProg = (f) => {
      const clamped = Math.min(1, Math.max(0, f));
      els.prog.setAttribute("stroke-dashoffset", String(100 - clamped * 100));
      // A zero-length stroke still draws a dot with round caps.
      els.prog.style.visibility = clamped > 0 ? "" : "hidden";
    };

    if (!this._available) {
      this._stopTick();
      setProg(0);
      els.state.textContent = this._stateObj ? "Unavailable" : `Entity not found: ${this.config.entity}`;
      return;
    }
    const now = Date.now();
    const t = this._entityTimer();
    if (t.mode === "running") {
      tile.classList.add("active");
      setProg(this._toFrac((t.endAt - now) / MINUTE));
      if (t.approximate) {
        this._stopTick();
        els.state.textContent = `On · ${formatMinutes(((Number(this._stateObj.state) || 0) * this._unitSeconds) / 60)}`;
      } else {
        els.state.textContent = `${formatCountdown((t.endAt - now) / 1000)} · off at ${formatClock(t.endAt)}`;
        this._startTick();
      }
    } else if (t.mode === "scheduled") {
      this._stopTick();
      tile.classList.add("scheduled");
      setProg(this._toFrac((t.endAt - t.startAt) / MINUTE));
      els.state.textContent = `Starts ${formatClock(t.startAt)} · ${formatMinutes((t.endAt - t.startAt) / MINUTE)}`;
    } else if (this._targetOn()) {
      this._stopTick();
      tile.classList.add("active", "manual");
      setProg(1);
      const on = this._onSeconds();
      if (on === null) {
        els.state.textContent = "On · No timer";
      } else {
        els.state.textContent = `On ${formatElapsed(on)} · No timer`;
        this._startTick();
      }
      els.state.classList.add("warn");
    } else {
      this._stopTick();
      setProg(0);
      els.state.textContent = "Off";
    }
    tile.setAttribute("aria-label", `${this._tileName}: ${els.state.textContent}`);
  }

  _startTick() {
    if (!this._tick) this._tick = setInterval(() => this._update(), 1000);
  }

  _stopTick() {
    if (this._tick) {
      clearInterval(this._tick);
      this._tick = null;
    }
  }
}

// Guard against the file being loaded twice (e.g. an old /local resource
// left over from a manual installation).
if (!customElements.get("hourly-timer-card")) {
  customElements.define("hourly-timer-card", HourlyTimerCard);

  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "hourly-timer-card",
    name: "Dial Timer Card",
    description: "Circular slider to turn a device on now or later for a set time, with a live countdown.",
    preview: true,
    documentationURL: "https://github.com/hod25/ha-dial-timer",
  });

  console.info(
    `%c DIAL-TIMER-CARD %c v${CARD_VERSION} `,
    "color: white; background: #03a9f4; font-weight: 700;",
    "color: #03a9f4; background: white; font-weight: 700;"
  );
}
})();
