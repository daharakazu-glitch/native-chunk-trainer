// Microphone Shadowing Recorder, Live Waveform Visualizer, and Speech Recognition Check

class ShadowRecorder {
  constructor() {
    this.mediaRecorder = null;
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.rafId = null;
    this.chunks = [];
    this.isRecording = false;
    this.recordings = new Map(); // chunkId -> { url, blob, durationSec, recordedAt }
    this.activeAudio = null;
    this.recognition = null;
    this.isRecognizing = false;
  }

  isRecordingSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }

  isRecognitionSupported() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  getRecording(chunkId) {
    return this.recordings.get(chunkId) || null;
  }

  async startRecording(chunkId, canvasEl = null, onStop = null) {
    if (!this.isRecordingSupported()) {
      throw new Error('このブラウザはマイク録音に対応していません。');
    }
    this.stopPlayback();
    if (this.isRecording) {
      await this.stopRecording();
    }

    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];

    const mimeTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', ''];
    let chosenMime = '';
    for (const mt of mimeTypes) {
      if (!mt || MediaRecorder.isTypeSupported(mt)) {
        chosenMime = mt;
        break;
      }
    }

    this.mediaRecorder = chosenMime
      ? new MediaRecorder(this.stream, { mimeType: chosenMime })
      : new MediaRecorder(this.stream);

    const startedAt = Date.now();

    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };

    this.mediaRecorder.onstop = () => {
      const durationSec = Math.max(0.5, (Date.now() - startedAt) / 1000);
      const blob = new Blob(this.chunks, { type: this.mediaRecorder?.mimeType || 'audio/webm' });
      const prev = this.recordings.get(chunkId);
      if (prev && prev.url) URL.revokeObjectURL(prev.url);
      const url = URL.createObjectURL(blob);
      const rec = { url, blob, durationSec, recordedAt: new Date().toISOString() };
      this.recordings.set(chunkId, rec);
      this._cleanupStream();
      this.isRecording = false;
      if (onStop) onStop(rec);
    };

    this.isRecording = true;
    this.mediaRecorder.start();

    if (canvasEl) {
      this._startWaveform(canvasEl);
    }
  }

  stopRecording() {
    return new Promise((resolve) => {
      if (!this.isRecording || !this.mediaRecorder) {
        this._cleanupStream();
        this.isRecording = false;
        resolve();
        return;
      }
      const prevOnStop = this.mediaRecorder.onstop;
      this.mediaRecorder.onstop = (ev) => {
        if (prevOnStop) prevOnStop(ev);
        resolve();
      };
      try {
        if (this.mediaRecorder.state !== 'inactive') {
          this.mediaRecorder.stop();
        } else {
          resolve();
        }
      } catch {
        this._cleanupStream();
        this.isRecording = false;
        resolve();
      }
    });
  }

  _startWaveform(canvasEl) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;
      source.connect(this.analyser);

      const bufferLen = this.analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLen);
      const ctx = canvasEl.getContext('2d');

      const draw = () => {
        if (!this.isRecording || !this.analyser) return;
        this.rafId = requestAnimationFrame(draw);
        this.analyser.getByteFrequencyData(dataArray);

        const { width, height } = canvasEl;
        ctx.clearRect(0, 0, width, height);

        const bars = 28;
        const step = Math.max(1, Math.floor(bufferLen / bars));
        const barW = Math.max(3, (width - (bars - 1) * 4) / bars);
        const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2563eb';

        for (let i = 0; i < bars; i++) {
          const val = dataArray[i * step] / 255;
          const barH = Math.max(4, val * (height - 8));
          const x = i * (barW + 4);
          const y = (height - barH) / 2;
          ctx.fillStyle = accent;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, barW, barH, 3);
          } else {
            ctx.rect(x, y, barW, barH);
          }
          ctx.fill();
        }
      };
      draw();
    } catch {
      // Waveform optional
    }
  }

  _cleanupStream() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
      this.analyser = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }

  playRecording(chunkId) {
    const rec = this.recordings.get(chunkId);
    if (!rec) return Promise.resolve(false);
    this.stopPlayback();
    return new Promise((resolve) => {
      const audio = new Audio(rec.url);
      this.activeAudio = audio;
      audio.onended = () => {
        this.activeAudio = null;
        resolve(true);
      };
      audio.onerror = () => {
        this.activeAudio = null;
        resolve(false);
      };
      audio.play().catch(() => resolve(false));
    });
  }

  stopPlayback() {
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch {
        // ignore
      }
      this.activeAudio = null;
    }
  }

  /**
   * Speech Recognition pronunciation/recall check
   */
  startRecognition({ accent = 'us', onInterim = null, onResult = null, onError = null, onEnd = null } = {}) {
    if (!this.isRecognitionSupported()) {
      if (onError) onError('このブラウザは音声認識（発音チェック）に対応していません。Chrome / Edge / Safari でお試しください。');
      return;
    }
    this.stopRecognition();
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRec();
    rec.lang = accent === 'uk' ? 'en-GB' : 'en-US';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    let finalTranscript = '';
    this.recognition = rec;
    this.isRecognizing = true;

    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) {
          finalTranscript += res[0].transcript + ' ';
        } else {
          interim += res[0].transcript;
        }
      }
      if (onInterim) onInterim((finalTranscript + interim).trim());
    };

    rec.onerror = (ev) => {
      this.isRecognizing = false;
      const msgMap = {
        'not-allowed': 'マイクへのアクセスが許可されていません。ブラウザの設定を確認してください。',
        'no-speech': '音声が検出されませんでした。もう少しはっきり話してみてください。',
        network: '音声認識にはインターネット接続が必要な場合があります。',
      };
      if (onError) onError(msgMap[ev.error] || `音声認識エラー: ${ev.error}`);
    };

    rec.onend = () => {
      this.isRecognizing = false;
      if (finalTranscript.trim() && onResult) {
        onResult(finalTranscript.trim());
      }
      if (onEnd) onEnd(finalTranscript.trim());
    };

    try {
      rec.start();
    } catch (err) {
      this.isRecognizing = false;
      if (onError) onError(err.message);
    }
  }

  stopRecognition() {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    this.isRecognizing = false;
  }
}

export function scoreTranscriptMatch(targetText, spokenText) {
  const normalize = (s) =>
    s
      .toLowerCase()
      .replace(/['’]s\b/g, ' is')
      .replace(/['’]m\b/g, ' am')
      .replace(/['’]re\b/g, ' are')
      .replace(/['’]ve\b/g, ' have')
      .replace(/['’]ll\b/g, ' will')
      .replace(/n['’]t\b/g, ' not')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

  const targetWords = targetText.split(/\s+/).filter(Boolean);
  const spokenSet = new Set(normalize(spokenText));

  let matchedCount = 0;
  const wordStates = targetWords.map((raw) => {
    const tokens = normalize(raw);
    const ok = tokens.length > 0 && tokens.every((t) => spokenSet.has(t));
    if (ok) matchedCount += 1;
    return { word: raw, matched: ok };
  });

  const score = targetWords.length ? Math.round((matchedCount / targetWords.length) * 100) : 0;
  return { score, wordStates };
}

export const shadowRecorder = new ShadowRecorder();
