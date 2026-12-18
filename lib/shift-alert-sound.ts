let sharedAudioCtx: AudioContext | null = null;
let hasBoundUnlockListeners = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/** Membuka kunci AudioContext browser pada interaksi sentuhan pertama di tablet. */
export function registerShiftAudioUnlock(): () => void {
  if (typeof window === "undefined" || hasBoundUnlockListeners) return () => {};
  hasBoundUnlockListeners = true;

  const unlock = () => {
    try {
      const ctx = getAudioContext();
      if (ctx && ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
    } catch {}
  };

  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });

  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    hasBoundUnlockListeners = false;
  };
}

/**
 * Memutar satu kali bunyi beep jernih mengikuti Volume Media perangkat.
 * Tidak membutuhkan file audio eksternal sehingga tetap berjalan saat offline.
 */
export async function playShiftBeepOnce(): Promise<void> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        return;
      }
    }
    if (ctx.state !== "running") return;

    // Beri jeda 50ms agar driver audio laptop/tablet sempat aktif sebelum nada utama keluar
    const start = ctx.currentTime + 0.05;
    const osc = ctx.createOscillator();
    const oscHarmonic = ctx.createOscillator();
    const gain = ctx.createGain();
    const harmonicGain = ctx.createGain();

    // Gelombang triangle + harmonik agar terdengar jelas & nyaring di speaker kecil tablet/laptop
    osc.type = "triangle";
    osc.frequency.setValueAtTime(987.77, start); // B5

    oscHarmonic.type = "sine";
    oscHarmonic.frequency.setValueAtTime(1975.53, start); // B6 lembut untuk kejernihan
    harmonicGain.gain.setValueAtTime(0.25, start);

    // Tahan volume stabil selama 0.45 detik (bukan langsung mengecil) lalu fade-out halus
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.9, start + 0.02);
    gain.gain.setValueAtTime(0.9, start + 0.45);
    gain.gain.linearRampToValueAtTime(0.0001, start + 0.58);

    osc.connect(gain);
    oscHarmonic.connect(harmonicGain);
    harmonicGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    oscHarmonic.start(start);
    osc.stop(start + 0.6);
    oscHarmonic.stop(start + 0.6);
  } catch {}
}
