# Coastal Forager

<!-- site-summary:start -->
<!-- This section is this project's card on https://patmendus.com and is copied there daily.
     Keep it true of what's on main: one plain-text summary line (max 160 characters), then 1-6 short bullets.
     See CLAUDE.md ("Site summary"). -->
Where and when to go shellfishing in Washington State.

- Shows which public beaches are safe and in season for each species, from WA DOH, WDFW and NOAA data synced on a schedule.
- Shows each beach's next good foraging day for your species, hours, best seasons, projected closures and low tide height.
- Shows the water height hour by hour, and every high and low up to 8 weeks ahead, for any beach or NOAA tide station.
- Shows temperature, weather, wind speed and wind direction now, hour by hour and for 7 days at each beach and station.
- A tide map of every NOAA station in the US, with a 24-hour slider, place search and a 7-day view per station.
- Push alerts for good days at your favorite beaches, plus a home-screen widget with the tide height now and tap-to-refresh.
<!-- site-summary:end -->

<!-- site-icon: apps/mobile/assets/images/icon.png -->
<!-- site-screenshot: docs/screenshot.jpg -->
![Screenshot of Coastal Forager](docs/screenshot.jpg)

Where and when to go shellfishing in Washington State. The app shows which
public beaches are safe and in season for each species, and finds the next
day when the tide is low enough during the hours you want to be out.

Research behind it (species, tide heights, beaches, data sources):
[docs/research.md](docs/research.md).

It also carries everything from the earlier TideWidget app, which it
replaces: a tide map of every NOAA station in the US (dots colored blue at
low tide through red at high tide, with a 24-hour slider and play button),
search for places and stations, a 7-day view per station (with the water
height hour by hour, also on each beach page), Areas (stations
that tide together), and a resizable tide widget that can show a plain
station.

> Guidance only. Before you harvest, check the
> [DOH shellfish safety map](https://doh.wa.gov/shellfishsafety) or call the
> biotoxin hotline at 1-800-562-5632, and confirm the WDFW season.

## Layout

| Path | What it is |
| --- | --- |
| `packages/core` | Shared TypeScript: species table, NOAA/DOH/WDFW parsers, sun times, scoring and "next ideal day" search. Runs in Node, Deno and React Native. |
| `supabase/migrations` | Postgres + PostGIS schema with row-level security. |
| `supabase/seed.sql` | Species seed, generated from `packages/core/src/species.ts` (`npm run gen:seed`). |
| `supabase/functions` | Scheduled sync jobs and the `send-alerts` push job (Deno edge functions). |
| `supabase/cron.sql` | Schedules every job with `pg_cron` + `pg_net`. |
| `scripts/deploy-supabase.sh` | One-shot backend deploy: schema, seed, functions, first sync, schedules. |
| `apps/mobile` | Expo app (iOS, Android, web): Map, Tides (tide map, station week view, Areas), Today, Beaches, Beach detail, Settings, home-screen widget. |

## Data sources

| Data | Source | Job | Schedule |
| --- | --- | --- | --- |
| Beaches, safe-to-harvest status, species closures, clam/oyster seasons | WA DOH Recreational Shellfish Beaches ArcGIS layer | `sync-doh` | Hourly |
| Tide stations and high/low predictions (ft MLLW) | NOAA CO-OPS Data and Metadata APIs | `sync-tides` | Daily (40 stations per run) |
| Tide map, station week view and Areas (any US station) | NOAA CO-OPS, read directly by the app (only stations on screen) | none | On demand, cached 6 hours |
| Temperature, weather, wind speed and direction (now, 24 hours, 7 days) | [Open-Meteo](https://open-meteo.com/) forecast API (free, no key, CC BY 4.0), read directly by the app | none | On demand, cached 30 minutes |
| Place search on the tide map | OpenStreetMap Nominatim (on Enter or a pause in typing) | none | On demand |
| Razor clam dig days | WDFW razor clam page (no feed; parsed) | `sync-razor-digs` | Daily |
| Which species are common on each beach | WDFW beach page "Harvest profile" (parsed) | `sync-beach-profiles` | Every 30 min, 25 beaches a batch |
| Sunrise and sunset | Computed in `packages/core/src/sun.ts` | none | n/a |
| Good-day push alerts | Users' favorites and settings + the tables above, sent with the Expo push API | `send-alerts` | Every 15 min |

## How a day is rated

1. **Gate.** The WDFW season must be open on that date, DOH must not have the
   species closed, and razor clams need an announced dig. Failing days show as
   **Closed**, never as a low score.
2. **Tide fit.** 1 at or below the species' ideal low tide, 0 at or above its
   marginal height, linear in between. Users can override both per species.
3. **Window fit.** Share of the harvest window around low tide that falls in
   the user's hours: daylight by default (sunrise − 1 h to sunset + 1 h), or a
   custom range such as 10am–2pm or 6pm–10pm (ranges may cross midnight).

`score = tideFit × windowFit` → Great ≥ 0.8, Good ≥ 0.5, Marginal ≥ 0.2, else Poor.

## Development

```sh
npm install
npm test            # vitest, packages/core
npm run typecheck
npm run gen:seed    # after editing species.ts
```

### App

```sh
cd apps/mobile
npx expo start          # press w for web
npx expo export --platform web   # static single-page build in dist/
```

The app reads from Supabase and falls back to the DOH layer and NOAA directly
when the backend is unreachable (razor clam digs and harvest profiles need the
backend). Everything is cached on the device, so it opens offline.

### Web app on GitHub Pages

Each push to `main` publishes the web build to
https://patmendus.com/costal_forager/ via `.github/workflows/web-pages.yml`.
The build sets `EXPO_BASE_URL=/costal_forager` (read in `apps/mobile/app.config.js`)
so assets and routes live under the repo path. One-time setup: Settings > Pages >
Source = GitHub Actions.

There is no sign-in. On first launch the app creates an anonymous Supabase
account for the install, which backs up favorites and settings and owns the
push token for alerts. Data does not move between devices and is lost if the
app is deleted; a later "Sign in with Apple/Google" can link to the same
anonymous account to keep it.

Push alerts, the home-screen widget and background refresh need a
**development build** (they don't run in Expo Go):

```sh
npm i -g eas-cli
cd apps/mobile
eas init                       # creates the EAS project and writes its projectId to app.json
eas build --profile development --platform android   # or ios
```

* **iOS** needs an Apple Developer account (push certificates, the widget
  extension and the `group.com.mendus59.coastalforager` App Group). EAS sets
  these up on the first build.
* **Android** push needs an FCM key uploaded to EAS
  (`eas credentials`, then "Google Service Account Key for FCM V1").
* The "Tides" widget (Android 3x1 by default, resizable from 1x1 to 3x2 and up, iOS
  medium) shows one beach and species, picked in Settings (or the first
  favorite), with the next high and low tide, a 24-hour tide chart drawn like
  TideWidget's (smooth curve, red dots on highs, blue on lows, a dashed line at
  now, green shading where the water is low enough for the species), and the
  day's rating as a colored dot in the corner. Like TideWidget it fits itself
  to its size: compact times at 1 column, High and Low at 2, the beach,
  species and heights at 3. Up to 150 dp tall (3x1, 4x1 and short
  2-row cells) the times sit beside the chart; taller, the chart sits below
  them with the height-now label in its own row, and the layout allows for
  the phone's text size setting. After the widget is placed or resized the app
  redraws the chart for its new shape a few seconds later; until then the
  closest drawn shape is scaled to fit, never stretched. Android widgets
  have no canvas, so the app draws the chart into PNGs
  (`packages/core/src/tidechart.ts`, `apps/mobile/lib/widget-chart.ts`), and
  `scripts/patch-expo-widgets.cjs` passes the widget's size and the time to
  its layout. Tapping it opens that beach. iOS gets a timeline of entries;
  Android gets a snapshot, refreshed by a background task every few hours and
  whenever the app opens. Between those, Android redraws the widget every 30
  minutes, and the layout draws the now line and picks the next high and low
  from the time it renders, so they stay current. On Android (2 columns and
  wider), tapping the ↻ in the top-right corner refreshes it on the spot: the
  now line jumps to the current time, and the app's background task runs at
  once to fetch fresh tides and redraw the chart.

#### Android APK without an Expo account

The **Android APK** workflow (`.github/workflows/android-apk.yml`) runs
`expo prebuild` and Gradle on every push to `main` that touches the app, or
from Actions > Android APK > Run workflow. The APK is published to the
`android-latest` pre-release on GitHub; open that page on the phone, download
`coastal-forager.apk` and allow installs from the browser when Android asks.
The same build is also there as `coastal-forager-<version>.apk` (app.json's
version plus the build number, such as `coastal-forager-1.0.0.42.apk`). The
fixed name means
<https://github.com/mendus59/costal_forager/releases/download/android-latest/coastal-forager.apk>
always downloads the newest build.
It is signed with the template debug key, so new builds install over old ones,
but it can't go to the Play Store. The widget, background refresh and local
data work in it; push alerts don't until `eas init` adds a project ID and an
FCM key is set up.

To build locally (needs the Android SDK and JDK 17+):

```sh
cd apps/mobile
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease   # app/build/outputs/apk/release/app-release.apk
```

### Supabase

Project `sngnpyvxufllutqrwqjw`. The app has its URL and anon key built in
(`apps/mobile/lib/supabase.ts`; `EXPO_PUBLIC_SUPABASE_URL` and
`EXPO_PUBLIC_SUPABASE_ANON_KEY` override them). The anon key is public by
design; row-level security protects user data.

Deploy everything with:

```sh
SUPABASE_ACCESS_TOKEN=... SUPABASE_DB_PASSWORD=... \
SUPABASE_SERVICE_ROLE_KEY=... scripts/deploy-supabase.sh
```

It links the project, applies migrations, loads `supabase/seed.sql`, deploys
the five functions, runs the first `sync-doh`, `sync-tides` and
`sync-razor-digs`, stores `project_url` and `service_role_key` in Vault and
runs `supabase/cron.sql` to schedule the jobs. The functions only accept the
service role key as a bearer token. `send-alerts` also takes `?dry=1` to
build alerts without sending, and `?at=<ISO time>` to replay a slot.

Or run the **Deploy Supabase** GitHub Action (Actions > Deploy Supabase >
Run workflow), which reads those three values from the repository secrets,
runs the script above and then `scripts/set-auth-config.sh`, which turns on
anonymous sign-ins (Authentication > Sign In / Providers > "Allow anonymous
sign-ins"). No email setup is needed.
