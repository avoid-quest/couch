import { Button, Input } from "@avoid.quest/ui";
import { Plus } from "lucide-react";
import { useId, useRef } from "react";

import { apiJson } from "@/api/client";
import { Problem } from "@/components/Problem";
import { errorText } from "@/error-text";
import { useLifetime } from "@/lifetime";
import type { Credentials } from "@/session/session";
import { useStateFor } from "@/state-for";

export function SubtitleUpload({
  playbackId,
  credentials,
  connected,
  disabled,
}: {
  playbackId: string | null;
  credentials: Credentials;
  connected: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const key = JSON.stringify([
    playbackId,
    credentials.origin,
    credentials.token,
    connected,
  ]);
  const lifetime = useLifetime(key);
  const [{ isPending, error, notice }, show] = useStateFor<{
    isPending?: boolean;
    error?: string;
    notice?: string;
  }>(key, (before) =>
    before?.isPending
      ? { error: "What plays changed. Choose the file again." }
      : {}
  );

  const upload = async (file: File) => {
    const signal = lifetime.current?.signal;
    if (!playbackId || disabled || isPending || !signal) return;
    if (!/\.(?:srt|vtt)$/iu.test(file.name)) {
      show({ error: "Choose an SRT or VTT subtitle file." });
      return;
    }
    if (!file.size || file.size > 2 * 1024 * 1024) {
      show({ error: "Subtitle file is empty or over 2 MB." });
      return;
    }
    show({ isPending: true });
    const query = new URLSearchParams({ playbackId, name: file.name });
    const result = await apiJson<{ ok?: boolean }>(
      credentials,
      `/api/subtitles?${query}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
        signal,
      }
    ).then(
      ({ ok }) =>
        ok === true
          ? { notice: "Subtitles added." }
          : { error: "Couldn't add subtitles." },
      (reason: unknown) => ({ error: errorText(reason) })
    );
    if (!signal.aborted) show(result);
  };

  return (
    <div className="grid gap-2">
      <Button
        variant="ghost"
        className="-mx-2.5 justify-start"
        disabled={disabled || isPending || !playbackId}
        onClick={() => fileInput.current?.click()}
      >
        <Plus aria-hidden="true" />
        Add subtitles
      </Button>
      <Input
        ref={fileInput}
        id={id}
        type="file"
        tabIndex={-1}
        className="hidden"
        accept=".srt,.vtt"
        disabled={disabled || isPending || !playbackId}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void upload(file);
        }}
      />
      {isPending && (
        <output className="text-muted-foreground block text-sm">Adding…</output>
      )}
      {notice && <output className="block text-sm">{notice}</output>}
      <Problem error={error} />
    </div>
  );
}
