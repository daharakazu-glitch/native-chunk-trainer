// Hybrid Studio Audio Engine:
// 1. Primary: Pre-generated Microsoft Neural TTS MP3s (US: Ava/Andrew, UK: Sonia/Ryan, JA: Nanami)
//    with millisecond-accurate WordBoundary karaoke sync & pitch-preserved speed control.
// 2. Fallback: Web Speech API (for user-added custom chunks or if neural audio is disabled),
//    filtering out novelty/robotic macOS voices.

const PREFERRED_VOICES = {
  us: ['Ava', 'Andrew', 'Samantha', 'Allison', 'Google US English', 'Nicky', 'Aaron', 'Alex', 'Microsoft Aria', 'Microsoft Jenny', 'Zoe'],
  uk: ['Sonia', 'Ryan', 'Serena', 'Daniel', 'Kate', 'Martha', 'Google UK English Female', 'Google UK English Male', 'Arthur', 'Oliver', 'Microsoft Libby'],
  ja: ['Nanami', 'Kyoko', 'Otoya', 'Google 日本語', 'O-Ren', 'Hattori'],
};

const ROBOTIC_VOICE_RE = /\b(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Eddy|Flo|Fred|Good News|Grandma|Grandpa|Jester|Junior|Kathy|Organ|Ralph|Reed|Rocko|Sandy|Shelley|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/i;

function normalizeWord(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']/g, '');
}

function alignTimingsToDisplayWords(displayText, rawTimings) {
  if (!Array.isArray(rawTimings) || rawTimings.length === 0) return [];
  const displayWords = displayText.split(/\s+/).filter(Boolean);
  const aligned = [];
  let tCursor = 0;

  for (let i = 0; i < displayWords.length; i++) {
    const dw = normalizeWord(displayWords[i]);
    if (!dw) continue;
    let found = -1;
    // Search within a small window ahead for exact/prefix match
    for (let j = tCursor; j < Math.min(rawTimings.length, tCursor + 4); j++) {
      const tw = normalizeWord(rawTimings[j][1]);
      if (tw && (tw === dw || dw.startsWith(tw) || tw.startsWith(dw))) {
        found = j;
        break;
      }
    }
    if (found !== -1) {
      aligned.push({ ms: rawTimings[found][0], wordIdx: i });
      tCursor = found + 1;
    } else if (tCursor < rawTimings.length) {
      aligned.push({ ms: rawTimings[tCursor][0], wordIdx: i });
      tCursor += 1;
    }
  }
  return aligned;
}

class SpeechEngine {
  constructor() {
    this.synth = window.speechSynthesis || null;
    this.voices = [];
    this.activeToken = 0;
    this.isSpeaking = false;
    this.onVoicesReadyCallbacks = [];
    this._fallbackTimer = null;

    // Neural audio state
    this.manifest = null;
    this.hasNeuralAudio = false;
    this.packCache = new Map(); // group -> Promise<ArrayBuffer|null>
    this.clipUrlCache = new Map(); // audioKey -> objectURL
    this.activeAudio = null;
    this._audioRaf = null;
    this._manifestReady = this._loadManifest();

    if (this.synth) {
      this._loadVoices();
      if (typeof this.synth.addEventListener === 'function') {
        this.synth.addEventListener('voiceschanged', () => this._loadVoices());
      } else {
        this.synth.onvoiceschanged = () => this._loadVoices();
      }
    }
  }

  async _loadManifest() {
    try {
      const res = await fetch('./audio/manifest.json', { cache: 'no-cache' });
      if (!res.ok) return false;
      const data = await res.json();
      if (data && data.engine) {
        this.manifest = data;
        this.hasNeuralAudio = true;
        return true;
      }
    } catch {
      // Fallback to browser TTS if offline / missing manifest
    }
    return false;
  }

  async waitForManifest() {
    await this._manifestReady;
    return this.hasNeuralAudio;
  }

  isSupported() {
    return true;
  }

  _loadVoices() {
    if (!this.synth) return;
    const list = this.synth.getVoices();
    if (list && list.length > 0) {
      this.voices = list;
      this.onVoicesReadyCallbacks.forEach((cb) => cb(list));
    }
  }

  onVoicesReady(cb) {
    this.onVoicesReadyCallbacks.push(cb);
    if (this.voices.length > 0) cb(this.voices);
  }

  getVoicesByLocale(kind) {
    const all = this.voices.length ? this.voices : (this.synth ? this.synth.getVoices() : []);
    let filtered = [];
    if (kind === 'us') {
      filtered = all.filter((v) => /^en[-_]US$/i.test(v.lang));
      if (!filtered.length) filtered = all.filter((v) => /^en/i.test(v.lang) && !/GB|UK/i.test(v.lang));
    } else if (kind === 'uk') {
      filtered = all.filter((v) => /^en[-_](GB|UK)$/i.test(v.lang));
      if (!filtered.length) filtered = all.filter((v) => /^en/i.test(v.lang));
    } else if (kind === 'ja') {
      filtered = all.filter((v) => /^ja/i.test(v.lang));
    }

    const clean = filtered.filter((v) => !ROBOTIC_VOICE_RE.test(v.name));
    const pool = clean.length ? clean : filtered;

    const prefs = PREFERRED_VOICES[kind] || [];
    return [...pool].sort((a, b) => {
      const score = (v) => {
        let s = 0;
        if (/Premium|Enhanced|Natural|Neural|Multilingual/i.test(v.name)) s += 60;
        if (/Google/i.test(v.name)) s += 45;
        const idx = prefs.findIndex((p) => v.name.includes(p));
        if (idx !== -1) s += 30 - idx;
        if (v.localService) s += 3;
        return s;
      };
      return score(b) - score(a);
    });
  }

  pickVoice(kind, preferredURI = '') {
    const candidates = this.getVoicesByLocale(kind);
    if (!candidates.length) return null;
    if (preferredURI) {
      const match = candidates.find((v) => v.voiceURI === preferredURI);
      if (match) return match;
    }
    return candidates[0];
  }

  resolveAccent(accentSetting) {
    if (accentSetting === 'mix') {
      return Math.random() < 0.5 ? 'us' : 'uk';
    }
    return accentSetting === 'uk' ? 'uk' : 'us';
  }

  stop() {
    this.activeToken += 1;
    this.isSpeaking = false;
    this._clearFallbackTimer();
    this._stopActiveAudio();
    if (this.synth) {
      try {
        this.synth.cancel();
      } catch {
        // ignore
      }
    }
  }

  _stopActiveAudio() {
    if (this._audioRaf) {
      cancelAnimationFrame(this._audioRaf);
      this._audioRaf = null;
    }
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.src = '';
      } catch {
        // ignore
      }
      this.activeAudio = null;
    }
  }

  _clearFallbackTimer() {
    if (this._fallbackTimer) {
      clearInterval(this._fallbackTimer);
      this._fallbackTimer = null;
    }
  }

  wait(ms, token) {
    return new Promise((resolve) => {
      const id = setTimeout(() => {
        resolve(token === this.activeToken);
      }, ms);
      const check = setInterval(() => {
        if (token !== this.activeToken) {
          clearTimeout(id);
          clearInterval(check);
          resolve(false);
        }
      }, 60);
      setTimeout(() => clearInterval(check), ms + 80);
    });
  }

  async _getPackBuffer(group) {
    if (!this.packCache.has(group)) {
      const p = fetch(`./audio/${group}.pack`)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .catch(() => null);
      this.packCache.set(group, p);
    }
    return this.packCache.get(group);
  }

  async _resolveAudioSrc(audioKey) {
    if (this.manifest?.packed && this.manifest?.clips?.[audioKey]) {
      if (this.clipUrlCache.has(audioKey)) {
        return this.clipUrlCache.get(audioKey);
      }
      const [group, offset, length] = this.manifest.clips[audioKey];
      const buf = await this._getPackBuffer(group);
      if (!buf || offset + length > buf.byteLength) return null;
      const blob = new Blob([buf.slice(offset, offset + length)], { type: 'audio/mpeg' });
      const url = URL.createObjectURL(blob);
      this.clipUrlCache.set(audioKey, url);
      return url;
    }
    return `./audio/${audioKey}.mp3`;
  }

  /**
   * Plays a pre-generated Neural TTS MP3 clip (packed or standalone) with exact word-boundary sync.
   * Returns: 'ok' | 'cancelled' | 'missing'
   */
  async _playNeuralClip(audioKey, displayText, { rate = 1.0, token, onWordIndex = null }) {
    if (token !== this.activeToken) return 'cancelled';
    const src = await this._resolveAudioSrc(audioKey);
    if (!src) return 'missing';
    if (token !== this.activeToken) return 'cancelled';

    return new Promise((resolve) => {
      if (token !== this.activeToken) {
        resolve('cancelled');
        return;
      }

      const audio = new Audio(src);
      audio.preload = 'auto';
      const clampedRate = Math.max(0.5, Math.min(1.8, Number(rate) || 1.0));
      audio.playbackRate = clampedRate;
      if ('preservesPitch' in audio) audio.preservesPitch = true;
      if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = true;
      if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;

      this._stopActiveAudio();
      this.activeAudio = audio;

      const rawTimings = this.manifest?.timings?.[audioKey] || null;
      const aligned = rawTimings ? alignTimingsToDisplayWords(displayText, rawTimings) : [];
      const words = displayText.split(/\s+/).filter(Boolean);

      let finished = false;
      let lastWordIdx = -1;

      const cleanup = (status) => {
        if (finished) return;
        finished = true;
        if (this._audioRaf) {
          cancelAnimationFrame(this._audioRaf);
          this._audioRaf = null;
        }
        if (this.activeAudio === audio) {
          this.activeAudio = null;
        }
        this.isSpeaking = false;
        if (onWordIndex) onWordIndex(-1);
        resolve(status);
      };

      const syncLoop = () => {
        if (finished || token !== this.activeToken) {
          cleanup('cancelled');
          return;
        }
        if (onWordIndex && !audio.paused) {
          const curMs = audio.currentTime * 1000;
          let matched = 0;
          if (aligned.length > 0) {
            for (let i = 0; i < aligned.length; i++) {
              if (curMs >= aligned[i].ms - 35) matched = aligned[i].wordIdx;
              else break;
            }
          } else if (audio.duration > 0 && words.length > 0) {
            matched = Math.min(words.length - 1, Math.floor((audio.currentTime / audio.duration) * words.length));
          }
          if (matched !== lastWordIdx) {
            lastWordIdx = matched;
            onWordIndex(matched);
          }
        }
        this._audioRaf = requestAnimationFrame(syncLoop);
      };

      audio.onplaying = () => {
        if (token !== this.activeToken) {
          try { audio.pause(); } catch {}
          cleanup('cancelled');
          return;
        }
        this.isSpeaking = true;
        audio.playbackRate = clampedRate;
        if (onWordIndex) syncLoop();
      };

      audio.onended = () => cleanup(token === this.activeToken ? 'ok' : 'cancelled');
      audio.onerror = () => cleanup('missing');

      audio.play().catch(() => {
        cleanup('missing');
      });
    });
  }

  /**
   * Speaks a single utterance using Neural Audio if available (and enabled),
   * or falls back cleanly to Web Speech API.
   */
  async speak(
    text,
    {
      langKind = 'us',
      rate = 1.0,
      voiceURI = '',
      token = null,
      onWordIndex = null,
      audioKey = null,
      useNeural = true,
    } = {}
  ) {
    if (!text) return false;
    const runToken = token !== null ? token : ++this.activeToken;
    if (token === null) {
      this._stopActiveAudio();
      if (this.synth) {
        try { this.synth.cancel(); } catch {}
      }
    }

    await this._manifestReady;

    if (useNeural && audioKey && this.hasNeuralAudio) {
      const status = await this._playNeuralClip(audioKey, text, {
        rate,
        token: runToken,
        onWordIndex,
      });
      if (status === 'ok') return true;
      if (status === 'cancelled') return false;
      // If 'missing', fall through to Web Speech API below
    }

    return this._speakBrowserTTS(text, {
      langKind,
      rate,
      voiceURI,
      token: runToken,
      onWordIndex,
    });
  }

  _speakBrowserTTS(text, { langKind = 'us', rate = 1.0, voiceURI = '', token, onWordIndex = null }) {
    if (!this.synth) return Promise.resolve(false);
    return new Promise((resolve) => {
      if (token !== this.activeToken) {
        resolve(false);
        return;
      }

      const utter = new SpeechSynthesisUtterance(text);
      const voice = this.pickVoice(langKind, voiceURI);
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang;
      } else {
        utter.lang = langKind === 'uk' ? 'en-GB' : langKind === 'ja' ? 'ja-JP' : 'en-US';
      }
      utter.rate = Math.max(0.5, Math.min(1.8, Number(rate) || 1.0));
      utter.pitch = 1.0;

      const words = text.split(/\s+/).filter(Boolean);
      const wordStarts = [];
      let searchPos = 0;
      for (const w of words) {
        const idx = text.indexOf(w, searchPos);
        wordStarts.push(idx === -1 ? searchPos : idx);
        searchPos = (idx === -1 ? searchPos : idx) + w.length;
      }

      let gotNativeBoundary = false;
      let finished = false;

      const finish = (ok) => {
        if (finished) return;
        finished = true;
        this._clearFallbackTimer();
        this.isSpeaking = false;
        if (onWordIndex) onWordIndex(-1);
        resolve(ok && token === this.activeToken);
      };

      utter.onstart = () => {
        if (token !== this.activeToken) {
          finish(false);
          return;
        }
        this.isSpeaking = true;
        if (onWordIndex && words.length > 0) {
          onWordIndex(0);
          const estTotalMs = Math.max(800, (text.length * 62) / utter.rate);
          const stepMs = Math.max(120, estTotalMs / words.length);
          let curWord = 0;
          this._clearFallbackTimer();
          this._fallbackTimer = setInterval(() => {
            if (gotNativeBoundary || token !== this.activeToken) {
              this._clearFallbackTimer();
              return;
            }
            curWord += 1;
            if (curWord < words.length) onWordIndex(curWord);
            else this._clearFallbackTimer();
          }, stepMs);
        }
      };

      utter.onboundary = (ev) => {
        if (token !== this.activeToken) return;
        if (onWordIndex && typeof ev.charIndex === 'number') {
          gotNativeBoundary = true;
          this._clearFallbackTimer();
          let matched = 0;
          for (let i = 0; i < wordStarts.length; i++) {
            if (ev.charIndex >= wordStarts[i]) matched = i;
            else break;
          }
          onWordIndex(matched);
        }
      };

      utter.onend = () => finish(true);
      utter.onerror = () => finish(false);

      if (this.synth.paused) {
        try { this.synth.resume(); } catch {}
      }
      try {
        this.synth.speak(utter);
      } catch {
        finish(false);
      }
    });
  }

  newSequenceToken() {
    this.stop();
    return this.activeToken;
  }

  isTokenActive(token) {
    return token === this.activeToken;
  }
}

export function buildAudioKey(chunk, accent, kind) {
  if (!chunk || chunk.isCustom) return null;
  const pad = String(chunk.id).padStart(3, '0');
  if (kind === 'ja') return `ja/${pad}`;
  const dir = accent === 'uk' ? 'uk' : 'us';
  if (kind === 'chunk') return `${dir}/${pad}_chunk`;
  if (kind === 'sentence') return `${dir}/${pad}_sentence`;
  if (kind === 'alt') return `${dir}/${pad}_alt`;
  return null;
}

export const speechEngine = new SpeechEngine();
