"""Small Flask API for the Zewail academic analytics dashboard."""
import os
from pathlib import Path

from flask import Flask, jsonify, request, send_file
import psycopg
from psycopg.rows import dict_row

app = Flask(__name__)
DATABASE_URL = os.environ.get("DATABASE_URL", "")
if not DATABASE_URL:
    env_file = Path(__file__).with_name(".env")
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line.startswith("DATABASE_URL="):
                DATABASE_URL = line.split("=", 1)[1].strip().strip("\"'")
                break
NOTICE = (
    "Educational simulation based on a public course dataset; not official Zewail City records. "
    "School and program allocations are simulated. Registrations are enrollments, not unique students."
)


def connect_database():
    """Open an SSL connection to the configured Neon PostgreSQL database."""
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not configured in the environment or project .env file.")
    return psycopg.connect(DATABASE_URL, sslmode="require", row_factory=dict_row)


def get_rows(connection, sql, values=()):
    """Run a query and return rows as ordinary dictionaries."""
    return [dict(row) for row in connection.execute(sql, values).fetchall()]


def get_filter_options(connection, school=""):
    """Read semester, department, course type, school, and program choices."""
    semesters = get_rows(
        connection,
        "SELECT semester_name AS value FROM semesters ORDER BY year, term_order",
    )
    departments = get_rows(
        connection,
        "SELECT department_name AS value FROM departments ORDER BY department_name",
    )
    course_types = get_rows(
        connection,
        "SELECT type_name AS value FROM course_types ORDER BY type_name",
    )
    schools = get_rows(
        connection,
        "SELECT DISTINCT school AS value FROM v_performance ORDER BY school",
    )
    if school and school != "All schools":
        programs = get_rows(
            connection,
            "SELECT p.program_name AS value FROM programs p "
            "JOIN schools s ON s.school_id = p.school_id "
            "WHERE s.school_name = %s ORDER BY p.program_name",
            (school,),
        )
    else:
        programs = get_rows(connection, "SELECT program_name AS value FROM programs ORDER BY program_name")
    return {
        "semesters": [row["value"] for row in semesters],
        "departments": [row["value"] for row in departments],
        "course_types": [row["value"] for row in course_types],
        "schools": [row["value"] for row in schools],
        "programs": [row["value"] for row in programs],
    }


def build_where(connection, filters):
    """Build a parameterized filter for all dashboard queries."""
    clauses = []
    values = []
    semester_rows = get_rows(
        connection,
        "SELECT semester_name, year, term_order FROM semesters ORDER BY year, term_order",
    )
    semester_order = {row["semester_name"]: (row["year"], row["term_order"]) for row in semester_rows}
    start = filters.get("semester_from", "")
    end = filters.get("semester_to", "")
    if start and start not in semester_order:
        raise ValueError("Choose a starting semester from the available options.")
    if end and end not in semester_order:
        raise ValueError("Choose an ending semester from the available options.")
    if start and end and semester_order[start] > semester_order[end]:
        raise ValueError("Starting semester must be on or before ending semester.")
    if start:
        year, term = semester_order[start]
        clauses.append("(year > %s OR (year = %s AND term_order >= %s))")
        values.extend([year, year, term])
    if end:
        year, term = semester_order[end]
        clauses.append("(year < %s OR (year = %s AND term_order <= %s))")
        values.extend([year, year, term])

    # These column names are fixed in code; only filter values use SQL parameters.
    for key, column in [
        ("department", "source_department"),
        ("course_type", "course_type"),
        ("school", "school"),
        ("program", "program"),
    ]:
        value = filters.get(key, "")
        if value:
            clauses.append(f"{column} = %s")
            values.append(value)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    return where, values


def dashboard_data(connection, where, values):
    """Calculate the KPI values and all chart data in PostgreSQL."""
    overview = get_rows(
        connection,
        "SELECT COUNT(*) AS course_records, COUNT(DISTINCT course_id) AS total_courses, "
        "SUM(student_count) AS total_registrations, "
        "ROUND(SUM(student_count * average_grade)::numeric / NULLIF(SUM(student_count), 0), 2) AS weighted_grade, "
        "ROUND(SUM(student_count * pass_percentage)::numeric / NULLIF(SUM(student_count), 0), 2) AS weighted_pass "
        "FROM v_performance" + where,
        values,
    )[0]
    return {
        "overview": overview,
        "at_risk": get_rows(
            connection,
            "SELECT course_id, source_department, course_type, STRING_AGG(semester, ', ') AS semesters, "
            "SUM(student_count) AS student_count, "
            "ROUND(SUM(student_count * average_grade)::numeric / NULLIF(SUM(student_count), 0), 2) AS average_grade, "
            "ROUND(SUM(student_count * pass_percentage)::numeric / NULLIF(SUM(student_count), 0), 2) AS pass_percentage "
            "FROM v_performance" + where + " GROUP BY course_id, source_department, course_type "
            "HAVING SUM(student_count) > 0 ORDER BY pass_percentage, course_id LIMIT 5",
            values,
        ),
        "scatter": get_rows(
            connection,
            "SELECT course_id, source_department, course_type, STRING_AGG(semester, ', ') AS semester, "
            "SUM(student_count) AS student_count, "
            "ROUND(SUM(student_count * average_grade)::numeric / NULLIF(SUM(student_count), 0), 2) AS average_grade, "
            "ROUND(SUM(student_count * pass_percentage)::numeric / NULLIF(SUM(student_count), 0), 2) AS pass_percentage "
            "FROM v_performance" + where + " GROUP BY course_id, source_department, course_type "
            "HAVING SUM(student_count) > 0 ORDER BY course_id",
            values,
        ),
        "department_types": get_rows(
            connection,
            "SELECT source_department, course_type, SUM(student_count) AS registrations "
            "FROM v_performance" + where + " GROUP BY source_department, course_type ORDER BY registrations DESC",
            values,
        ),
        "departments": get_rows(
            connection,
            "SELECT source_department, SUM(student_count) AS registrations "
            "FROM v_performance" + where + " GROUP BY source_department ORDER BY registrations DESC",
            values,
        ),
        "courses": get_rows(
            connection,
            "SELECT course_id, source_department, course_type, STRING_AGG(semester, ', ') AS semester, "
            "SUM(student_count) AS student_count, "
            "ROUND(SUM(student_count * average_grade)::numeric / NULLIF(SUM(student_count), 0), 2) AS average_grade, "
            "SUM(course_hours) AS course_hours, "
            "ROUND(SUM(student_count * pass_percentage)::numeric / NULLIF(SUM(student_count), 0), 2) AS pass_percentage "
            "FROM v_performance" + where + " GROUP BY course_id, source_department, course_type "
            "HAVING SUM(student_count) > 0 ORDER BY student_count DESC LIMIT 10",
            values,
        ),
        "instructors": get_rows(
            connection,
            "SELECT instructor_name, SUM(student_count) AS registrations, SUM(course_hours) AS teaching_hours "
            "FROM v_performance" + where + " GROUP BY instructor_name ORDER BY teaching_hours DESC",
            values,
        ),
        "semesters": get_rows(
            connection,
            "SELECT semester, year, term_order, "
            "ROUND(SUM(student_count * average_grade)::numeric / NULLIF(SUM(student_count), 0), 2) AS weighted_grade, "
            "ROUND(SUM(student_count * pass_percentage)::numeric / NULLIF(SUM(student_count), 0), 2) AS weighted_pass "
            "FROM v_performance" + where + " GROUP BY semester, year, term_order ORDER BY year, term_order",
            values,
        ),
        "department_pass": get_rows(
            connection,
            "SELECT source_department, "
            "ROUND(SUM(student_count * pass_percentage)::numeric / NULLIF(SUM(student_count), 0), 2) AS weighted_pass "
            "FROM v_performance" + where + " GROUP BY source_department ORDER BY weighted_pass DESC",
            values,
        ),
        "department_share": get_rows(
            connection,
            "SELECT source_department, SUM(student_count) AS registrations "
            "FROM v_performance" + where + " GROUP BY source_department ORDER BY registrations DESC",
            values,
        ),
        "course_types": get_rows(
            connection,
            "SELECT course_type, COUNT(*) AS course_records "
            "FROM v_performance" + where + " GROUP BY course_type ORDER BY course_records DESC",
            values,
        ),
    }


@app.after_request
def allow_dashboard_origin(response):
    """Allow a separately hosted static dashboard to call this public sample API."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    return response


@app.get("/")
def home():
    """Serve the single-page dashboard."""
    return send_file(Path(__file__).with_name("index.html"))


@app.get("/styles.css")
def styles():
    return send_file(Path(__file__).with_name("styles.css"), mimetype="text/css")


@app.get("/dashboard.js")
def javascript():
    return send_file(Path(__file__).with_name("dashboard.js"), mimetype="text/javascript")


@app.get("/api/filters")
def filters():
    connection = connect_database()
    try:
        options = get_filter_options(connection, request.args.get("school", ""))
    finally:
        connection.close()
    return jsonify({"data": options, "notice": NOTICE})


@app.get("/api/dashboard")
def dashboard():
    connection = connect_database()
    try:
        where, values = build_where(connection, request.args)
        data = dashboard_data(connection, where, values)
        data["filters"] = get_filter_options(connection, request.args.get("school", ""))
    except ValueError as error:
        connection.close()
        return jsonify({"error": str(error)}), 400
    except psycopg.Error:
        connection.close()
        app.logger.exception("Dashboard query failed")
        return jsonify({"error": "The dashboard could not read the database."}), 500
    connection.close()
    return jsonify({"data": data, "notice": NOTICE})


@app.get("/api/health")
def health():
    connection = connect_database()
    try:
        records = connection.execute("SELECT COUNT(*) AS records FROM v_performance").fetchone()["records"]
    finally:
        connection.close()
    return jsonify({"status": "ok", "records": records})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), debug=False)
