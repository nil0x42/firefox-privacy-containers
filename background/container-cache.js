import {
  FIREFOX_DEFAULT_CONTAINER,
  getContainerTechnicalLabel,
  getDuplicateLiveContainerGroups,
} from "../domain/containers.js";

export function createContainerCache({ state, browser }) {
  function setContainerCache(containers) {
    state.containersById = new Map(containers.map((item) => [item.cookieStoreId, item]));
  }

  async function refreshContainerCache() {
    setContainerCache(await browser.contextualIdentities.query({}));
  }

  // Replacing the map lets pending config saves detect a newer container list.
  function upsertContainerCache(identity) {
    const previous = state.containersById.get(identity.cookieStoreId);
    state.containersById = new Map(state.containersById).set(identity.cookieStoreId, identity);
    return previous;
  }

  function removeContainerFromCache(cookieStoreId) {
    const containers = new Map(state.containersById);
    containers.delete(cookieStoreId);
    state.containersById = containers;
  }

  function getSlotIds() {
    return [FIREFOX_DEFAULT_CONTAINER, ...state.containersById.keys()];
  }

  function getContainerDescriptor(cookieStoreId) {
    const id = cookieStoreId || FIREFOX_DEFAULT_CONTAINER;
    const meta = state.containersById.get(id);
    const isDefault = id === FIREFOX_DEFAULT_CONTAINER;
    return {
      cookieStoreId: id,
      name: isDefault ? "Default container" : meta?.name || "Missing container",
      color: meta?.color || "",
      iconUrl: meta?.iconUrl || "",
      missing: !isDefault && !meta,
    };
  }

  function isContainerAvailable(cookieStoreId) {
    return cookieStoreId === FIREFOX_DEFAULT_CONTAINER || state.containersById.has(cookieStoreId);
  }

  function getAmbiguousContainerIdSet() {
    return new Set(
      getDuplicateLiveContainerGroups([...state.containersById.values()]).flatMap((entry) =>
        entry.containers.map((container) => container.cookieStoreId),
      ),
    );
  }

  function decorateContainerDescriptor(descriptor, ambiguousContainerIds) {
    if (!descriptor) {
      return null;
    }

    return {
      ...descriptor,
      ambiguous: ambiguousContainerIds.has(descriptor.cookieStoreId),
      technicalLabel: getContainerTechnicalLabel(descriptor.cookieStoreId),
    };
  }

  return {
    decorateContainerDescriptor,
    getAmbiguousContainerIdSet,
    getContainerDescriptor,
    getSlotIds,
    isContainerAvailable,
    refreshContainerCache,
    removeContainerFromCache,
    setContainerCache,
    upsertContainerCache,
  };
}
