import { preferLiveVideoCodec as preferCodec } from "@avoid.quest/media/video";

import type {
  LiveVideoFrameRate,
  LiveVideoQuality,
} from "../../shared/live-input";

const pictureSize = (track: MediaStreamTrack, quality: LiveVideoQuality) => {
  const { width = 1920, height = 1080 } = track.getSettings();
  const scale =
    quality === "original"
      ? 1
      : Math.min(
          1,
          (quality === "720p" ? 1280 : 1920) / width,
          (quality === "720p" ? 720 : 1080) / height
        );
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
};

export async function configureLiveVideo(
  sender: RTCRtpSender,
  quality: LiveVideoQuality,
  frameRate: LiveVideoFrameRate
) {
  const { track } = sender;
  if (!track) return;
  const { width, height } = pictureSize(track, quality);
  const parameters = sender.getParameters();
  const maxBitrate = Math.min(
    40_000_000,
    Math.round(
      ((quality === "720p"
        ? 4_000_000
        : (8_000_000 * width * height) / (1920 * 1080)) *
        frameRate) /
        60
    )
  );
  for (const encoding of parameters.encodings)
    Object.assign(encoding, { maxBitrate, maxFramerate: frameRate });
  parameters.degradationPreference = "maintain-resolution";
  await sender.setParameters(parameters);
}

export async function preferLiveVideoCodec(
  transceiver: RTCRtpTransceiver,
  quality: LiveVideoQuality,
  frameRate: LiveVideoFrameRate
) {
  if (
    !transceiver.setCodecPreferences ||
    !navigator.mediaCapabilities?.encodingInfo
  )
    return;
  const { track } = transceiver.sender;
  if (!track) return;
  const size = pictureSize(track, quality);
  let accepted = false;
  const codecs = await preferCodec(
    RTCRtpSender.getCapabilities("video")?.codecs ?? [],
    {
      accept: async (_codec, contentType) => {
        const info = await navigator.mediaCapabilities.encodingInfo({
          type: "webrtc",
          video: {
            contentType,
            ...size,
            bitrate:
              transceiver.sender.getParameters().encodings[0]?.maxBitrate ??
              8_000_000,
            framerate: frameRate,
          },
        });
        accepted = info.supported && info.smooth && info.powerEfficient;
        return accepted;
      },
    }
  );
  if (accepted) {
    try {
      transceiver.setCodecPreferences(codecs);
    } catch {}
  }
}
