import type { BrowserWindow, MenuItemConstructorOptions } from "electron";

export async function loadCouch(
  window: BrowserWindow,
  url: string,
  newConnection = false
) {
  await window.loadURL(url);
  if (newConnection) window.webContents.navigationHistory.clear();
}

export function desktopNavigation(
  window: BrowserWindow
): MenuItemConstructorOptions {
  const history = window.webContents.navigationHistory;
  const back = () => {
    if (history.canGoBack()) history.goBack();
  };
  const forward = () => {
    if (history.canGoForward()) history.goForward();
  };
  if (process.platform === "darwin")
    window.webContents.on("input-event", (_event, input) => {
      if (input.type === "gestureScrollEnd")
        window.webContents.send("couch:scroll-end");
    });
  window.on("app-command", (_event, command) => {
    if (command === "browser-backward") back();
    else if (command === "browser-forward") forward();
  });
  window.on("swipe", (_event, direction) => {
    if (direction === "left") back();
    else if (direction === "right") forward();
  });
  return {
    label: "History",
    submenu: [
      {
        label: "Back",
        accelerator: process.platform === "darwin" ? "Command+[" : "Alt+Left",
        click: back,
      },
      {
        label: "Forward",
        accelerator: process.platform === "darwin" ? "Command+]" : "Alt+Right",
        click: forward,
      },
    ],
  };
}
