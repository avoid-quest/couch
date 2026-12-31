/**
 * The picture's own Hotkeys (PlayerPicture) act on a key and show what it did, so a key pressed elsewhere on the player,
 * or on a phone's Remote, is passed on to it. It stops there, so nothing passes it on again. False without a picture.
 */
export function pressOnPicture(key: string) {
  const picture = document.querySelector<HTMLElement>(".player-page [data-player-surface]");
  if (!picture) return false;
  picture.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
  return true;
}
