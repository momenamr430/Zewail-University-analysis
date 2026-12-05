# Zewail University Academic Analytics Dashboard

A small Flask application that serves the existing HTML/CSS/Vanilla JavaScript dashboard and reads analytics from PostgreSQL (Neon). Charts use amCharts 5 from its CDN.

The dataset is an educational simulation, not official Zewail City academic records. School and program allocations are simulated. Registrations are course registrations, not unique students.

## Requirements

- Python 3.10 or newer
- A reachable PostgreSQL database containing the project schema and `v_performance` view (the configured Neon database)

## Install

Open PowerShell in this folder and create an isolated environment:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

## Configure Neon

Set `DATABASE_URL` to your own Neon connection string. Use the pooled or direct connection URL from Neon and require SSL. Do not share or commit the URL; it contains a password.

For the current PowerShell session:

```powershell
$env:DATABASE_URL = "postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require"
```

Alternatively, create a local `.env` file beside `app.py` with one line:

```text
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
```

The app reads `DATABASE_URL` from the process environment first, then from `.env`. The `.env` file is ignored by Git. Each teammate must use their own authorized database credentials; do not send credentials in chat or commit them.

The database must already have the eight project tables and the `v_performance` view. Starting the dashboard does not perform a database migration.

## Run

```powershell
python app.py
```

Open <http://127.0.0.1:8000/>. Stop Flask with `Ctrl+C`.

The API health check is available at <http://127.0.0.1:8000/api/health>. The dashboard obtains its filter and chart data from `/api/filters` and `/api/dashboard`.

## Project files

- `app.py` — Flask API and PostgreSQL queries.
- `index.html`, `styles.css`, `dashboard.js` — dashboard frontend.
- `Project_Report.pdf`, `how_to_run.doc` — assignment deliverables.
- `requirements.txt` — Python dependencies.
- `zewail_university.db` — original SQLite backup; excluded from Git.
- `.env` — local credentials; private and excluded from Git.
