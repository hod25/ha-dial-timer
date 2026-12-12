<img src="https://raw.githubusercontent.com/hod25/ha-dial-timer/main/custom_components/hourly_timer/brand/icon.png" alt="" width="72" align="right">

# Dial Timer for Home Assistant

[![HACS](https://img.shields.io/badge/HACS-Default-41BDF5.svg)](https://hacs.xyz)
[![Validate](https://github.com/hod25/ha-dial-timer/actions/workflows/validate.yml/badge.svg)](https://github.com/hod25/ha-dial-timer/actions/workflows/validate.yml)
![Home Assistant](https://img.shields.io/badge/Home%20Assistant-2025.8%2B-blue.svg)

Turn a device on now or later for a set number of minutes, from a circular dial. It turns off on its own when the time is up.
Useful for an electric water heater (boiler), fans, garden lights, irrigation, or anything else you tend to forget to turn off.

It includes a dashboard card that shows a live countdown and a dial for setting the time.

<table>
  <tr>
    <td align="center"><img src="https://raw.githubusercontent.com/hod25/ha-dial-timer/main/docs/images/card-running.png" alt="Dial Timer card for a fan, running: the ring is filled to 35:35 with the end time 11:40 PM, and minus, stop and plus buttons sit in the ring's bottom opening" width="250"></td>
    <td align="center"><img src="https://raw.githubusercontent.com/hod25/ha-dial-timer/main/docs/images/card-controls.png" alt="Dial Timer card for a boiler, off: the center says Off, Tap to turn on, with minus and plus buttons in the ring's opening and a 2-hour ring" width="250"></td>
    <td align="center"><img src="https://raw.githubusercontent.com/hod25/ha-dial-timer/main/docs/images/card-controls-presets.png" alt="Dial Timer card for a boiler, off, with minus and plus buttons in the ring and 15 min, 30 min and 1 h quick-time buttons below" width="250"></td>
  </tr>
  <tr>
    <td><b>Running</b>, with −/■/+ in the ring<br><code>show_controls: true</code></td>
    <td><b>Shorter ring</b> (2 hours)<br><code>show_controls: true</code><br><code>max_minutes: 120</code></td>
    <td><b>With quick times</b><br><code>show_controls: true</code><br><code>show_presets: true</code></td>
  </tr>
</table>

All three use `dial_scale: progressive`: the small notch on the ring marks where the one-minute steps end. By default the card shows just the dial, and `layout: tile` turns it into a one-row tile that opens the dial.

> The integration's domain is `hourly_timer` (its original name), so the `hourly_timer.schedule` action and the `custom:hourly-timer-card` card type keep that name.

## Features

- **No automations needed.** Pick an entity and you get a timer for it.
- **Add time on the fly.** The card's **−/+** and the `hourly_timer.extend` action add or take away minutes from a running timer, to the second.
- **Now or later.** Turn the device on right away, or schedule it to turn on later, for example in an hour for 45 minutes.
- **Survives restarts.** Running and scheduled timers keep going after Home Assistant restarts. If the start or end time passed while Home Assistant was down, the device is turned on or off as soon as it starts again.
- **Follows the device.** If you turn the device off by hand while the timer runs, the timer is cancelled.
- **Works with** `switch`, `light`, `fan`, `climate` and `input_boolean` entities.
- **Card included.** The card is loaded automatically, so you don't need to add a resource.

## Installation

### Home Assistant Marketplace / HACS (recommended)

On Home Assistant 2026.11 and newer, HACS is built in as the **Marketplace** (Settings → Marketplace). On older versions, use HACS.

1. Open the **Marketplace** (or HACS) and search for **Dial Timer**.
2. Download it, then restart Home Assistant.

### Manual

Copy `custom_components/hourly_timer` into your `/config/custom_components/` folder and restart Home Assistant.

## Setup

1. Go to **Settings → Devices & services → Add integration** and choose **Dial Timer**.
2. Pick the entity to control, for example `switch.boiler`.

You get three entities. If the controlled entity belongs to a device, they appear on that device's page.

| Entity | What it does |
| --- | --- |
| `number.<name>_timer_duration` | Set it to a number of minutes (1–1440) to turn the device on now for that long. Setting it again restarts the countdown. `0` turns the device off, or cancels a schedule that hasn't started yet. It goes back to `0` when the timer ends. The `starts_at` and `ends_at` attributes hold the times. |
| `sensor.<name>_timer_starts` | When a scheduled timer will turn the device on, or *unknown* when nothing is scheduled. |
| `sensor.<name>_timer_ends` | When the device will be turned off, or *unknown* when no timer is running or scheduled. |

## Dashboard card

```yaml
type: custom:hourly-timer-card
entity: number.boiler_timer_duration
title: Boiler
```

The card is a circular slider. The ring is a timeline that starts now.

- **On without a timer:** tap the center. The card shows **On · No timer** with a pulsing ring, and tapping again turns it off. It also shows this when the device was turned on some other way, for example from a wall switch. To add a timer, drag the ring.
- **Start now:** drag the ring to choose how long, then let go.
- **Start later:** drag the **▶** handle on the outer ring forward. The start snaps to round clock times (14:00, 14:05…). Drag the ring to change how long it stays on.
- While a timer runs or waits, the center shows a live countdown and a stop button that turns it off or cancels the schedule.

For a smaller card, use `layout: tile`. It fits in one row, like the tile card, and opens the dial when you tap it.

The card is compact by default: just the dial. Turn on `show_controls` for **−/+** buttons and `show_presets` for quick times, from the visual editor or in YAML.

| Option | Default | Description |
| --- | --- | --- |
| `entity` | *required* | The timer's `number` entity. An `input_number` also works, but without the countdown. |
| `title` | none | Card title. |
| `layout` | `dial` | `dial`: the full dial. `tile`: a one-row tile with a small progress ring, the name and a countdown. Tapping the tile opens the dial in a popup, with **−/+** and the quick times (turn them off with `show_controls: false` / `show_presets: false`). |
| `icon` | the device's icon | Icon for the tile. |
| `max_minutes` | `240` | Time at the end of the ring. It can't be higher than the entity's maximum (1440). |
| `dial_step` | `5` | Minutes per step for dragging and for **−/+**. |
| `dial_scale` | `linear` | `linear`: every minute takes the same space on the ring. `progressive`: the first `fine_minutes` go one minute at a time, then `dial_step` at a time, and every step takes the same space. A small notch on the ring shows where the one-minute steps end. |
| `fine_minutes` | `15` | With `dial_scale: progressive`, how many minutes at the start go one minute at a time. |
| `show_controls` | `false` | Show **−/+** buttons in the ring. While a timer runs or waits, they add or take away one step from it, to the second. |
| `show_presets` | `false` | Show quick-time buttons under the dial. It turns on by itself when you set `presets`. |
| `presets` | `[15, 30, 60]` | Minutes for the quick-time buttons. |
| `show_hints` | `false` | Show a help line under the dial. |
| `show_start_at` | `true` | Show a ⏰ button in the corner. It opens a panel to turn the device on at a set time (today, or tomorrow if that time has passed) for a set number of minutes: type the minutes or use **−/+** and the quick times. The card remembers the last time and length you chose. |
| `show_on_time` | `true` | While the device is on, show how long it has been on: counting up in the middle of the dial when there is no timer, and above the countdown when there is one. It is taken from the device's last state change, so it starts again after a Home Assistant restart. |
| `hold_action` | `more-info` | What a long press on the dial's center or on the tile does. By default it opens Home Assistant's more-info dialog for the device the timer controls. It takes Home Assistant's usual actions (`navigate`, `toggle`, `perform-action`…), and `action: none` turns it off. |
| `center_tap` | `toggle` | `toggle`: tapping the center turns the device on or off without a timer. `none`: the center does nothing. Use `none` for devices that must never stay on without a timer, like a water heater. |

To change the ring color, set `--hourly-timer-color` with [card-mod](https://github.com/thomasloven/lovelace-card-mod) or a theme.

### A device's own countdown

Some devices have a countdown of their own: for example, Tuya sockets get a **Countdown** entity per socket ([home-assistant/core#195998](https://github.com/home-assistant/core/pull/195998), in the next Home Assistant release). The card can drive it instead of the integration's timer. The device then turns itself off at the end, even if Home Assistant is down or restarting.

```yaml
type: custom:hourly-timer-card
entity: number.kitchen_plug_countdown
```

- Use the countdown's `number` entity (device class `duration`). The card converts its unit (seconds, minutes or hours) to the minutes on the dial.
- The card finds the switch on the same device by itself. If the device has more than one switch, light or fan, set `target`, for example `target: switch.kitchen_plug_socket_1`.
- To start, the card turns the switch on, waits until it reports on, and then sets the countdown. Whenever the card turns the switch off, it clears the countdown first, because a countdown that runs out toggles the device and would turn it back on.
- No scheduling (▶) in this mode. The countdown is counted from when it was set, so after a Home Assistant restart the time shown may be off until the device reports again.

| Option | Default | Description |
| --- | --- | --- |
| `target` | found on the device | The switch, light or fan that a device countdown turns on and off. Only needed when the device has more than one. |

## Using it in automations

The number entity is a regular `number`, so you can start a timer from any automation or script:

```yaml
action: number.set_value
target:
  entity_id: number.boiler_timer_duration
data:
  value: 45
```

To start later, use the `hourly_timer.schedule` action with either `start_in` (minutes from now) or `start_at` (a date and time):

```yaml
action: hourly_timer.schedule
target:
  entity_id: number.boiler_timer_duration
data:
  duration: 45
  start_in: 60
```

The card's ⏰ button (`show_start_at`) does the same with `start_at`, so you can pick a time further away than the ring reaches, such as tomorrow at 06:30.

If a timer is running when you schedule a new one, the device is turned off until the new start time.

To add time to a running or scheduled timer, use `hourly_timer.extend`. It moves the end by exactly that many minutes, to the second. Use negative minutes to take time away; if no time is left, the device turns off. On a scheduled timer only the end moves. Without a timer, positive minutes start one.

```yaml
action: hourly_timer.extend
target:
  entity_id: number.boiler_timer_duration
data:
  minutes: 10
```

For example, add 10 minutes to the water heater every time someone walks into the bathroom.

## Upgrading from 2.x

Version 2.x tried to create an `input_number.<name>_duration` helper, but that never worked. Version 3 creates its own `number` entity instead.

- Point your cards at the new `number.<name>_timer_duration` entity.
- If you copied `hourly-timer-card.js` to `/config/www` by hand, delete it and remove the `/local/hourly-timer-card.js` dashboard resource. The integration now loads the card itself.

## Development

Run the tests with Docker:

```bash
docker run --rm -v "$PWD:/repo" -w /repo python:3.14-slim \
  sh -c "pip install -q -r requirements_test.txt && pytest"
```

## License

MIT. See [LICENSE](LICENSE).
