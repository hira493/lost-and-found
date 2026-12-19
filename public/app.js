const $ = (selector) => document.querySelector(selector);

const reportForm = $("#report-form");
const formMessage = $("#form-message");
const listMessage = $("#list-message");
const itemsList = $("#items-list");
const searchInput = $("#search");
const categoryFilter = $("#category-filter");
const tabs = document.querySelectorAll(".tab");
const photoInput = reportForm.elements.photo;
const photoPreview = $("#photo-preview");
const dropzone = $("#dropzone");
const dropzoneText = $("#dropzone-text");
const claimDialog = $("#claim-dialog");
const claimForm = $("#claim-form");
const claimMessage = $("#claim-message");
const toast = $("#toast");

let allItems = [];
let activeType = "";
let claimItemId = null;

const categoryIcons = {
  electronics: "💻", phone: "📱", accessories: "👜", documents: "📄", document: "📄", id: "🪪",
  books: "📚", book: "📚", stationery: "✏️", clothing: "🧥", keys: "🔑", key: "🔑", bags: "🎒",
  bag: "🎒", wallet: "👛", jewelry: "💍", jewellery: "💍", sports: "⚽", bottle: "🧴"
};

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

function categoryIcon(category = "") {
  const key = category.toLowerCase().trim();
  return categoryIcons[key] || categoryIcons[key.replace(/s$/, "")] || "📦";
}

function formatDate(item) {
  const value = item.eventDate || item.createdAt;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function showToast(message, kind = "success") {
  toast.textContent = message;
  toast.className = `toast show toast-${kind}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { toast.className = "toast"; }, 3500);
}

function itemCard(item) {
  const card = element("article", `item-card type-${item.type}`);

  const media = element("div", "card-media");
  if (item.photoUrl) {
    const image = element("img", "item-photo");
    image.src = item.photoUrl;
    image.alt = `Photo of ${item.title}`;
    image.loading = "lazy";
    media.append(image);
  } else {
    media.append(element("span", "card-emoji", categoryIcon(item.category)));
  }
  media.append(element("span", `badge badge-${item.type}`, item.type === "lost" ? "Lost" : "Found"));
  if (item.status !== "open") media.append(element("span", `status-chip status-${item.status}`, item.status));
  card.append(media);

  const body = element("div", "card-body");
  body.append(element("p", "item-category", item.category));
  body.append(element("h3", "item-title", item.title));
  body.append(element("p", "item-description", item.description));

  const meta = element("div", "item-meta");
  const location = element("span");
  location.append(icon("pin"), document.createTextNode(item.location));
  const date = element("span");
  date.append(icon("cal"), document.createTextNode(formatDate(item)));
  meta.append(location, date);
  if (item.color) {
    const color = element("span");
    color.append(icon("palette"), document.createTextNode(item.color));
    meta.append(color);
  }
  body.append(meta);

  if (item.type === "found" && item.status === "open") {
    const button = element("button", "button button-outline button-block", "This might be mine");
    button.type = "button";
    button.addEventListener("click", () => openClaim(item));
    body.append(button);
  }
  card.append(body);
  return card;
}

function updateStats() {
  const count = (fn) => allItems.filter(fn).length;
  $("#stat-total").textContent = allItems.length;
  $("#stat-lost").textContent = count((i) => i.type === "lost");
  $("#stat-found").textContent = count((i) => i.type === "found");
  $("#stat-returned").textContent = count((i) => i.status === "returned");
}

function updateCategories() {
  const current = categoryFilter.value;
  const categories = [...new Set(allItems.map((i) => i.category.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  categoryFilter.replaceChildren(new Option("All categories", ""));
  for (const category of categories) categoryFilter.append(new Option(category, category));
  if (categories.includes(current)) categoryFilter.value = current;
}

function render() {
  const query = searchInput.value.trim().toLowerCase();
  const category = categoryFilter.value;
  const visible = allItems.filter((item) => {
    if (activeType && item.type !== activeType) return false;
    if (category && item.category.trim() !== category) return false;
    if (!query) return true;
    return [item.title, item.description, item.category, item.location, item.color]
      .some((field) => (field || "").toLowerCase().includes(query));
  });
  itemsList.replaceChildren(...visible.map(itemCard));
  if (!allItems.length) listMessage.textContent = "No reports yet. Be the first to post one.";
  else if (!visible.length) listMessage.textContent = "No reports match your search.";
  else listMessage.textContent = `Showing ${visible.length} of ${allItems.length} report${allItems.length === 1 ? "" : "s"}`;
}

async function loadItems() {
  listMessage.textContent = "Loading reports…";
  try {
    const response = await fetch("/api/items");
    const reports = await response.json();
    if (!response.ok) throw new Error(reports.error || "Reports could not be loaded");
    allItems = reports;
    updateStats();
    updateCategories();
    render();
  } catch (error) {
    listMessage.textContent = error.message;
  }
}

/* ---------- Filters ---------- */
for (const tab of tabs) {
  tab.addEventListener("click", () => {
    activeType = tab.dataset.type;
    for (const t of tabs) {
      t.classList.toggle("active", t === tab);
      t.setAttribute("aria-selected", String(t === tab));
    }
    render();
  });
}
searchInput.addEventListener("input", render);
categoryFilter.addEventListener("change", render);

$("#hero-search").addEventListener("submit", (event) => {
  event.preventDefault();
  searchInput.value = $("#hero-query").value;
  render();
  $("#board").scrollIntoView({ behavior: "smooth" });
});

/* ---------- Photo picker ---------- */
function readPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    if (file.size > 5 * 1024 * 1024) return reject(new Error("Photo must be 5 MB or smaller."));
    const reader = new FileReader();
    reader.onload = () => resolve({ contentType: file.type, data: reader.result });
    reader.onerror = () => reject(new Error("The photo could not be read."));
    reader.readAsDataURL(file);
  });
}

function showPreview() {
  const file = photoInput.files[0];
  if (!file) {
    photoPreview.hidden = true;
    photoPreview.removeAttribute("src");
    dropzoneText.hidden = false;
    dropzone.classList.remove("has-photo");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    photoPreview.src = reader.result;
    photoPreview.hidden = false;
    dropzoneText.hidden = true;
    dropzone.classList.add("has-photo");
  };
  reader.readAsDataURL(file);
}

photoInput.addEventListener("change", showPreview);
for (const name of ["dragenter", "dragover"]) {
  dropzone.addEventListener(name, (event) => { event.preventDefault(); dropzone.classList.add("dragging"); });
}
for (const name of ["dragleave", "drop"]) {
  dropzone.addEventListener(name, () => dropzone.classList.remove("dragging"));
}
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  if (event.dataTransfer.files.length) {
    photoInput.files = event.dataTransfer.files;
    showPreview();
  }
});

/* ---------- Report form ---------- */
reportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  formMessage.className = "form-message";
  if (!reportForm.checkValidity()) {
    reportForm.classList.add("submitted");
    formMessage.textContent = "Please fill in all required fields.";
    formMessage.classList.add("error");
    reportForm.querySelector(":invalid")?.focus();
    return;
  }
  const submit = reportForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  formMessage.textContent = "Publishing…";
  try {
    const values = Object.fromEntries(new FormData(reportForm));
    values.photo = await readPhoto(photoInput.files[0]);
    const response = await fetch("/api/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Report could not be published");
    reportForm.reset();
    reportForm.classList.remove("submitted");
    showPreview();
    formMessage.textContent = "";
    showToast("Your report is live. Thank you for helping!");
    await loadItems();
    $("#board").scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    formMessage.textContent = error.message;
    formMessage.classList.add("error");
  } finally {
    submit.disabled = false;
  }
});

/* ---------- Claim dialog ---------- */
function openClaim(item) {
  claimItemId = item._id;
  claimForm.reset();
  claimMessage.textContent = "";
  claimMessage.className = "form-message";
  claimForm.querySelector('button[type="submit"]').disabled = false;
  $("#claim-title").textContent = item.title;
  claimDialog.showModal();
}

$("#claim-close").addEventListener("click", () => claimDialog.close());
claimDialog.addEventListener("click", (event) => {
  if (event.target === claimDialog) claimDialog.close();
});

claimForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = claimForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  claimMessage.className = "form-message";
  claimMessage.textContent = "Submitting…";
  try {
    const response = await fetch(`/api/items/${encodeURIComponent(claimItemId)}/claims`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(claimForm)))
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Claim could not be submitted");
    claimDialog.close();
    showToast(result.message || "Claim submitted for admin review");
  } catch (error) {
    claimMessage.textContent = error.message;
    claimMessage.classList.add("error");
    submit.disabled = false;
  }
});

loadItems();
