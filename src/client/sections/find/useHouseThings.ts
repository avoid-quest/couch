import { useMemo } from "react";
import { searchRelevance } from "@/search";
import { rowName } from "@/sections/mixer/parts";
import { useSettingsSearch } from "@/sections/settings/settings-list";
import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { picker } from "@/session/where-it-plays";
import { isCalled } from "./called";

// One letter begins a word of nearly every setting.
const shortest = 2;
/** What people leave out of a device's name: "kitchen" for "Kitchen speaker". */
const kindOfDevice = /\b(?:speakers?|tv|laptop|phone|tablet|computer)\b/gi;

/**
 * The devices and settings a search finds: nothing to play, so they stand apart from its hits. `isNamed`: the search is
 * the name of one, which then leads it. A setting found by a word people use for it doesn't: "sleep" and "game" are songs.
 */
export function useHouseThings(
  query: string,
  { typing, enabled }: { typing: boolean; enabled: boolean },
) {
  const { state } = useSessionGate();
  const text = enabled && query.trim().length >= shortest ? query : "";
  const settings = useSettingsSearch(text);
  return useMemo(() => {
    const devices = !text || !state ? [] : picker(state, { here: deviceId() }).rows;
    const found = devices.length
      ? (() => {
          const { match } = searchRelevance(text, typing);
          return devices
            .map((row) => {
              const name = rowName(row);
              return { row, names: [name, row.device.name, name.replace(kindOfDevice, "")] };
            })
            .filter(({ names }) => names.some((title) => match({ title }) > 0));
        })()
      : [];
    return {
      devices: {
        found: found.map(({ row }) => row),
        isNamed: found.some(({ names }) => isCalled(text, names)),
      },
      settings: {
        found: settings,
        isNamed: settings.some(({ label }) => isCalled(text, [label])),
      },
    };
  }, [text, typing, state, settings]);
}
