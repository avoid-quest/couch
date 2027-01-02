import { toneBands, type Tone } from "../../shared/tone";

const glideSec = 0.015;

export function createTone(
  context: BaseAudioContext,
  from: AudioNode,
  to: AudioNode
) {
  let filters: [BiquadFilterNode, BiquadFilterNode] | undefined;
  return (tone: Tone | undefined) => {
    if (!tone && !filters) return;
    const [low, high] = toneBands(tone);
    if (!filters) {
      const bass = new BiquadFilterNode(context, {
          type: low.type,
          frequency: low.frequency,
        }),
        treble = new BiquadFilterNode(context, {
          type: high.type,
          frequency: high.frequency,
        });
      filters = [bass, treble];
      from.connect(bass).connect(treble).connect(to);
      from.disconnect(to);
    }
    const [bass, treble] = filters;
    bass.gain.setTargetAtTime(low.gain, context.currentTime, glideSec);
    treble.gain.setTargetAtTime(high.gain, context.currentTime, glideSec);
  };
}
