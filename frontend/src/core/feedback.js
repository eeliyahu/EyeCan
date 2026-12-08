let audio;
let clip = null;

export function chime(success = true) {
  try {
    audio ??= new AudioContext();
    audio.resume();
    (success ? [660, 880, 1175] : [330, 220]).forEach((frequency, index) => {
      const start = audio.currentTime + index * 0.1;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.15, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.21);
    });
  } catch {
    // Sound is an extra channel; the visual message always appears.
  }
}

// Free text typed on the keyboard has no recording, so the browser reads it.
function synthesize(text) {
  const synth = window.speechSynthesis;
  if (!synth) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'he-IL';
  const hebrew = synth.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith('he'));
  const voice = hebrew.find((candidate) => candidate.name.includes('Natural')) || hebrew[0];
  if (voice) utterance.voice = voice;
  utterance.rate = 0.95;
  synth.speak(utterance);
}

export function stopSpeech() {
  clip?.pause();
  clip = null;
  window.speechSynthesis?.cancel();
}

// Fixed phrases play a recording with checked Hebrew pronunciation (tools/make_voice.py).
export function say(name, gender, text, { interrupt = true } = {}) {
  if (interrupt) stopSpeech();
  const start = () => {
    if (!name) {
      synthesize(text);
      return;
    }
    clip = new Audio(`/voice/${name}-${gender}.mp3`);
    clip.play().catch(() => synthesize(text));
  };
  if (!interrupt && clip && !clip.ended && !clip.paused) clip.addEventListener('ended', start, { once: true });
  else if (!interrupt && window.speechSynthesis?.speaking) setTimeout(() => say(name, gender, text, { interrupt }), 300);
  else start();
}
