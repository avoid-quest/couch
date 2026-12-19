import { useEffect, useId, useLayoutEffect, useState } from "react";
import { AudioKnob } from "@avoid.quest/ui/audio-knob";
import {
  createDefaultEffectConfig,
  getEffectMetadata,
  getEffectMidiParamDefs,
  sliderScale,
  type EffectConfig,
  type OpenDawEffectType,
} from "@avoid.quest/media/opendaw";
import { SecureRandom } from "effect/crypto";
import { ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FX_EFFECT_TYPES, MAX_FX_EFFECTS, snapFxParam, type FxSettings } from "../../shared/fx";
import type { Action } from "../../shared/protocol";
import { createFxSaves, type FxSave } from "./fx-saves";

// Kit names each slider's kind of value (formatKey); these are the units Couch shows for them.
const units: Record<string, string> = {
  bits: " bits",
  db: " dB",
  degrees: "°",
  frequency: " Hz",
  hz: " Hz",
  linearGain: "×",
  milliseconds: " ms",
  q: " Q",
  ratio: ":1",
  time: " s",
};
const format = (formatKey: string | undefined) => (value: number) =>
  formatKey === "percentage"
    ? `${Math.round(value * 100)}%`
    : `${Number(value.toFixed(2))}${units[formatKey ?? ""] ?? ""}`;
const numberField = (config: object, key: string) => {
  const value: unknown = Reflect.get(config, key);
  return typeof value === "number" ? value : undefined;
};

type FxSaveListener = {
  playbackId: string;
  onStart: () => void;
  onDone: (save: FxSave, saved: boolean) => void;
};

// One save queue survives panel close/reopen so an in-flight drag cannot overtake a newer edit.
let lastFxRun: ((action: Action) => Promise<boolean>) | null = null;
let activeFxListener: FxSaveListener | null = null;
const sharedFxSaves = createFxSaves(async (save) => {
  const send = lastFxRun;
  if (!send) return;
  activeFxListener?.onStart();
  let saved = false;
  try {
    saved = await send({ type: "fx", ...save });
  } catch {
    saved = false;
  }
  activeFxListener?.onDone(save, saved);
});

export function FxControls({
  settings,
  playbackId,
  unavailable,
  run,
}: {
  settings: FxSettings;
  playbackId: string;
  unavailable?: string;
  run: (action: Action) => Promise<boolean>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // What this person changed and Core hasn't confirmed yet, for the item it was changed on.
  const [draft, setDraft] = useState<FxSave | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Before any edit on a new item: what waits for the previous one is dropped.
  useLayoutEffect(() => {
    lastFxRun = run;
    const listener: FxSaveListener = {
      playbackId,
      onStart: () => setError(null),
      onDone: (save, saved) => {
        if (!saved && save.playbackId === playbackId) setError("Couldn't update FX. Try again.");
        setDraft((current) => (current?.settings === save.settings ? null : current));
      },
    };
    activeFxListener = listener;
    sharedFxSaves.target(playbackId);
    return () => {
      if (activeFxListener === listener) activeFxListener = null;
    };
  }, [run, playbackId]);
  // A knob still settling when the panel closes is sent for the item it was turned on.
  useEffect(() => () => sharedFxSaves.flush(), []);
  const shown = draft?.playbackId === playbackId ? draft.settings : settings;
  const disabled = !!unavailable;
  // Switches, adds and removals save at once; a knob sends many changes a second and Core hears where it settles.
  const change = (next: FxSettings, settling = false) => {
    const save = { playbackId, settings: next };
    setDraft(save);
    if (settling) sharedFxSaves.later(save);
    else sharedFxSaves.now(save);
  };
  const changeEffect = (
    effectId: string,
    patch: (effect: EffectConfig) => EffectConfig,
    settling = false,
  ) =>
    change(
      {
        ...shown,
        effects: shown.effects.map((effect) => (effect.id === effectId ? patch(effect) : effect)),
      },
      settling,
    );
  const add = (type: OpenDawEffectType) =>
    change({
      ...shown,
      enabled: true,
      effects: [
        ...shown.effects,
        {
          ...createDefaultEffectConfig(type, SecureRandom.uuidV4Unsafe(), shown.effects.length),
          enabled: true,
        },
      ],
    });
  const remove = (effectId: string) =>
    change({
      ...shown,
      effects: shown.effects
        .filter((effect) => effect.id !== effectId)
        .map((effect, order) => ({ ...effect, order })),
    });
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        if (!next) sharedFxSaves.flush();
        setOpen(next);
      }}
      className="mb-2"
    >
      <div data-nav-row className="flex min-h-11 items-center gap-2" title={unavailable}>
        <Label htmlFor={id} className="flex-1 text-base font-normal">
          FX
        </Label>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" aria-label="FX effects">
            Effects <ChevronDown aria-hidden="true" className={open ? "rotate-180" : undefined} />
          </Button>
        </CollapsibleTrigger>
        <Switch
          id={id}
          disabled={disabled || (!shown.enabled && !shown.effects.length)}
          checked={shown.enabled}
          onCheckedChange={(enabled) => change({ ...shown, enabled })}
          aria-describedby={unavailable ? `${id}-unavailable` : undefined}
        />
      </div>
      {unavailable && (
        <p id={`${id}-unavailable`} className="text-sm text-muted-foreground">
          {unavailable}
        </p>
      )}
      <CollapsibleContent className="grid gap-2 pb-2">
        {shown.effects.map((effect) => {
          const { name, defaultConfig } = getEffectMetadata(effect.type);
          return (
            <section key={effect.id} aria-label={name} className="grid gap-2 border-t pt-2">
              <div data-nav-row className="flex min-h-11 items-center gap-2">
                <Label htmlFor={`${id}-${effect.id}`} className="flex-1 font-normal">
                  {name}
                </Label>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label={`Remove ${name}`}
                  onClick={() => remove(effect.id)}
                >
                  <X aria-hidden="true" />
                </Button>
                <Switch
                  id={`${id}-${effect.id}`}
                  disabled={disabled}
                  checked={effect.enabled}
                  onCheckedChange={(enabled) =>
                    changeEffect(effect.id, (current) => ({ ...current, enabled }))
                  }
                />
              </div>
              <div data-nav-row className="flex flex-wrap gap-x-3 gap-y-2">
                {getEffectMidiParamDefs(effect.type).map((param) => (
                  <div key={param.key} className="grid w-18 justify-items-center gap-1">
                    <AudioKnob
                      ariaLabel={`${name} ${param.label}`}
                      title={param.description}
                      min={param.min}
                      max={param.max}
                      step={param.step}
                      fineStep={param.step}
                      wheelStep={param.wheelStep}
                      scale={sliderScale(param)}
                      bipolar={param.min < 0 && param.max > 0}
                      defaultValue={numberField(defaultConfig, param.key)}
                      value={numberField(effect, param.key) ?? param.min}
                      format={format(param.formatKey)}
                      disabled={disabled || !effect.enabled}
                      onChange={(knob) =>
                        changeEffect(
                          effect.id,
                          (current) => ({ ...current, [param.key]: snapFxParam(knob, param) }),
                          true,
                        )
                      }
                    />
                    <span className="text-center text-xs text-muted-foreground">{param.label}</span>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
        <div data-nav-row className="flex items-center gap-2 border-t pt-2">
          <Select
            value=""
            disabled={disabled || shown.effects.length >= MAX_FX_EFFECTS}
            onValueChange={(type) => {
              const offered = FX_EFFECT_TYPES.find((offer) => offer === type);
              if (offered) add(offered);
            }}
          >
            <SelectTrigger aria-label="Add an effect" className="w-full">
              <SelectValue
                placeholder={
                  shown.effects.length >= MAX_FX_EFFECTS
                    ? `Up to ${MAX_FX_EFFECTS} effects`
                    : "Add an effect"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {FX_EFFECT_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {getEffectMetadata(type).name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CollapsibleContent>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </Collapsible>
  );
}
