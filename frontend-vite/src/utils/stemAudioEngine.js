// Generates distinct, playable offline PCM WAV Blob URLs for any Harmoniq stem
// so Marketplace cards and StemPlayer always play crisp audio without broken CDNs.

const wavUrlCache = new Map();
let activeAudioEl = null;

export function registerPlayingAudio(audioEl) {
  if (activeAudioEl && activeAudioEl !== audioEl) {
    try {
      activeAudioEl.pause();
    } catch (_) {}
  }
  activeAudioEl = audioEl;
}

function encodeWavBlobUrl(samples, sampleRate = 22050) {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, 1, true);  // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

// Deterministic pseudo-random noise for percussion
function noiseAt(i) {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function synthesizeStemSamples({ stemName = '', stemType = 'Melody', stemId = 1 }) {
  const sr = 22050;
  const durationSec = 4;
  const total = sr * durationSec;
  const out = new Float32Array(total);
  const name = stemName.toLowerCase();
  const type = stemType.toLowerCase();

  const isComposite = name.includes('composite') || name.includes('remix');

  if (isComposite) {
    // Full 3-stem mix preview (drums + sub bass + harmonic melody)
    const beatLen = Math.floor(sr * 0.5); // 120 BPM
    const chords = [261.63, 220.0, 174.61, 196.0];
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const inBeat = (i % beatLen) / sr;
      const beatIdx = Math.floor(i / beatLen);
      const kickEnv = Math.exp(-inBeat * 14);
      const kickFreq = 135 * Math.exp(-inBeat * 22) + 38;
      const kick = Math.sin(2 * Math.PI * kickFreq * inBeat) * kickEnv * 0.5;
      const snare = beatIdx % 2 === 1 ? noiseAt(i) * Math.exp(-inBeat * 24) * 0.25 : 0;
      const bassF = chords[Math.floor(beatIdx / 2) % chords.length] / 4;
      const bass = Math.sin(2 * Math.PI * bassF * t) * 0.3;
      const leadF = chords[Math.floor(beatIdx / 2) % chords.length] * (beatIdx % 2 === 0 ? 2 : 2.5);
      const lead = (Math.sin(2 * Math.PI * leadF * t) + 0.3 * Math.sin(4 * Math.PI * leadF * t)) * Math.exp(-inBeat * 4) * 0.18;
      out[i] = kick + snare + bass + lead;
    }
  } else if (type === 'drum' || name.includes('kit') || name.includes('break') || name.includes('kick')) {
    const isLofi = name.includes('dust') || name.includes('lofi');
    const stepDur = isLofi ? 0.34 : 0.25;
    const stepSamples = Math.floor(sr * stepDur);
    for (let i = 0; i < total; i++) {
      const step = Math.floor(i / stepSamples) % 8;
      const lt = (i % stepSamples) / sr;
      let val = 0;
      // Kick on 0, 3, 4
      if (step === 0 || step === 3 || step === 4) {
        const kf = (isLofi ? 105 : 150) * Math.exp(-lt * 20) + 38;
        val += Math.sin(2 * Math.PI * kf * lt) * Math.exp(-lt * 11) * 0.72;
      }
      // Snare / Clap on 2, 6
      if (step === 2 || step === 6) {
        val += noiseAt(i) * Math.exp(-lt * (isLofi ? 18 : 26)) * 0.45;
      }
      // Crisp Hi-hats on odd steps
      if (step % 2 === 1) {
        val += (noiseAt(i) - noiseAt(i - 1)) * Math.exp(-lt * 55) * 0.22;
      }
      out[i] = val;
    }
  } else if (type === 'bass' || name.includes('sub') || name.includes('bass')) {
    const isWarm = name.includes('warm');
    const notes = isWarm ? [73.42, 73.42, 87.31, 65.41, 73.42, 98.0, 82.41, 65.41] : [43.65, 43.65, 51.91, 43.65, 58.27, 65.41, 51.91, 38.89];
    const stepSamples = Math.floor(sr * 0.5);
    for (let i = 0; i < total; i++) {
      const step = Math.floor(i / stepSamples) % notes.length;
      const lt = (i % stepSamples) / sr;
      const f = notes[step];
      const env = Math.min(1, lt * 60) * Math.exp(-lt * 3.5);
      const sub = Math.sin(2 * Math.PI * f * (i / sr));
      const harm = Math.sin(2 * Math.PI * f * 2 * (i / sr)) * (isWarm ? 0.35 : 0.22);
      out[i] = (sub * 0.65 + harm) * env;
    }
  } else if (type === 'vocal' || name.includes('vox') || name.includes('choir') || name.includes('voice')) {
    const isChoir = name.includes('choir');
    const notes = isChoir ? [329.63, 440.0, 293.66, 392.0] : [523.25, 659.25, 587.33, 783.99, 659.25, 523.25, 880.0, 659.25];
    const stepSamples = Math.floor(sr * (isChoir ? 1.0 : 0.5));
    for (let i = 0; i < total; i++) {
      const step = Math.floor(i / stepSamples) % notes.length;
      const lt = (i % stepSamples) / sr;
      const t = i / sr;
      const f = notes[step] * (1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t)); // subtle vibrato
      const env = isChoir
        ? Math.sin(Math.PI * (lt / (stepSamples / sr)))
        : Math.min(1, lt * 40) * Math.exp(-lt * 4.5);
      const v1 = Math.sin(2 * Math.PI * f * t) * 0.35;
      const v2 = Math.sin(2 * Math.PI * f * 1.5 * t) * (isChoir ? 0.22 : 0.1);
      const v3 = Math.sin(2 * Math.PI * f * 2 * t) * 0.12;
      out[i] = (v1 + v2 + v3) * env;
    }
  } else {
    // Melody / Synth / Pad
    const isPad = name.includes('pad') || name.includes('tape');
    if (isPad) {
      const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63]];
      const half = Math.floor(total / 2);
      for (let i = 0; i < total; i++) {
        const chord = chords[i < half ? 0 : 1];
        const lt = (i % half) / half;
        const env = Math.sin(Math.PI * lt) * 0.65;
        let sum = 0;
        for (const f of chord) {
          sum += Math.sin(2 * Math.PI * f * (i / sr)) + 0.4 * Math.sin(2 * Math.PI * f * 1.005 * (i / sr));
        }
        out[i] = (sum / 4) * env;
      }
    } else {
      // Aurora Lead / Synth Arp
      const arp = [587.33, 739.99, 880.0, 1174.66, 880.0, 739.99, 493.88, 659.25, 739.99, 987.77, 739.99, 659.25, 440.0, 554.37, 659.25, 880.0];
      const stepSamples = Math.floor(sr * 0.25);
      for (let i = 0; i < total; i++) {
        const step = Math.floor(i / stepSamples) % arp.length;
        const lt = (i % stepSamples) / sr;
        const f = arp[step] + ((Number(stemId) % 3) * 12);
        const env = Math.min(1, lt * 80) * Math.exp(-lt * 8);
        const sawApprox =
          Math.sin(2 * Math.PI * f * (i / sr)) * 0.45 +
          Math.sin(4 * Math.PI * f * (i / sr)) * 0.22 +
          Math.sin(6 * Math.PI * f * (i / sr)) * 0.1;
        out[i] = sawApprox * env * 0.65;
      }
    }
  }

  return out;
}

export function isPlaceholderAudioUrl(url) {
  if (!url) return true;
  return (
    url.includes('cdn.pixabay.com') ||
    url.includes('harmoniq.local') ||
    url.includes('example.com')
  );
}

export function getPlayableStemUrl(stem) {
  const rawUrl = stem?.file_url || '';
  if (rawUrl && !isPlaceholderAudioUrl(rawUrl)) {
    return rawUrl;
  }
  const key = `${stem?.stem_id || 'x'}_${stem?.stem_name || ''}_${stem?.stem_type || ''}`;
  if (!wavUrlCache.has(key)) {
    const pcm = synthesizeStemSamples({
      stemName: stem?.stem_name,
      stemType: stem?.stem_type,
      stemId: stem?.stem_id,
    });
    wavUrlCache.set(key, encodeWavBlobUrl(pcm));
  }
  return wavUrlCache.get(key);
}
