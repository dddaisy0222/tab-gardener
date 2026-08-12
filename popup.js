const USAGE_KEY = "tabUsage";
const SETTINGS_KEY = "settings";
const RECENTLY_CLOSED_KEY = "recentlyClosedByGardener";
const DEFAULT_SETTINGS = {
  inactiveDays: 7,
  protectPinned: true,
  protectAudible: true,
  remindersEnabled: true,
  reminderThreshold: 10
};

const state = {
  tabs: [],
  candidates: [],
  settings: { ...DEFAULT_SETTINGS }
};

const elements = {
  dashboard: document.querySelector("#dashboard"),
  settingsPanel: document.querySelector("#settingsPanel"),
  settingsButton: document.querySelector("#settingsButton"),
  backButton: document.querySelector("#backButton"),
  totalCount: document.querySelector("#totalCount"),
  candidateCount: document.querySelector("#candidateCount"),
  emptyState: document.querySelector("#emptyState"),
  results: document.querySelector("#results"),
  duplicateSection: document.querySelector("#duplicateSection"),
  staleSection: document.querySelector("#staleSection"),
  duplicateList: document.querySelector("#duplicateList"),
  staleList: document.querySelector("#staleList"),
  duplicateCount: document.querySelector("#duplicateCount"),
  staleCount: document.querySelector("#staleCount"),
  selectionHint: document.querySelector("#selectionHint"),
  toggleAllButton: document.querySelector("#toggleAllButton"),
  closeButton: document.querySelector("#closeButton"),
  restoreButton: document.querySelector("#restoreButton"),
  tabSearch: document.querySelector("#tabSearch"),
  searchResults: document.querySelector("#searchResults"),
  searchShortcut: document.querySelector("#searchShortcut"),
  inactiveDays: document.querySelector("#inactiveDays"),
  protectPinned: document.querySelector("#protectPinned"),
  protectAudible: document.querySelector("#protectAudible"),
  remindersEnabled: document.querySelector("#remindersEnabled"),
  reminderThreshold: document.querySelector("#reminderThreshold"),
  toast: document.querySelector("#toast")
};

function normalizeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|source$)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
    url.searchParams.sort();
    return url.toString();
  } catch {
    return null;
  }
}

function getHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return "浏览器页面";
  }
}

function formatAge(milliseconds) {
  const hours = Math.floor(milliseconds / 3600000);
  if (hours < 1) return "不到 1 小时";
  if (hours < 24) return `${hours} 小时`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天`;
  return `${Math.floor(days / 30)} 个月`;
}

function isProtected(tab) {
  return (
    tab.active ||
    (state.settings.protectPinned && tab.pinned) ||
    (state.settings.protectAudible && tab.audible)
  );
}

function buildCandidates(tabs, usage) {
  const now = Date.now();
  const duplicates = [];
  const duplicateIds = new Set();
  const groups = new Map();

  for (const tab of tabs) {
    const normalized = normalizeUrl(tab.url);
    if (!normalized) continue;
    if (!groups.has(normalized)) groups.set(normalized, []);
    groups.get(normalized).push(tab);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aLast = usage[a.id]?.lastActiveAt || 0;
      const bLast = usage[b.id]?.lastActiveAt || 0;
      return bLast - aLast;
    });

    for (const tab of sorted.slice(1)) {
      if (isProtected(tab)) continue;
      duplicates.push({
        tab,
        type: "duplicate",
        reason: "另有相同页面",
        selected: true
      });
      duplicateIds.add(tab.id);
    }
  }

  const threshold = state.settings.inactiveDays * 86400000;
  const stale = [];

  for (const tab of tabs) {
    if (duplicateIds.has(tab.id) || isProtected(tab)) continue;
    const record = usage[tab.id];
    if (!record) continue;
    const referenceTime = record.lastActiveAt || record.createdAt;
    const age = now - referenceTime;
    if (age < threshold) continue;

    const neverActivated = !record.lastActiveAt || record.activationCount === 0;
    stale.push({
      tab,
      type: "stale",
      reason: neverActivated
        ? `打开后一直未访问 · ${formatAge(age)}`
        : `${formatAge(age)}未访问`,
      selected: age >= threshold * 2 || neverActivated
    });
  }

  stale.sort((a, b) => {
    const aRecord = usage[a.tab.id];
    const bRecord = usage[b.tab.id];
    return (aRecord?.lastActiveAt || aRecord?.createdAt || 0) -
      (bRecord?.lastActiveAt || bRecord?.createdAt || 0);
  });

  return [...duplicates, ...stale];
}

function createTabItem(candidate) {
  const label = document.createElement("label");
  label.className = "tab-item";

  const checkbox = document.createElement("input");
  checkbox.className = "tab-checkbox";
  checkbox.type = "checkbox";
  checkbox.checked = candidate.selected;
  checkbox.dataset.tabId = String(candidate.tab.id);
  checkbox.addEventListener("change", () => {
    candidate.selected = checkbox.checked;
    updateSelectionUI();
  });

  const iconWrap = document.createElement("span");
  iconWrap.className = "favicon-wrap";
  if (candidate.tab.favIconUrl) {
    const image = document.createElement("img");
    image.className = "favicon";
    image.src = candidate.tab.favIconUrl;
    image.alt = "";
    image.addEventListener("error", () => {
      iconWrap.textContent = getHost(candidate.tab.url).charAt(0).toUpperCase();
      iconWrap.classList.add("fallback-icon");
    });
    iconWrap.appendChild(image);
  } else {
    iconWrap.textContent = getHost(candidate.tab.url).charAt(0).toUpperCase();
    iconWrap.classList.add("fallback-icon");
  }

  const copy = document.createElement("span");
  copy.className = "tab-copy";
  const title = document.createElement("div");
  title.className = "tab-title";
  title.textContent = candidate.tab.title || "未命名页面";
  const meta = document.createElement("div");
  meta.className = "tab-meta";
  const host = document.createElement("span");
  host.className = "tab-host";
  host.textContent = getHost(candidate.tab.url);
  const reason = document.createElement("span");
  reason.className = "reason";
  reason.textContent = candidate.reason;
  meta.append(host, reason);
  copy.append(title, meta);

  label.append(checkbox, iconWrap, copy);
  return label;
}

function createSearchItem(tab) {
  const button = document.createElement("button");
  button.className = "search-item";
  button.type = "button";

  const iconWrap = document.createElement("span");
  iconWrap.className = "favicon-wrap";
  if (tab.favIconUrl) {
    const image = document.createElement("img");
    image.className = "favicon";
    image.src = tab.favIconUrl;
    image.alt = "";
    image.addEventListener("error", () => {
      iconWrap.textContent = getHost(tab.url).charAt(0).toUpperCase();
      iconWrap.classList.add("fallback-icon");
    });
    iconWrap.appendChild(image);
  } else {
    iconWrap.textContent = getHost(tab.url).charAt(0).toUpperCase();
    iconWrap.classList.add("fallback-icon");
  }

  const copy = document.createElement("span");
  copy.className = "tab-copy";
  const title = document.createElement("div");
  title.className = "tab-title";
  title.textContent = tab.title || "未命名页面";
  const meta = document.createElement("div");
  meta.className = "tab-meta";
  meta.textContent = getHost(tab.url);
  copy.append(title, meta);

  const jump = document.createElement("span");
  jump.className = "search-jump";
  jump.textContent = "前往 ↗";
  button.append(iconWrap, copy, jump);
  button.addEventListener("click", async () => {
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tab.id, { active: true });
    window.close();
  });
  return button;
}

function renderSearch(query) {
  const keyword = query.trim().toLocaleLowerCase();
  if (!keyword) {
    elements.searchResults.classList.add("hidden");
    elements.results.classList.toggle("hidden", state.candidates.length === 0);
    elements.emptyState.classList.toggle("hidden", state.candidates.length > 0);
    return;
  }

  const matches = state.tabs
    .filter((tab) =>
      `${tab.title || ""} ${tab.url || ""}`.toLocaleLowerCase().includes(keyword)
    )
    .slice(0, 12);

  if (matches.length) {
    elements.searchResults.replaceChildren(...matches.map(createSearchItem));
  } else {
    const empty = document.createElement("div");
    empty.className = "no-search-results";
    empty.textContent = "没有找到匹配的标签页";
    elements.searchResults.replaceChildren(empty);
  }
  elements.searchResults.classList.remove("hidden");
  elements.results.classList.add("hidden");
  elements.emptyState.classList.add("hidden");
}

function updateSelectionUI() {
  const selected = state.candidates.filter((candidate) => candidate.selected).length;
  elements.selectionHint.textContent = `已选择 ${selected} 个`;
  elements.closeButton.disabled = selected === 0;
  elements.closeButton.textContent = selected ? `关闭所选 ${selected} 个标签页` : "关闭所选标签页";
  elements.toggleAllButton.textContent =
    selected === state.candidates.length ? "取消全选" : "全选";
}

function renderCandidates() {
  const duplicates = state.candidates.filter((item) => item.type === "duplicate");
  const stale = state.candidates.filter((item) => item.type === "stale");
  elements.totalCount.textContent = String(state.tabs.length);
  elements.candidateCount.textContent = String(state.candidates.length);
  elements.duplicateList.replaceChildren(...duplicates.map(createTabItem));
  elements.staleList.replaceChildren(...stale.map(createTabItem));
  elements.duplicateCount.textContent = String(duplicates.length);
  elements.staleCount.textContent = String(stale.length);
  elements.duplicateSection.classList.toggle("hidden", duplicates.length === 0);
  elements.staleSection.classList.toggle("hidden", stale.length === 0);
  elements.results.classList.toggle("hidden", state.candidates.length === 0);
  elements.emptyState.classList.toggle("hidden", state.candidates.length > 0);
  updateSelectionUI();
}

async function scanTabs() {
  const [tabs, stored] = await Promise.all([
    chrome.tabs.query({}),
    chrome.storage.local.get([USAGE_KEY, SETTINGS_KEY, RECENTLY_CLOSED_KEY])
  ]);
  state.tabs = tabs;
  state.settings = { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] || {}) };
  state.candidates = buildCandidates(tabs, stored[USAGE_KEY] || {});
  elements.inactiveDays.value = String(state.settings.inactiveDays);
  elements.protectPinned.checked = state.settings.protectPinned;
  elements.protectAudible.checked = state.settings.protectAudible;
  elements.remindersEnabled.checked = state.settings.remindersEnabled;
  elements.reminderThreshold.value = String(state.settings.reminderThreshold);
  elements.restoreButton.classList.toggle(
    "hidden",
    !(stored[RECENTLY_CLOSED_KEY] || []).length
  );
  renderCandidates();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  window.setTimeout(() => elements.toast.classList.remove("visible"), 2200);
}

async function saveSettings() {
  state.settings = {
    inactiveDays: Number(elements.inactiveDays.value),
    protectPinned: elements.protectPinned.checked,
    protectAudible: elements.protectAudible.checked,
    remindersEnabled: elements.remindersEnabled.checked,
    reminderThreshold: Number(elements.reminderThreshold.value)
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: state.settings });
  await chrome.runtime.sendMessage({ type: "REFRESH_BADGE" });
}

elements.settingsButton.addEventListener("click", () => {
  elements.dashboard.classList.add("hidden");
  elements.settingsButton.classList.add("hidden");
  elements.settingsPanel.classList.remove("hidden");
});

elements.backButton.addEventListener("click", async () => {
  await saveSettings();
  elements.settingsPanel.classList.add("hidden");
  elements.settingsButton.classList.remove("hidden");
  elements.dashboard.classList.remove("hidden");
  await scanTabs();
});

elements.toggleAllButton.addEventListener("click", () => {
  const shouldSelect = !state.candidates.every((candidate) => candidate.selected);
  for (const candidate of state.candidates) candidate.selected = shouldSelect;
  document.querySelectorAll(".tab-checkbox").forEach((checkbox) => {
    checkbox.checked = shouldSelect;
  });
  updateSelectionUI();
});

elements.closeButton.addEventListener("click", async () => {
  const selected = state.candidates.filter((candidate) => candidate.selected);
  if (!selected.length) return;

  const snapshot = selected.map(({ tab }) => ({
    url: tab.url,
    title: tab.title || "",
    pinned: tab.pinned
  }));
  await chrome.runtime.sendMessage({
    type: "SAVE_RECENTLY_CLOSED",
    tabs: snapshot
  });

  const ids = selected.map(({ tab }) => tab.id);
  await chrome.tabs.remove(ids);
  showToast(`已关闭 ${ids.length} 个标签页，可随时恢复`);
  await scanTabs();
});

elements.restoreButton.addEventListener("click", async () => {
  const stored = await chrome.storage.local.get(RECENTLY_CLOSED_KEY);
  const tabs = stored[RECENTLY_CLOSED_KEY] || [];
  if (!tabs.length) return;

  for (const tab of [...tabs].reverse()) {
    if (!tab.url) continue;
    await chrome.tabs.create({ url: tab.url, pinned: Boolean(tab.pinned), active: false });
  }
  await chrome.storage.local.set({ [RECENTLY_CLOSED_KEY]: [] });
  elements.restoreButton.classList.add("hidden");
  showToast(`已恢复 ${tabs.length} 个标签页`);
  await scanTabs();
});

for (const control of [
  elements.inactiveDays,
  elements.protectPinned,
  elements.protectAudible,
  elements.remindersEnabled,
  elements.reminderThreshold
]) {
  control.addEventListener("change", saveSettings);
}

elements.tabSearch.addEventListener("input", (event) => {
  renderSearch(event.target.value);
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "k") {
    event.preventDefault();
    elements.tabSearch.focus();
  }
  if (event.key === "Escape" && document.activeElement === elements.tabSearch) {
    elements.tabSearch.value = "";
    renderSearch("");
    elements.tabSearch.blur();
  }
});

if (!/Mac/i.test(navigator.platform)) {
  elements.searchShortcut.textContent = "Ctrl K";
}

scanTabs();
