# Material Tag

QR tag material tracking for yards and plants.

| File | What it is | Who uses it |
|---|---|---|
| `index.html` | Crew scanner, standard layout | Crew phones |
| `yard.html` | Crew scanner, big-button layout (turned on per company in Admin → Custom setup) | Crew phones |
| `dashboard.html` + `manage.js` | Supervisor dashboard and the Manage tab | Leaders (leader PIN) |
| `admin.html` | Customers, PINs, tags, page looks, messages | Owner only (admin key) |
| `app.js` | Backend link (line 6) and sign-in, shared by every page | — |
| `look.js` | Each company's page look and crew layout | — |
| `offline.js` | Keeps the crew scanner working with no signal (saved tag list, outbox, status badge) | Crew phones |
| `sw.js` | Saves the crew scanner's files on the phone so it opens with no signal | Crew phones |
| `New-Customer-Form.xlsx` | Blank setup form sent to new customers | Admin page download |
| `manifest.webmanifest`, `icon-192.png`, `icon-512.png` | "Add to Home Screen" app icon | Phones |

The backend is a Google Apps Script web app (`Code.gs`, `Customize.gs`, `Supervisor.gs`). It is kept in Apps Script, not here.

**This repo is public.** Never add the Apps Script code, the admin key, PINs, or customer sheet links.
