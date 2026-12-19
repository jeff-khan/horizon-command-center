/** A short, soft two-note chime using Web Audio (no audio files). In-app only. */
let ctx: AudioContext | null = null;
export function chime() {
  try {
    ctx ??= new AudioContext();
    const now = ctx.currentTime;
    [659.25, 987.77].forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, now + i * 0.18);
      g.gain.linearRampToValueAtTime(0.18, now + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.9);
      o.connect(g).connect(ctx!.destination);
      o.start(now + i * 0.18);
      o.stop(now + i * 0.18 + 1);
    });
  } catch {
    /* audio unavailable */
  }
}
/** Call from a click so later chimes are allowed by the browser. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch {
    /* ignore */
  }
}
