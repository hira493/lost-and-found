const $ = (selector) => document.querySelector(selector);

const loginView = $("#login-view");
const dashboard = $("#dashboard");
const loginForm = $("#admin-login");
const tokenInput = $("#admin-token");
const loginMessage = $("#login-message");
const adminMessage = $("#admin-message");
const adminItems = $("#admin-items");
const searchInput = $("#admin-search");
const tabs = document.querySelectorAll(".tab");
const logoutButton = $("#logout");
const toast = $("#toast");

const STATUSES = ["open", "matched", "returned", "closed"];
let token = "";
let allItems = [];
let activeStatus = "";

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function showToast(message, kind = "success") {
  toast.textContent = message;
  toast.className = `toast show toast-${kind}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { toast.className = "toast"; }, 3000);
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

const pendingClaims = (item) => (item.claims || []).filter((c) => c.status === "pending").length;

function createReport(item) {
  const card = element("article", `admin-card status-border-${item.status}`);

  const head = element("div", "admin-card-head");
  const badges = element("div", "badges");
  badges.append(element("span", `badge badge-${item.type}`, item.type));
  badges.append(element("span", `status-chip status-${item.status}`, item.status));
  head.append(badges);
  head.append(element("span", "muted small", `Posted ${formatDate(item.createdAt)}`));
  card.append(head);

  const main = element("div", "admin-card-main");
  if (item.photoUrl) {
    const image = element("img", "admin-photo");
    image.src = item.photoUrl;
    image.alt = `Photo of ${item.title}`;
    image.loading = "lazy";
    main.append(image);
  }
  const info = element("div", "admin-info");
  info.append(element("p", "item-category", item.category));
  info.append(element("h2", "item-title", item.title));
  info.append(element("p", "item-description", item.description));
  const meta = element("div", "item-meta");
  const location = element("span");
  location.append(icon("pin"), document.createTextNode(item.location));
  meta.append(location);
  if (item.eventDate) {
    const date = element("span");
    date.append(icon("cal"), document.createTextNode(formatDate(item.eventDate)));
    meta.append(date);
  }
  const mail = element("a", "mail-link");
  mail.href = `mailto:${item.contactEmail}`;
  mail.append(icon("mail"), document.createTextNode(item.contactEmail));
  meta.append(mail);
  info.append(meta);
  main.append(info);
  card.append(main);

  if (item.claims && item.claims.length) {
    const claims = element("details", "claims");
    claims.open = pendingClaims(item) > 0;
    claims.append(element("summary", "", `Claims (${item.claims.length})`));
    for (const claim of item.claims) {
      const box = element("div", "claim-review");
      const top = element("div", "claim-top");
      top.append(element("strong", "", claim.name));
      top.append(element("span", `status-chip claim-${claim.status}`, claim.status));
      box.append(top);
      const mailLink = element("a", "mail-link", claim.email);
      mailLink.href = `mailto:${claim.email}`;
      box.append(mailLink);
      box.append(element("p", "", claim.message));
      if (claim.createdAt) box.append(element("small", "muted", formatDate(claim.createdAt)));
      claims.append(box);
    }
    card.append(claims);
  }

  const statusForm = element("form", "status-form");
  const label = element("label", "field", "Update status");
  const select = element("select");
  select.name = "status";
  for (const status of STATUSES) {
    const option = new Option(status[0].toUpperCase() + status.slice(1), status, false, status === item.status);
    select.append(option);
  }
  label.append(select);
  const save = element("button", "button button-primary", "Save");
  save.type = "submit";
  statusForm.append(label, save);
  statusForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const response = await fetch(`/api/admin/items/${encodeURIComponent(item._id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: select.value })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Status could not be updated");
      Object.assign(item, result);
      showToast(`"${item.title}" marked as ${item.status}`);
      updateStats();
      render();
    } catch (error) {
      showToast(error.message, "error");
      save.disabled = false;
    }
  });
  card.append(statusForm);
  return card;
}

function updateStats() {
  $("#a-total").textContent = allItems.length;
  $("#a-open").textContent = allItems.filter((i) => i.status === "open").length;
  $("#a-claims").textContent = allItems.reduce((sum, i) => sum + pendingClaims(i), 0);
  $("#a-returned").textContent = allItems.filter((i) => i.status === "returned").length;
}

function render() {
  const query = searchInput.value.trim().toLowerCase();
  const visible = allItems.filter((item) => {
    if (activeStatus === "claims" && !(item.claims || []).length) return false;
    if (activeStatus && activeStatus !== "claims" && item.status !== activeStatus) return false;
    if (!query) return true;
    return [item.title, item.description, item.category, item.location, item.contactEmail]
      .some((field) => (field || "").toLowerCase().includes(query));
  });
  adminItems.replaceChildren(...visible.map(createReport));
  if (!allItems.length) adminMessage.textContent = "No reports have been submitted yet.";
  else if (!visible.length) adminMessage.textContent = "No reports match this filter.";
  else adminMessage.textContent = `Showing ${visible.length} of ${allItems.length} report(s)`;
}

async function loadAdminItems() {
  adminMessage.textContent = "Loading reports…";
  const response = await fetch("/api/admin/items", { headers: { Authorization: `Bearer ${token}` } });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Reports could not be loaded");
  allItems = result;
  updateStats();
  render();
}

async function signIn(value) {
  token = value;
  loginMessage.className = "form-message";
  loginMessage.textContent = "Signing in…";
  try {
    await loadAdminItems();
    sessionStorage.setItem("adminToken", token);
    loginView.hidden = true;
    dashboard.hidden = false;
    logoutButton.hidden = false;
    loginMessage.textContent = "";
  } catch (error) {
    sessionStorage.removeItem("adminToken");
    loginView.hidden = false;
    dashboard.hidden = true;
    loginMessage.textContent = error.message;
    loginMessage.classList.add("error");
  }
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  signIn(tokenInput.value);
});

logoutButton.addEventListener("click", () => {
  sessionStorage.removeItem("adminToken");
  token = "";
  allItems = [];
  tokenInput.value = "";
  dashboard.hidden = true;
  loginView.hidden = false;
  logoutButton.hidden = true;
});

$("#refresh").addEventListener("click", () => {
  loadAdminItems().then(() => showToast("Reports refreshed")).catch((error) => showToast(error.message, "error"));
});

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    activeStatus = tab.dataset.status;
    for (const t of tabs) t.classList.toggle("active", t === tab);
    render();
  });
}
searchInput.addEventListener("input", render);

const savedToken = sessionStorage.getItem("adminToken");
if (savedToken) {
  tokenInput.value = savedToken;
  signIn(savedToken);
}
