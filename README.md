# Wearline – Preventive Maintenance (static edition)

Wearline tracks wear parts on production machines by **production runtime**, gives urgent and weekly alerts, shows a monthly schedule, and flags parts that fail before their interval is up.

This is the **fully static, browser-only** build. It needs no server, no build step and no database: all logic runs in the browser and your data is stored in **`localStorage`** in your own browser. It is made for **GitHub Pages** (`https://<user>.github.io/<repo>/`) and uses relative paths only.

## Run locally
```bash
npx serve .                 # or: python3 -m http.server 8080
```
Then open the URL shown. (Opening `index.html` straight from disk via `file://` also works in most browsers.)

## Deploy to GitHub Pages
1. Push the contents of this folder to a repository (root of the `main` branch, or a `docs/` folder).
2. In the repository, go to **Settings → Pages → Build and deployment → Deploy from a branch** and pick the branch and folder.
3. The app is then available at `https://<user>.github.io/<repo>/`. The `.nojekyll` file makes Pages serve the files as they are.

## Your data
- On your **first visit**, demo data is generated with dates relative to the current time: three machines, twelve parts and a service history with premature failures.
- Data is saved per browser and per origin in `localStorage` (key `wearline.db.v1`). Other visitors never see your data, and clearing site data deletes it.
- The **Data** box in the sidebar footer offers:
  - **Reset demo data**: replaces everything with fresh demo data.
  - **Start empty**: removes all machines, parts and logs.
  - **Export**: downloads a JSON backup (`wearline-backup-YYYY-MM-DD.json`).
  - **Import**: restores a backup. This also accepts the `data/db.json` file from the original Node version.
- Changes made in one tab show up in other open tabs automatically.

## Features
- **Machines**: add, edit and delete machines (name, location, planned production hours/day, notes). Start and stop production with one click.
- **Parts** per machine: name, notes, action type (*Replace* / *Maintenance*), and an interval in production hours or production days (converted using hours/day). Interval changes are saved in `intervalHistory`.
- **Alerts**: **Urgent** means less than 48 production hours left, or overdue. **Weekly** means the estimated due date falls on or before Sunday 23:59 of the current week.
- **Schedule**: a month calendar (Mon–Sun) plus a "next 30 days" list. Projected later cycles are shown dashed.
- **Service logging**: Replaced / Maintained / ⚠ Breakdown, with the date and time it was done. Logging a service resets the countdown from that time.
- **Premature failures report** and the full **Service log**. Logs are kept even if a machine or part is deleted.

## Runtime and alert logic
- Each machine stores run periods `[{start, end|null}]`. Start opens a period and Stop closes it.
- `used` = runtime of the machine between `part.lastResetAt` and now, so stopped time never counts. `remaining = intervalHours − used`.
- Estimated due date = `now + remaining ÷ (hoursPerDay / 24)`. For a stopped machine the countdown is paused (marked *Paused*).
- **Premature**: `lifetime < interval` and the service was logged as a Breakdown, or a planned service was done before 90% of the interval was used.
- The UI refreshes every 60 s.

## Files
| File | Purpose |
|---|---|
| `index.html` | App shell |
| `styles.css` | Styles |
| `js/backend.js` | Client-side port of the original Express API, runtime logic, demo seed and storage. `WearlineBackend.request(method, path, body)` emulates the old `/api/*` endpoints using `localStorage`. |
| `js/app.js` | UI (vanilla JS single-page app with hash routing) |
| `favicon.svg` | Icon |
| `test-backend.js` | Optional: `node test-backend.js` runs the original API test suite against `js/backend.js` |

## Limitations compared with the server version
- Data is not shared between devices or users. Use Export/Import to move it.
- `localStorage` is limited to about 5 MB per origin, which is plenty for thousands of log entries.
