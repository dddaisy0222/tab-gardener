const USAGE_KEY = "tabUsage";
const RECENTLY_CLOSED_KEY = "recentlyClosedByGardener";
const SETTINGS_KEY = "settings";
const REMINDER_KEY = "reminderState";
const REMINDER_NOTIFICATION_ID = "tab-gardener-cleanup-reminder";
const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_SETTINGS = {
  inactiveDays: 7,
  protectPinned: true,
  protectAudible: true,
  remindersEnabled: true,
  reminderThreshold: 10
};

async function getUsage() {
  const stored = await chrome.storage.local.get(USAGE_KEY);
  return stored[USAGE_KEY] || {};
}

async function updateUsage(mutator) {
  const usage = await getUsage();
  mutator(usage);
  await chrome.storage.local.set({ [USAGE_KEY]: usage });
}

async function seedTabs() {
  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  await updateUsage((usage) => {
    const openIds = new Set(tabs.map((tab) => String(tab.id)));
    for (const savedId of Object.keys(usage)) {
      if (!openIds.has(savedId)) delete usage[savedId];
    }
    for (const tab of tabs) {
      if (!usage[tab.id] || usage[tab.id].lastUrl !== (tab.url || "")) {
        usage[tab.id] = {
          createdAt: now,
          lastActiveAt: tab.active ? now : null,
          activationCount: tab.active ? 1 : 0,
          lastUrl: tab.url || ""
        };
      }
    }
  });
}

async function maybeSendReminder(candidateCount, settings) {
  if (!settings.remindersEnabled || candidateCount < settings.reminderThreshold) return;

  const stored = await chrome.storage.local.get(REMINDER_KEY);
  const reminderState = stored[REMINDER_KEY] || {};
  const now = Date.now();
  const nextAllowedAt = Math.max(
    reminderState.snoozeUntil || 0,
    (reminderState.lastNotifiedAt || 0) + 3 * DAY
  );
  if (now < nextAllowedAt) return;

  await chrome.notifications.create(REMINDER_NOTIFICATION_ID, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "你的标签页又爆炸了",
    message: `发现 ${candidateCount} 个可以整理的标签页。点这里，花 30 秒收拾一下。`,
    contextMessage: "Tab Gardener · 只给建议，不会自动关闭",
    priority: 1,
    buttons: [
      { title: "3 天后提醒" },
      { title: "本周不提醒" }
    ]
  });
  await chrome.storage.local.set({
    [REMINDER_KEY]: {
      ...reminderState,
      lastNotifiedAt: now,
      lastNotifiedCount: candidateCount,
      snoozeUntil: 0
    }
  });
}

async function openOrganizer() {
  if (chrome.action.openPopup) {
    try {
      await chrome.action.openPopup();
      return;
    } catch {
      // Some Chrome versions only allow opening the popup from specific UI gestures.
    }
  }
  await chrome.tabs.create({
    url: chrome.runtime.getURL("popup.html"),
    active: true
  });
}

async function refreshBadge({ allowReminder = false } = {}) {
  const [{ [SETTINGS_KEY]: savedSettings }, usage, tabs] = await Promise.all([
    chrome.storage.local.get(SETTINGS_KEY),
    getUsage(),
    chrome.tabs.query({})
  ]);
  const settings = { ...DEFAULT_SETTINGS, ...(savedSettings || {}) };
  const now = Date.now();
  const threshold = settings.inactiveDays * 24 * 60 * 60 * 1000;
  const normalizedGroups = new Map();
  for (const tab of tabs) {
    try {
      const url = new URL(tab.url);
      if (!["http:", "https:"].includes(url.protocol)) continue;
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (/^(utm_|fbclid|gclid|ref$|source$)/i.test(key)) url.searchParams.delete(key);
      }
      url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
      if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
      url.searchParams.sort();
      const normalized = url.toString();
      normalizedGroups.set(normalized, [...(normalizedGroups.get(normalized) || []), tab]);
    } catch {
      // Chrome internal pages and incomplete URLs are intentionally ignored.
    }
  }
  const duplicateIds = new Set();
  for (const group of normalizedGroups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (usage[b.id]?.lastActiveAt || 0) - (usage[a.id]?.lastActiveAt || 0);
    });
    for (const tab of sorted.slice(1)) {
      if (
        tab.active ||
        (settings.protectPinned && tab.pinned) ||
        (settings.protectAudible && tab.audible)
      ) continue;
      duplicateIds.add(tab.id);
    }
  }
  const candidateCount = new Set([
    ...duplicateIds,
    ...tabs
      .filter((tab) => {
        if (
          tab.active ||
          (settings.protectPinned && tab.pinned) ||
          (settings.protectAudible && tab.audible)
        ) return false;
        const record = usage[tab.id];
        return record && now - (record.lastActiveAt || record.createdAt) >= threshold;
      })
      .map((tab) => tab.id)
  ]).size;

  await chrome.action.setBadgeBackgroundColor({ color: "#87A878" });
  await chrome.action.setBadgeText({ text: candidateCount ? String(candidateCount) : "" });
  if (allowReminder) await maybeSendReminder(candidateCount, settings);
}

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  if (!stored[SETTINGS_KEY]) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: DEFAULT_SETTINGS });
  }
  await seedTabs();
  await chrome.alarms.create("refreshGardenerBadge", { periodInMinutes: 30 });
  await refreshBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await seedTabs();
  await refreshBadge();
});

chrome.tabs.onCreated.addListener(async (tab) => {
  const now = Date.now();
  await updateUsage((usage) => {
    usage[tab.id] = {
      createdAt: now,
      lastActiveAt: tab.active ? now : null,
      activationCount: tab.active ? 1 : 0,
      lastUrl: tab.url || ""
    };
  });
  await refreshBadge();
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const now = Date.now();
  await updateUsage((usage) => {
    const record = usage[tabId] || {
      createdAt: now,
      lastActiveAt: null,
      activationCount: 0,
      lastUrl: ""
    };
    record.lastActiveAt = now;
    record.activationCount += 1;
    usage[tabId] = record;
  });
  await refreshBadge();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== "complete") return;
  await updateUsage((usage) => {
    const now = Date.now();
    const record = usage[tabId] || {
      createdAt: now,
      lastActiveAt: tab.active ? now : null,
      activationCount: tab.active ? 1 : 0,
      lastUrl: ""
    };
    if (changeInfo.url) record.lastUrl = changeInfo.url;
    usage[tabId] = record;
  });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await updateUsage((usage) => {
    delete usage[tabId];
  });
  await refreshBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "refreshGardenerBadge") refreshBadge({ allowReminder: true });
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (notificationId !== REMINDER_NOTIFICATION_ID) return;
  await chrome.notifications.clear(notificationId);
  await openOrganizer();
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (notificationId !== REMINDER_NOTIFICATION_ID) return;
  const stored = await chrome.storage.local.get(REMINDER_KEY);
  const reminderState = stored[REMINDER_KEY] || {};
  const snoozeDays = buttonIndex === 0 ? 3 : 7;
  await chrome.storage.local.set({
    [REMINDER_KEY]: {
      ...reminderState,
      snoozeUntil: Date.now() + snoozeDays * DAY
    }
  });
  await chrome.notifications.clear(notificationId);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[SETTINGS_KEY]) refreshBadge();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "SAVE_RECENTLY_CLOSED") {
    chrome.storage.local
      .set({ [RECENTLY_CLOSED_KEY]: message.tabs.slice(0, 30) })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === "REFRESH_BADGE") {
    refreshBadge().then(() => sendResponse({ ok: true }));
    return true;
  }
});
