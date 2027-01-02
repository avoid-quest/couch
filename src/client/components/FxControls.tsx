import {
  describeEffect,
  effect as newEffect,
  knobsOf,
  type EffectConfig,
  type OpenDawEffectType,
} from "@avoid.quest/media/opendaw";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  FieldLabel,
  Label,
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@avoid.quest/ui";
import { AudioKnob } from "@avoid.quest/ui/audio-knob";
import { SecureRandom } from "effect/crypto";
import { ChevronDown, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useState } from "react";

import { SelectList } from "@/components/SelectList";

import { MAX_FX_EFFECTS, type FxSettings } from "../../shared/fx";
import {
  isBandOff,
  OFFERED_FX_EFFECTS,
  turnKnob,
} from "../../shared/fx-effects";
import type { Action } from "../../shared/protocol";
import { createFxSaves, type FxSave } from "./fx-saves";

const numberField = (config: object, key: string) => {
  const value: unknown = Reflect.get(config, key);
  return typeof value === "number" ? value : undefined;
};

type FxSaveListener = {
  playbackId: string;
  onDone: (save: FxSave) => void;
};

let lastFxRun: ((action: Action) => Promise<boolean>) | null = null;
let activeFxListener: FxSaveListener | null = null;
const sharedFxSaves = createFxSaves(async (save) => {
  const send = lastFxRun;
  if (!send) return;
  await send({ type: "fx", ...save });
  activeFxListener?.onDone(save);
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
  const [draft, setDraft] = useState<FxSave | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A change that waits is saved for what played when somebody made it.
  useLayoutEffect(() => {
    lastFxRun = run;
    const listener: FxSaveListener = {
      playbackId,
      onDone: (save) =>
        setDraft((current) =>
          current?.settings === save.settings ? null : current
        ),
    };
    activeFxListener = listener;
    sharedFxSaves.target(playbackId);
    return () => {
      if (activeFxListener === listener) activeFxListener = null;
    };
  }, [run, playbackId]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A change that still waits is saved with the page.
  useEffect(() => () => sharedFxSaves.flush(), []);
  const shown = draft?.playbackId === playbackId ? draft.settings : settings;
  const disabled = !!unavailable;
  const change = (next: FxSettings, settling = false) => {
    const save = { playbackId, settings: next };
    setDraft(save);
    if (settling) sharedFxSaves.later(save);
    else sharedFxSaves.now(save);
  };
  const changeEffect = (
    effectId: string,
    patch: (effect: EffectConfig) => EffectConfig,
    settling = false
  ) =>
    change(
      {
        ...shown,
        effects: shown.effects.map((effect) =>
          effect.id === effectId ? patch(effect) : effect
        ),
      },
      settling
    );
  const add = (type: OpenDawEffectType) =>
    change({
      ...shown,
      enabled: true,
      effects: [
        ...shown.effects,
        newEffect(type, SecureRandom.uuidV4Unsafe(), {
          order: shown.effects.length,
        }),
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
      className="mx-1"
    >
      <div
        data-nav-row
        className="flex min-h-11 items-center gap-2"
        title={unavailable}
      >
        <FieldLabel htmlFor={id} className="flex-1">
          FX
        </FieldLabel>
        <CollapsibleTrigger
          render={<Button variant="ghost" />}
          aria-label="FX effects"
        >
          Effects{" "}
          <ChevronDown
            aria-hidden="true"
            className={open ? "rotate-180" : undefined}
          />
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
        <p id={`${id}-unavailable`} className="text-muted-foreground text-sm">
          {unavailable}
        </p>
      )}
      <CollapsibleContent>
        <div className="grid gap-2 pb-2">
          {shown.effects.map((effect) => {
            const { name } = describeEffect(effect.type);
            return (
              <section
                key={effect.id}
                aria-label={name}
                className="grid gap-2 border-t pt-2"
              >
                <div data-nav-row className="flex min-h-11 items-center gap-2">
                  <Label htmlFor={`${id}-${effect.id}`} className="flex-1">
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
                    size="sm"
                    id={`${id}-${effect.id}`}
                    disabled={disabled}
                    checked={effect.enabled}
                    onCheckedChange={(enabled) =>
                      changeEffect(effect.id, (current) => ({
                        ...current,
                        enabled,
                      }))
                    }
                  />
                </div>
                <div data-nav-row className="flex flex-wrap gap-x-3 gap-y-2">
                  {knobsOf(effect.type).map((param) => (
                    <div
                      key={param.key}
                      className="grid w-18 justify-items-center gap-1"
                    >
                      <AudioKnob
                        ariaLabel={`${name} ${param.name}`}
                        title={param.description}
                        min={param.min}
                        max={param.max}
                        step={param.step}
                        mapping={
                          param.mapping.floating() ? param.mapping : undefined
                        }
                        className={
                          // oxlint-disable-next-line shadcn/no-restyle -- A band that is off fades like a knob that is, and both together fade once.
                          isBandOff(effect, param) ? "opacity-50" : undefined
                        }
                        bipolar={param.min < 0 && param.max > 0}
                        defaultValue={param.rest}
                        value={numberField(effect, param.key) ?? param.min}
                        format={param.text}
                        disabled={disabled || !effect.enabled}
                        onChange={(knob) =>
                          changeEffect(
                            effect.id,
                            (current) => turnKnob(current, param, knob),
                            true
                          )
                        }
                      />
                      <span className="text-muted-foreground text-center text-xs">
                        {param.name}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
          <div data-nav-row className="flex items-center gap-2 border-t pt-2">
            <Select
              value={null}
              disabled={disabled || shown.effects.length >= MAX_FX_EFFECTS}
              onValueChange={(type: string | null) => {
                const offered = OFFERED_FX_EFFECTS.find(
                  (offer) => offer.type === type
                );
                if (offered) add(offered.type);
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
              <SelectList>
                {OFFERED_FX_EFFECTS.map(({ name, type }) => (
                  <SelectItem key={type} value={type}>
                    {name}
                  </SelectItem>
                ))}
              </SelectList>
            </Select>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
