// Set this before the script when the API is hosted on a separate server.
const API_BASE = window.DASHBOARD_API_BASE || window.location.origin;
const chartRoots = {};
const palette = ["#3672cf", "#168f91", "#6f9fe4", "#65b6b0"];
const filterIds = ["semester-from", "semester-to", "course-type", "school", "program"];

function selectedFilters() {
  return {
    semester_from: document.getElementById("semester-from").value,
    semester_to: document.getElementById("semester-to").value,
    department: document.querySelector('input[name="department"]:checked')?.value || "",
    course_type: document.getElementById("course-type").value,
    school: document.getElementById("school").value,
    program: document.getElementById("program").value
  };
}

async function requestJson(path, parameters = {}) {
  const query = new URLSearchParams();
  Object.entries(parameters).forEach(([key, value]) => { if (value) query.set(key, value); });
  const response = await fetch(`${API_BASE}${path}${query.size ? `?${query}` : ""}`, { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The dashboard API is unavailable.");
  return result;
}

function showMessage(text, kind = "") {
  const box = document.getElementById("dashboard-message");
  box.textContent = text;
  box.className = text ? `message visible ${kind}` : "message";
}

function setConnection(state) {
  const element = document.querySelector(".connection");
  element.className = `connection ${state}`;
  document.getElementById("connection-label").textContent = state === "online" ? "Data connected" : "Connection error";
}

function fillSelect(id, values, firstLabel, keepValue = "") {
  const select = document.getElementById(id);
  select.replaceChildren(new Option(firstLabel, ""));
  values.forEach((value) => select.add(new Option(value, value)));
  if (values.includes(keepValue)) select.value = keepValue;
}

function renderDepartments(departments, current = "") {
  const list = document.getElementById("department-options");
  list.replaceChildren();
  ["", ...departments].forEach((department) => {
    const label = document.createElement("label");
    label.className = "radio-option" + (department === current ? " selected" : "");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "department";
    radio.value = department;
    radio.checked = department === current;
    radio.addEventListener("change", () => {
      renderDepartments(departments, department);
      refreshDashboard();
    });
    label.append(radio, document.createTextNode(department || "All departments"));
    list.append(label);
  });
}

async function loadFilterOptions() {
  const school = document.getElementById("school").value;
  const oldType = document.getElementById("course-type").value;
  const oldProgram = document.getElementById("program").value;
  const oldFrom = document.getElementById("semester-from").value;
  const oldTo = document.getElementById("semester-to").value;
  const currentDepartment = document.querySelector('input[name="department"]:checked')?.value || "";
  const result = await requestJson("/api/filters", { school });
  const options = result.data;
  fillSelect("semester-from", options.semesters, "All semesters", oldFrom);
  fillSelect("semester-to", options.semesters, "All semesters", oldTo);
  fillSelect("course-type", options.course_types, "All course types", oldType);
  fillSelect("school", options.schools, "All schools", school);
  fillSelect("program", options.programs, "All programs", oldProgram);
  renderDepartments(options.departments, currentDepartment);
}

function makeRoot(id) {
  if (chartRoots[id]) chartRoots[id].dispose();
  const root = am5.Root.new(id);
  chartRoots[id] = root;
  return root;
}

function emptyChart(root, message = "No matching records") {
  root.container.children.push(am5.Label.new(root, {
    text: message, x: am5.p50, y: am5.p50, centerX: am5.p50, centerY: am5.p50,
    fill: am5.color(0x8391a5), fontSize: 12
  }));
}

// Keep axis labels and titles consistent across all XY charts.
function styleAxisLabels(axis) {
  axis.get("renderer").labels.template.setAll({ fontSize: 12, fill: am5.color(0x65758b) });
}

function makeHorizontalBar(id, data, valueTitle, color, clickAction) {
  const root = makeRoot(id);
  if (!data.length) return emptyChart(root);
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, paddingLeft: 4, paddingRight: 34, paddingTop: 6, paddingBottom: 42
  }));
  const categoryAxis = chart.yAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "category",
    // Keep ten-category rankings from having every other label hidden.
    renderer: am5xy.AxisRendererY.new(root, { inversed: true, minGridDistance: 15 })
  }));
  categoryAxis.set("width", 184);
  categoryAxis.get("renderer").labels.template.setAll({
    fontSize: 12, maxWidth: 172, oversizedBehavior: "wrap", textAlign: "right", paddingRight: 9
  });
  const valueAxis = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: 0, renderer: am5xy.AxisRendererX.new(root, {})
  }));
  styleAxisLabels(valueAxis);
  valueAxis.children.push(am5.Label.new(root, {
    text: valueTitle, x: am5.p50, centerX: am5.p50, paddingTop: 14, fontSize: 13, fill: am5.color(0x53657b)
  }));
  const tooltipText = id === "chart-risk"
    ? "{category} | {department} | {courseType}\nPass rate: {valueX}%"
    : id === "chart-courses" ? "{category}\nRegistrations: {valueX}" : "{category}: {valueX}";
  const series = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis: valueAxis, yAxis: categoryAxis, valueXField: "value", categoryYField: "category",
    tooltip: am5.Tooltip.new(root, { labelText: tooltipText })
  }));
  series.get("tooltip").label.setAll({ fontSize: 11, maxWidth: 230, oversizedBehavior: "wrap" });
  series.columns.template.setAll({ height: am5.percent(62), strokeOpacity: 0, fill: am5.color(color) });
  if (data.some((item) => item.color)) {
    series.columns.template.adapters.add("fill", (fill, target) => {
      const itemColor = target.dataItem?.dataContext?.color;
      return itemColor ? am5.color(itemColor) : fill;
    });
  }
  if (clickAction) series.columns.template.events.on("click", (event) => clickAction(event.target.dataItem.dataContext));
  series.data.setAll(data);
  categoryAxis.data.setAll(data);
  chart.appear(250, 30);
  return { root, chart, series };
}

function makeDepartmentChart(rows, departments) {
  const root = makeRoot("chart-departments");
  if (!departments.length) return emptyChart(root);
  const { chart, legend } = makeLegendChart(root);
  const xAxis = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "category", renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 72 })
  }));
  xAxis.get("renderer").labels.template.setAll({
    fontSize: 12, maxWidth: 112, oversizedBehavior: "wrap", textAlign: "center", centerX: am5.p50, paddingTop: 7
  });
  const yAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, { min: 0, renderer: am5xy.AxisRendererY.new(root, {}) }));
  styleAxisLabels(yAxis);
  chart.set("paddingLeft", 42);
  chart.set("paddingBottom", 42);
  const categories = departments.map((row) => ({ category: row.source_department }));
  xAxis.data.setAll(categories);
  const types = [...new Set(rows.map((row) => row.course_type))];
  types.forEach((type, index) => {
    const series = chart.series.push(am5xy.ColumnSeries.new(root, {
      name: type, xAxis, yAxis, valueYField: "value", categoryXField: "category", clustered: true,
      tooltip: am5.Tooltip.new(root, { labelText: "{name}\n{category}: {valueY}" })
    }));
    series.columns.template.setAll({ width: am5.percent(64), strokeOpacity: 0, fill: am5.color(palette[index % palette.length]) });
    series.columns.template.events.on("click", (event) => selectDepartment(event.target.dataItem.dataContext.category));
    series.data.setAll(departments.map((department) => ({
      category: department.source_department,
      value: rows.find((row) => row.source_department === department.source_department && row.course_type === type)?.registrations ?? null
    })));
  });
  legend.data.setAll(chart.series.values);
  chart.appear(250, 30);
}

// Keep the legend in its own row, above the plot area.
function makeLegendChart(root) {
  root.container.set("layout", root.verticalLayout);
  const legend = root.container.children.push(am5.Legend.new(root, {
    width: am5.percent(100), height: 40, centerX: am5.p50, x: am5.p50,
    paddingTop: 0, paddingBottom: 3
  }));
  legend.labels.template.setAll({
    fontSize: 9, maxWidth: 100, oversizedBehavior: "truncate", fill: am5.color(0x65758b)
  });
  legend.markers.template.setAll({ width: 9, height: 9 });
  legend.itemContainers.template.setAll({ paddingTop: 0, paddingBottom: 0 });
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    width: am5.percent(100), height: am5.percent(100),
    panX: false, panY: false, paddingLeft: 18, paddingRight: 16, paddingTop: 4, paddingBottom: 28
  }));
  return { chart, legend };
}

function makeScatter(rows) {
  const root = makeRoot("chart-scatter");
  if (!rows.length) return emptyChart(root);
  const { chart, legend } = makeLegendChart(root);
  const xAxis = chart.xAxes.push(am5xy.ValueAxis.new(root, { min: 0, renderer: am5xy.AxisRendererX.new(root, {}) }));
  const yAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, { min: 0, max: 4, strictMinMax: true, renderer: am5xy.AxisRendererY.new(root, {}) }));
  styleAxisLabels(xAxis);
  styleAxisLabels(yAxis);
  xAxis.children.push(am5.Label.new(root, { text: "Student Count (registrations)", x: am5.p50, centerX: am5.p50, paddingTop: 10, fontSize: 13, fill: am5.color(0x53657b) }));
  const types = [...new Set(rows.map((row) => row.course_type))];
  types.forEach((type, index) => {
    const series = chart.series.push(am5xy.LineSeries.new(root, {
      name: type, xAxis, yAxis, valueXField: "student_count", valueYField: "average_grade",
      tooltip: am5.Tooltip.new(root, { labelText: "{course_id}  |  {course_type}\n{source_department}, {semester}\nRegistrations: {valueX}\nAverage grade: {valueY}" })
    }));
    series.strokes.template.set("visible", false);
    series.get("tooltip").label.setAll({ fontSize: 11, maxWidth: 240, oversizedBehavior: "wrap" });
    series.set("fill", am5.color(palette[index % palette.length]));
    series.bullets.push(() => am5.Bullet.new(root, {
      sprite: am5.Circle.new(root, { radius: 4, fill: series.get("fill"), fillOpacity: .8, strokeOpacity: 0 })
    }));
    series.data.setAll(rows.filter((row) => row.course_type === type));
  });
  legend.data.setAll(chart.series.values);
  chart.appear(250, 30);
}

function makeLine(id, rows, field, valueTitle, max) {
  const root = makeRoot(id);
  rows = rows.filter((row) => row[field] !== null && row[field] !== undefined);
  if (!rows.length) return emptyChart(root);
  const chart = root.container.children.push(am5xy.XYChart.new(root, {
    panX: false, panY: false, paddingLeft: 16, paddingRight: 14, paddingTop: 4, paddingBottom: 30
  }));
  const xAxis = chart.xAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "semester", renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 45 })
  }));
  const yAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, {
    min: 0, max, strictMinMax: true, renderer: am5xy.AxisRendererY.new(root, {})
  }));
  styleAxisLabels(xAxis);
  styleAxisLabels(yAxis);
  xAxis.children.push(am5.Label.new(root, { text: "Semester", x: am5.p50, centerX: am5.p50, paddingTop: 8, fontSize: 13, fill: am5.color(0x53657b) }));
  xAxis.get("renderer").labels.template.setAll({ fontSize: 12, fill: am5.color(0x65758b), rotation: 0, maxWidth: 110 });
  const series = chart.series.push(am5xy.LineSeries.new(root, {
    xAxis, yAxis, categoryXField: "semester", valueYField: field,
    tooltip: am5.Tooltip.new(root, { labelText: "{semester}: {valueY}" })
  }));
  series.strokes.template.setAll({ stroke: am5.color(palette[0]), strokeWidth: 3 });
  series.bullets.push(() => am5.Bullet.new(root, {
    sprite: am5.Circle.new(root, { radius: 4, fill: am5.color(palette[0]), stroke: am5.color(0xffffff), strokeWidth: 2 })
  }));
  series.data.setAll(rows);
  xAxis.data.setAll(rows);
  chart.appear(250, 30);
}

function makeDonut(id, rows, categoryField, valueField, departmentClick = false) {
  const root = makeRoot(id);
  if (!rows.length) return emptyChart(root);
  const chart = root.container.children.push(am5percent.PieChart.new(root, {
    layout: root.verticalLayout, innerRadius: am5.percent(58)
  }));
  const series = chart.series.push(am5percent.PieSeries.new(root, { categoryField, valueField }));
  series.get("colors").set("colors", palette.map((color) => am5.color(color)));
  series.labels.template.setAll({
    text: "{category}: {valuePercentTotal.formatNumber('0.0')}%",
    fontSize: 11, maxWidth: 125, oversizedBehavior: "truncate", radius: 7
  });
  series.slices.template.setAll({
    stroke: am5.color(0xffffff), strokeWidth: 2,
    tooltipText: "{category}: {value} ({valuePercentTotal.formatNumber('0.0')}%)",
    cursorOverStyle: departmentClick ? "pointer" : "default"
  });
  if (departmentClick) series.slices.template.events.on("click", (event) => {
    selectDepartment(event.target.dataItem.dataContext[categoryField]);
  });
  series.data.setAll(rows);
  chart.appear(250, 30);
}

function makeProgress(value) {
  const root = makeRoot("chart-progress");
  const progressValue = document.getElementById("progress-value");
  progressValue.textContent = value === null || value === undefined ? "No matching records" : `${Number(value).toFixed(1)}%`;
  if (value === null || value === undefined) return emptyChart(root);
  const chart = root.container.children.push(am5xy.XYChart.new(root, { paddingLeft: 18, paddingRight: 26, paddingTop: 10, paddingBottom: 27 }));
  const yAxis = chart.yAxes.push(am5xy.CategoryAxis.new(root, {
    categoryField: "category", renderer: am5xy.AxisRendererY.new(root, { visible: false })
  }));
  const xAxis = chart.xAxes.push(am5xy.ValueAxis.new(root, {
    min: 0, max: 100, strictMinMax: true, renderer: am5xy.AxisRendererX.new(root, { minGridDistance: 45 })
  }));
  styleAxisLabels(xAxis);
  const data = [{ category: "Weighted pass rate", value: Number(value), background: 100 }];
  yAxis.data.setAll(data);
  const background = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis, yAxis, valueXField: "background", categoryYField: "category"
  }));
  background.columns.template.setAll({ height: 27, fill: am5.color(0xe8edf3), strokeOpacity: 0 });
  background.data.setAll(data);
  const result = chart.series.push(am5xy.ColumnSeries.new(root, {
    xAxis, yAxis, valueXField: "value", categoryYField: "category",
    tooltip: am5.Tooltip.new(root, { labelText: "Weighted pass rate: {valueX}%" })
  }));
  result.columns.template.setAll({ height: 27, fill: am5.color(palette[1]), strokeOpacity: 0 });
  result.data.setAll(data);
}

function selectDepartment(department) {
  const input = [...document.querySelectorAll('input[name="department"]')].find((item) => item.value === department);
  if (!input) return;
  input.checked = true;
  renderDepartments([...document.querySelectorAll('input[name="department"]')].map((item) => item.value).filter(Boolean), department);
  refreshDashboard();
}

function updateSummary(data) {
  document.getElementById("kpi-registrations").textContent = formatNumber(data.overview.total_registrations);
  document.getElementById("kpi-courses").textContent = formatNumber(data.overview.total_courses);
  document.getElementById("kpi-grade").textContent = data.overview.weighted_grade == null ? "--" : `${Number(data.overview.weighted_grade).toFixed(2)} / 4`;
  document.getElementById("kpi-pass").textContent = formatPercent(data.overview.weighted_pass);
  document.getElementById("record-count").textContent = `${formatNumber(data.overview.course_records)} course records`;
  const filters = selectedFilters();
  const summary = [
    filters.semester_from || filters.semester_to ? `${filters.semester_from || "First semester"} - ${filters.semester_to || "Latest semester"}` : "All semesters",
    filters.department || "All departments",
    filters.course_type || "All course types",
    filters.school || "All schools",
    filters.program || "All programs"
  ];
  document.getElementById("selected-filters").textContent = summary.join("  |  ");
}

function formatNumber(value) {
  return value == null ? "--" : Number(value).toLocaleString("en-US");
}
function formatPercent(value) {
  return value == null ? "--" : `${Number(value).toFixed(1)}%`;
}

function renderDashboard(data) {
  updateSummary(data);
  if (!data.overview.course_records) {
    showMessage("No records match these filters. Choose a different semester range or clear a filter.", "empty");
  } else {
    showMessage("");
  }
  makeHorizontalBar("chart-risk", data.at_risk.map((row) => ({
    category: row.course_id,
    value: Number(row.pass_percentage),
    color: Number(row.pass_percentage) < 60 ? "#c96555" : "#dc9670",
    department: row.source_department,
    courseType: row.course_type
  })), "Pass percentage (%)", "#c96555");
  makeScatter(data.scatter);
  makeDepartmentChart(data.department_types, data.departments);
  makeHorizontalBar("chart-courses", data.courses.map((row) => ({
    category: row.course_id, value: Number(row.student_count), row
  })), "Registrations", palette[0], (item) => showCourseDetails(item.row));
  const metric = document.getElementById("instructor-metric").value;
  const metricTitle = metric === "registrations" ? "Registrations" : "Teaching hours";
  const instructors = [...data.instructors]
    .sort((a, b) => Number(b[metric]) - Number(a[metric]))
    .slice(0, 10)
    .map((row) => ({ category: row.instructor_name, value: Number(row[metric]) }));
  makeHorizontalBar("chart-instructors", instructors, metricTitle, palette[1]);
  makeLine("chart-semester-grade", data.semesters, "weighted_grade", "Weighted Average Grade", 4);
  makeLine("chart-semester-pass", data.semesters, "weighted_pass", "Weighted Passing Percentage (%)", 100);
  makeProgress(data.overview.weighted_pass);
  makeDonut("chart-share", data.department_share, "source_department", "registrations", true);
  makeHorizontalBar("chart-department-pass", data.department_pass
    .filter((row) => row.weighted_pass !== null)
    .map((row) => ({ category: row.source_department, value: Number(row.weighted_pass) })),
  "Weighted pass rate (%)", palette[1], (item) => selectDepartment(item.category));
  makeDonut("chart-types", data.course_types, "course_type", "course_records");
}

function showCourseDetails(course) {
  document.getElementById("course-detail").textContent =
    `${course.course_id}  |  ${course.source_department}  |  ${course.course_type}  |  ${course.semester}  |  ` +
    `${formatNumber(course.student_count)} registrations  |  grade ${Number(course.average_grade).toFixed(2)} / 4  |  ` +
    `${formatPercent(course.pass_percentage)} passing`;
}

async function refreshDashboard() {
  showMessage("Loading updated results...", "loading");
  try {
    const result = await requestJson("/api/dashboard", selectedFilters());
    setConnection("online");
    renderDashboard(result.data);
  } catch (error) {
    setConnection("offline");
    showMessage(error.message || "The dashboard API is unavailable.", "error");
  }
}

function keepRangeValid(changedId) {
  const start = document.getElementById("semester-from");
  const end = document.getElementById("semester-to");
  const options = [...start.options].map((option) => option.value).filter(Boolean);
  const startIndex = options.indexOf(start.value);
  const endIndex = options.indexOf(end.value);
  if (start.value && end.value && startIndex > endIndex) {
    if (changedId === "semester-from") end.value = start.value;
    else start.value = end.value;
  }
}

async function startDashboard() {
  try {
    await loadFilterOptions();
    setConnection("online");
    await refreshDashboard();
  } catch (error) {
    setConnection("offline");
    showMessage(error.message || "The dashboard could not connect to its API.", "error");
  }

  filterIds.forEach((id) => document.getElementById(id).addEventListener("change", async () => {
    if (id === "school") {
      document.getElementById("program").value = "";
      try { await loadFilterOptions(); } catch (error) { showMessage(error.message, "error"); return; }
    }
    if (id === "semester-from" || id === "semester-to") keepRangeValid(id);
    refreshDashboard();
  }));
}

document.getElementById("reset-filters").addEventListener("click", async () => {
  filterIds.forEach((id) => { document.getElementById(id).value = ""; });
  document.getElementById("course-detail").textContent = "Select a course bar to view details.";
  await loadFilterOptions();
  renderDepartments([...document.querySelectorAll('input[name="department"]')].map((item) => item.value).filter(Boolean), "");
  refreshDashboard();
});
document.getElementById("instructor-metric").addEventListener("change", refreshDashboard);
startDashboard();
