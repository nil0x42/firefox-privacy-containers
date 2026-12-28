import * as Shortcut from "../domain/shortcuts.js";

export function createShortcutManager({ browser, containerCache, tabActions }) {
  const fixedActions = new Map([
    [Shortcut.OPEN_CURRENT_CONTAINER_TAB_COMMAND, tabActions.openCurrentContainerTab],
    [Shortcut.GO_ONE_TAB_LEFT_COMMAND, tabActions.goOneTabLeft],
    [Shortcut.GO_ONE_TAB_RIGHT_COMMAND, tabActions.goOneTabRight],
    [Shortcut.MOVE_TAB_LEFT_COMMAND, tabActions.moveTabLeft],
    [Shortcut.MOVE_TAB_RIGHT_COMMAND, tabActions.moveTabRight],
    [Shortcut.TOGGLE_TAB_PINNED_COMMAND, tabActions.toggleTabPinned],
  ]);

  async function refreshCommandDescriptions() {
    const current = new Map(
      (await browser.commands.getAll()).map(({ name, description }) => [name, description]),
    );
    const updates = [];
    function describe(name, containerLabel) {
      const description = Shortcut.getShortcutCommandDescription(name, containerLabel);
      if (current.get(name) !== description) {
        updates.push(browser.commands.update({ name, description }));
      }
    }

    for (const name of fixedActions.keys()) describe(name);

    const ids = containerCache.getSlotIds();
    for (let slot = 0; slot < Shortcut.SHORTCUT_SLOT_COUNT; slot++) {
      const label = ids[slot]
        ? containerCache.getContainerDescriptor(ids[slot]).name
        : "the container currently assigned to this shortcut";
      describe(Shortcut.getOpenContainerSlotCommandName(slot), label);
      describe(Shortcut.getReopenContainerSlotCommandName(slot), label);
    }
    await Promise.allSettled(updates);
  }

  async function handleCommand(commandName) {
    const action = fixedActions.get(commandName);
    if (action) return action();

    const slot = Shortcut.getSlotNumberFromCommandName(commandName);
    if (!slot) return;
    const id = containerCache.getSlotIds()[slot];
    if (!id) throw new Error("This shortcut is not assigned to any container yet");

    return Shortcut.isOpenContainerSlotCommand(commandName)
      ? tabActions.openTabInContainer(id)
      : tabActions.reopenCurrentTabInContainer(id);
  }

  return { handleCommand, refreshCommandDescriptions };
}
