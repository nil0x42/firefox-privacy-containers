import { getEffectiveCookieStoreId } from "../domain/hosts.js";

export function createBadgeManager(deps) {
    const {
      state,
      browser,
      tabIndex,
    } = deps;
    const action = browser.action;

    function getBadgeTextForCookieStoreId(cookieStoreId, runtime = state.runtime.proxyRuntime) {
      const plan = runtime.planByContainerId[getEffectiveCookieStoreId(cookieStoreId)];
      if (!plan) return "";
      return plan.issue ? "!" : "P";
    }

    async function setBadgeText(tabId, text) {
      if (state.badgeTextByTabId.get(tabId) === text) {
        return;
      }

      await action.setBadgeText({ tabId, text });
      state.badgeTextByTabId.set(tabId, text);
    }

    async function setTrackedBadgeText(tabId, cookieStoreId) {
      try {
        await setBadgeText(tabId, getBadgeTextForCookieStoreId(cookieStoreId));
      } catch (_) {
        tabIndex.untrackTab(tabId);
        state.badgeTextByTabId.delete(tabId);
      }
    }

    async function updateBadgeForTab(tabId, tab) {
      const trackedCookieStoreId = tabIndex.getTrackedCookieStoreId(tabId);
      if (trackedCookieStoreId) {
        await setTrackedBadgeText(tabId, trackedCookieStoreId);
        return;
      }

      try {
        const resolvedTab = tab || (await browser.tabs.get(tabId));
        await setTrackedBadgeText(tabId, tabIndex.trackTab(resolvedTab));
      } catch (_) {
        tabIndex.untrackTab(tabId);
        state.badgeTextByTabId.delete(tabId);
      }
    }

    async function updateAllBadges() {
      state.badgeTextByTabId.forEach((_, tabId) => {
        if (!state.tabCookieStoreIdByTabId.has(tabId)) {
          state.badgeTextByTabId.delete(tabId);
        }
      });

      const badgeUpdates = [];
      state.tabCookieStoreIdByTabId.forEach((cookieStoreId, tabId) => {
        badgeUpdates.push(setTrackedBadgeText(tabId, cookieStoreId));
      });

      await Promise.all(badgeUpdates);
    }

    function updateChangedBadges(previous) {
      const next = state.runtime.proxyRuntime;
      const ids = [...state.tabIdsByCookieStoreId.keys()];
      return updateBadgesForContainers(ids.filter((id) =>
        getBadgeTextForCookieStoreId(id, previous) !== getBadgeTextForCookieStoreId(id, next),
      ));
    }

    async function updateBadgesForContainers(containerIds) {
      const badgeUpdates = [];
      for (const cookieStoreId of containerIds) {
        const trackedTabIds =
          tabIndex.getTrackedTabIdsForCookieStoreId(cookieStoreId);
        for (const tabId of trackedTabIds || []) {
          badgeUpdates.push(setTrackedBadgeText(tabId, cookieStoreId));
        }
      }

      await Promise.all(badgeUpdates);
    }

    return {
      getBadgeTextForCookieStoreId,
      updateAllBadges,
      updateChangedBadges,
      updateBadgeForTab,
      updateBadgesForContainers,
    };
  }
