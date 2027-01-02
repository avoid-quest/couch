import { app, Notification, session } from "electron";
import updater from "electron-updater";

import { createUpdates, type Options } from "./updater";

export const startUpdates = (options: Options) =>
  createUpdates(options, {
    app,
    autoUpdater: updater.autoUpdater,
    notify: (title, body) => new Notification({ title, body }).show(),
    fetch: (url) =>
      session.fromPartition("couch-updates", { cache: false }).fetch(url),
  });
