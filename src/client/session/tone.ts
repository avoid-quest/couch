import { toneBands, type Tone } from "../../shared/tone";

const glideSec = 0.015;

/** Bass and Treble between two nodes, without delay. Until there is some, the sound goes straight on, at no cost. */
export function createTone(context: BaseAudioContext, from: AudioNode, to: AudioNode) {
  let filters: BiquadFilterNode[] | undefined;
  return (tone: Tone | undefined) => {
    if (!tone && !filters) return;
    const bands = toneBands(tone);
    if (!filters) {
      const [bass, treble] = (filters = bands.map(
        ({ type, frequency }) => new BiquadFilterNode(context, { type, frequency }),
      ));
      from.connect(bass!).connect(treble!).connect(to);
      from.disconnect(to);
    }
    for (const [index, { gain }] of bands.entries())
      filters[index]!.gain.setTargetAtTime(gain, context.currentTime, glideSec);
  };
}
