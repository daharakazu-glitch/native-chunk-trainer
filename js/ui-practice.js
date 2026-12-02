import { CATEGORIES, REGION_LABELS, LEVEL_LABELS, getCategoryMeta } from './data/index.js';
import { storage } from './storage.js';
import { speechEngine, buildAudioKey } from './speech.js';
import { shadowRecorder, scoreTranscriptMatch } from './recorder.js';

const MODE_HINTS = {
  eigomimi:
    '👂 英語耳フロー：「日本語 → 考えるポーズ → 英語(標準) → 英語(ゆっくり) → 英語(標準)」の順で自動再生します（設定⚙からステップ調整OK）。',
  shadowing:
    '🎙️ シャドウイング：同じ表現の重複を防ぐため「例文のみ」をループ再生します（上部の切替で「チャンク」単体も選択可）。同時録音して A/B 比較も可能です！',
  flash:
    '⚡ 瞬間英作文：日本語を見て英語をパッと言ってみましょう。英語を隠した状態から「表示」や「音声認識チェック」で答え合わせできます。',
  playlist:
    '🔁 聞き流し連続：現在のデッキをハンズフリーで次々と自動再生します。通勤や家事中のインプットに最適です。',
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderWordSpans(text, prefix) {
  const words = text.split(/\s+/).filter(Boolean);
  return words
    .map((w, idx) => `<span class="word" data-widx="${prefix}-${idx}">${escapeHtml(w)}</span>`)
    .join(' ');
}

function formatDateShort(iso) {
  if (!iso) return '未練習';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export class PracticeStudioUI {
  constructor({ getAllChunks, showToast }) {
    this.getAllChunks = getAllChunks;
    this.showToast = showToast;

    this.mode = 'eigomimi'; // 'eigomimi' | 'shadowing' | 'flash' | 'playlist'
    this.deckFilter = 'all';
    this.customDeckIds = null; // when launched from Library filtered results
    this.shuffled = false;
    this.deck = [];
    this.index = 0;
    this.isPlayingSequence = false;
    this.enHidden = false;

    this._bindElements();
    this._populateDeckCategories();
    this._bindEvents();
    this.rebuildDeck(false);
    this.render();
  }

  _bindElements() {
    this.els = {
      modePills: document.querySelectorAll('.mode-pill'),
      deckSelect: document.getElementById('practice-deck-select'),
      deckCategories: document.getElementById('practice-deck-categories'),
      btnShuffle: document.getElementById('btn-shuffle'),
      modeHintText: document.getElementById('mode-hint-text'),
      statusDot: document.getElementById('status-dot'),
      statusLabel: document.getElementById('flow-status-label'),
      deckCounter: document.getElementById('deck-counter'),
      badges: document.getElementById('practice-badges'),
      btnFav: document.getElementById('btn-practice-fav'),
      statusSegBtns: document.querySelectorAll('.status-seg-btn'),
      jaChunk: document.getElementById('practice-ja'),
      jaSentence: document.getElementById('practice-sentence-ja'),
      targetBtns: document.querySelectorAll('.mini-pill[data-target]'),
      btnToggleEn: document.getElementById('btn-toggle-en-visibility'),
      enContent: document.getElementById('practice-en-content'),
      enChunkText: document.getElementById('practice-chunk-text'),
      enSentenceText: document.getElementById('practice-sentence-text'),
      btnRevealEn: document.getElementById('btn-reveal-en'),
      usukBox: document.getElementById('practice-usuk-box'),
      usAlt: document.getElementById('practice-us-alt'),
      ukAlt: document.getElementById('practice-uk-alt'),
      btnPlayUsAlt: document.getElementById('btn-play-us-alt'),
      btnPlayUkAlt: document.getElementById('btn-play-uk-alt'),
      phonetic: document.getElementById('practice-phonetic'),
      nuance: document.getElementById('practice-nuance'),
      quizGradeBar: document.getElementById('quiz-grade-bar'),
      gradeBtns: document.querySelectorAll('.grade-btn'),
      btnPrev: document.getElementById('btn-prev'),
      btnPlayMain: document.getElementById('btn-play-main'),
      btnPlayIcon: document.getElementById('btn-play-icon'),
      btnPlayLabel: document.getElementById('btn-play-label'),
      btnNext: document.getElementById('btn-next'),
      btnPlaySlow: document.getElementById('btn-play-slow'),
      btnCompareUs: document.getElementById('btn-compare-us'),
      btnCompareUk: document.getElementById('btn-compare-uk'),
      speedSlider: document.getElementById('speed-slider'),
      speedValue: document.getElementById('speed-value'),
      recStatusBadge: document.getElementById('rec-status-badge'),
      waveformCanvas: document.getElementById('waveform-canvas'),
      waveformPlaceholder: document.getElementById('waveform-placeholder'),
      btnRecordToggle: document.getElementById('btn-record-toggle'),
      btnRecordLabel: document.getElementById('btn-record-label'),
      btnPlayMine: document.getElementById('btn-play-mine'),
      btnAbCompare: document.getElementById('btn-ab-compare'),
      chkAutoRecord: document.getElementById('chk-auto-record'),
      shadowRepeatSelect: document.getElementById('shadow-repeat-select'),
      recogScoreBadge: document.getElementById('recog-score-badge'),
      btnSpeechCheck: document.getElementById('btn-speech-check'),
      recogResult: document.getElementById('recog-result'),
      recogWords: document.getElementById('recog-words'),
      recogHeard: document.getElementById('recog-heard'),
      statPlays: document.getElementById('chunk-stat-plays'),
      statShadows: document.getElementById('chunk-stat-shadows'),
      statLast: document.getElementById('chunk-stat-last'),
    };
  }

  _populateDeckCategories() {
    this.els.deckCategories.innerHTML = CATEGORIES.map(
      (c) => `<option value="cat:${c.id}">${c.icon} ${c.label}</option>`
    ).join('');
  }

  _bindEvents() {
    this.els.modePills.forEach((btn) => {
      btn.addEventListener('click', () => this.setMode(btn.dataset.mode));
    });

    this.els.deckSelect.addEventListener('change', () => {
      this.customDeckIds = null;
      this.deckFilter = this.els.deckSelect.value;
      this.stopAll();
      this.rebuildDeck(true);
      this.render();
    });

    this.els.btnShuffle.addEventListener('click', () => {
      this.shuffled = !this.shuffled;
      this.els.btnShuffle.setAttribute('aria-pressed', String(this.shuffled));
      this.stopAll();
      this.rebuildDeck(true);
      this.render();
      this.showToast(this.shuffled ? 'シャッフルONにしました' : '標準順に戻しました');
    });

    this.els.btnFav.addEventListener('click', () => {
      const chunk = this.getCurrentChunk();
      if (!chunk) return;
      const fav = storage.toggleFavorite(chunk.id);
      this.showToast(fav ? 'お気に入りに追加しました' : 'お気に入りを解除しました');
      this.render();
    });

    this.els.statusSegBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const chunk = this.getCurrentChunk();
        if (!chunk) return;
        storage.setChunkStatus(chunk.id, btn.dataset.status);
        this.render();
      });
    });

    this.els.targetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mode === 'shadowing') {
          if (btn.dataset.target === 'both') return;
          storage.updateSettings({ shadowSpeakTarget: btn.dataset.target });
        } else {
          storage.updateSettings({ speakTarget: btn.dataset.target });
        }
        this.renderTargetPills();
      });
    });

    this.els.btnToggleEn.addEventListener('click', () => this.toggleEnglishVisibility());
    this.els.btnRevealEn.addEventListener('click', () => this.setEnglishHidden(false));

    this.els.btnPlayUsAlt.addEventListener('click', () => {
      const chunk = this.getCurrentChunk();
      if (chunk?.usAlt) this.playSingleText(chunk.usAlt, 'us', storage.getSettings().rate, chunk, buildAudioKey(chunk, 'us', 'alt'));
    });
    this.els.btnPlayUkAlt.addEventListener('click', () => {
      const chunk = this.getCurrentChunk();
      if (chunk?.ukAlt) this.playSingleText(chunk.ukAlt, 'uk', storage.getSettings().rate, chunk, buildAudioKey(chunk, 'uk', 'alt'));
    });

    this.els.btnPrev.addEventListener('click', () => this.step(-1));
    this.els.btnNext.addEventListener('click', () => this.step(1));
    this.els.btnPlayMain.addEventListener('click', () => this.togglePlayMain());
    this.els.btnPlaySlow.addEventListener('click', () => this.playQuickSlow());
    this.els.btnCompareUs.addEventListener('click', () => this.playQuickAccent('us'));
    this.els.btnCompareUk.addEventListener('click', () => this.playQuickAccent('uk'));

    this.els.speedSlider.addEventListener('input', () => {
      const v = Number(this.els.speedSlider.value);
      this.els.speedValue.textContent = `${v.toFixed(2)}x`;
      storage.updateSettings({ rate: v });
    });

    this.els.gradeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const chunk = this.getCurrentChunk();
        if (!chunk) return;
        const grade = btn.dataset.grade;
        const accent = speechEngine.resolveAccent(storage.getSettings().accent);
        storage.recordQuizResult(chunk, grade, accent);
        if (grade === 'again') {
          this.setEnglishHidden(false);
          this.playQuickAccent(accent);
        } else {
          this.step(1);
          if (this.mode === 'flash') this.setEnglishHidden(true);
        }
      });
    });

    // Recorder
    this.els.btnRecordToggle.addEventListener('click', () => this.toggleRecording());
    this.els.btnPlayMine.addEventListener('click', () => this.playMyRecording());
    this.els.btnAbCompare.addEventListener('click', () => this.playABComparison());

    this.els.chkAutoRecord.addEventListener('change', () => {
      storage.updateSettings({ autoRecordOnShadow: this.els.chkAutoRecord.checked });
    });

    this.els.shadowRepeatSelect.addEventListener('change', () => {
      storage.updateSettings({ shadowRepeatCount: Number(this.els.shadowRepeatSelect.value) });
    });

    // Speech Recognition Check
    this.els.btnSpeechCheck.addEventListener('click', () => this.toggleSpeechRecognition());
  }

  getCurrentChunk() {
    return this.deck[this.index] || null;
  }

  setMode(mode) {
    this.stopAll();
    this.mode = mode;
    this.els.modePills.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    this.enHidden = mode === 'flash' || (mode === 'eigomimi' && storage.getSettings().hideEnglishBeforeReveal);
    this.render();
  }

  openChunkById(chunkId, deckIds = null) {
    this.stopAll();
    if (Array.isArray(deckIds) && deckIds.length > 0) {
      this.customDeckIds = deckIds;
    } else {
      this.customDeckIds = null;
      this.deckFilter = 'all';
      this.els.deckSelect.value = 'all';
    }
    this.rebuildDeck(false);
    const foundIdx = this.deck.findIndex((c) => c.id === chunkId);
    this.index = foundIdx >= 0 ? foundIdx : 0;
    this.render();
  }

  openCategoryDeck(categoryId) {
    this.stopAll();
    this.customDeckIds = null;
    this.deckFilter = `cat:${categoryId}`;
    this.els.deckSelect.value = this.deckFilter;
    this.rebuildDeck(true);
    this.render();
  }

  openFilteredDeck(chunks) {
    this.stopAll();
    this.customDeckIds = chunks.map((c) => c.id);
    this.rebuildDeck(true);
    this.render();
  }

  rebuildDeck(resetIndex = false) {
    const all = this.getAllChunks();
    let list = [];
    if (this.customDeckIds) {
      const idSet = new Set(this.customDeckIds);
      list = all.filter((c) => idSet.has(c.id));
    } else if (this.deckFilter === 'all') {
      list = [...all];
    } else if (this.deckFilter === 'unmastered') {
      list = all.filter((c) => storage.getChunkProgress(c.id).status !== 'mastered');
    } else if (this.deckFilter === 'learning') {
      list = all.filter((c) => storage.getChunkProgress(c.id).status === 'learning');
    } else if (this.deckFilter === 'favorites') {
      list = all.filter((c) => storage.getChunkProgress(c.id).favorite);
    } else if (this.deckFilter.startsWith('region:')) {
      const reg = this.deckFilter.split(':')[1];
      list = all.filter((c) => c.region === reg);
    } else if (this.deckFilter.startsWith('cat:')) {
      const cat = this.deckFilter.split(':')[1];
      list = all.filter((c) => c.category === cat);
    } else {
      list = [...all];
    }

    if (list.length === 0) {
      list = [...all];
      if (this.deckFilter !== 'all') {
        this.showToast('条件に一致するチャンクが0件のため、全チャンクを表示します');
        this.deckFilter = 'all';
        this.els.deckSelect.value = 'all';
      }
    }

    if (this.shuffled) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    }

    this.deck = list;
    if (resetIndex || this.index >= this.deck.length) {
      this.index = 0;
    }
  }

  step(delta) {
    this.stopAll();
    if (!this.deck.length) return;
    this.index = (this.index + delta + this.deck.length) % this.deck.length;
    if (this.mode === 'flash') this.enHidden = true;
    this.clearRecognitionUI();
    this.render();
  }

  toggleEnglishVisibility() {
    this.setEnglishHidden(!this.enHidden);
  }

  setEnglishHidden(hidden) {
    this.enHidden = hidden;
    this.els.enContent.classList.toggle('hidden', hidden);
    this.els.btnRevealEn.classList.toggle('hidden', !hidden);
    this.els.btnToggleEn.textContent = hidden ? '👁️ 英語を表示' : '🙈 英語を隠す';
  }

  toggleMasteredShortcut() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    const cur = storage.getChunkProgress(chunk.id).status;
    const next = cur === 'mastered' ? 'learning' : 'mastered';
    storage.setChunkStatus(chunk.id, next);
    this.showToast(next === 'mastered' ? '「習得済」にしました！' : '「練習中」に戻しました');
    this.render();
  }

  setStatus(text, dotState = '') {
    this.els.statusLabel.textContent = text;
    this.els.statusDot.className = 'status-dot' + (dotState ? ` ${dotState}` : '');
  }

  setPlayingButtonState(playing) {
    this.isPlayingSequence = playing;
    this.els.btnPlayMain.classList.toggle('is-playing', playing);
    this.els.btnPlayIcon.textContent = playing ? '⏹' : '▶';
    if (playing) {
      this.els.btnPlayLabel.textContent = '停止 (Space)';
    } else {
      const labels = {
        eigomimi: '英語耳フロー再生',
        shadowing: 'シャドウイング再生',
        flash: '問題スタート',
        playlist: '聞き流しスタート',
      };
      this.els.btnPlayLabel.textContent = labels[this.mode] || '再生スタート';
    }
  }

  stopAll() {
    speechEngine.stop();
    shadowRecorder.stopPlayback();
    shadowRecorder.stopRecognition();
    this.clearWordHighlights();
    this.setPlayingButtonState(false);
    this.setStatus('待機中 — 再生ボタン（または Space）でスタート');
  }

  clearWordHighlights() {
    this.els.enContent.querySelectorAll('.word.active').forEach((el) => el.classList.remove('active'));
  }

  highlightWord(prefix, idx) {
    this.clearWordHighlights();
    if (idx < 0) return;
    const el = this.els.enContent.querySelector(`[data-widx="${prefix}-${idx}"]`);
    if (el) el.classList.add('active');
  }

  getEffectiveSpeakTarget() {
    const settings = storage.getSettings();
    if (this.mode === 'shadowing') {
      return settings.shadowSpeakTarget === 'chunk' ? 'chunk' : 'sentence';
    }
    return settings.speakTarget || 'both';
  }

  getSpeakItems(chunk) {
    const target = this.getEffectiveSpeakTarget();
    if (target === 'chunk') return [{ prefix: 'c', kind: 'chunk', text: chunk.chunk }];
    if (target === 'sentence') return [{ prefix: 's', kind: 'sentence', text: chunk.sentence }];
    return [
      { prefix: 'c', kind: 'chunk', text: chunk.chunk },
      { prefix: 's', kind: 'sentence', text: chunk.sentence },
    ];
  }

  async speakEnglishChunk(chunk, accent, rate, token) {
    const settings = storage.getSettings();
    const voiceURI = accent === 'uk' ? settings.ukVoiceURI : settings.usVoiceURI;
    const useNeural = settings.audioEngine !== 'browser';
    const items = this.getSpeakItems(chunk);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const ok = await speechEngine.speak(item.text, {
        langKind: accent,
        rate,
        voiceURI,
        token,
        audioKey: buildAudioKey(chunk, accent, item.kind),
        useNeural,
        onWordIndex: (widx) => this.highlightWord(item.prefix, widx),
      });
      if (!ok) return false;
      if (i < items.length - 1) {
        const keep = await speechEngine.wait(320, token);
        if (!keep) return false;
      }
    }
    return true;
  }

  async playSingleText(text, accent, rate, chunkForStat = null, audioKey = null) {
    const token = speechEngine.newSequenceToken();
    const settings = storage.getSettings();
    const voiceURI = accent === 'uk' ? settings.ukVoiceURI : settings.usVoiceURI;
    const useNeural = settings.audioEngine !== 'browser';
    const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';
    this.setStatus(`${flag} 再生中 (${rate.toFixed(2)}x)...`, 'playing');
    const ok = await speechEngine.speak(text, { langKind: accent, rate, voiceURI, token, audioKey, useNeural });
    if (ok && chunkForStat) {
      storage.recordPlay(chunkForStat, accent, 4);
      this.renderChunkStats();
    }
    if (speechEngine.isTokenActive(token)) {
      this.setStatus('再生完了');
    }
  }

  async playQuickAccent(accent) {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    this.setEnglishHidden(false);
    const token = speechEngine.newSequenceToken();
    const rate = storage.getSettings().rate;
    const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';
    this.setStatus(`${flag} 標準再生 (${rate.toFixed(2)}x)...`, 'playing');
    const ok = await this.speakEnglishChunk(chunk, accent, rate, token);
    if (ok) {
      storage.recordPlay(chunk, accent, 5);
      this.renderChunkStats();
      this.setStatus(`${flag} 再生完了`);
    }
  }

  async playQuickSlow() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    this.setEnglishHidden(false);
    const token = speechEngine.newSequenceToken();
    const settings = storage.getSettings();
    const accent = speechEngine.resolveAccent(settings.accent);
    const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';
    this.setStatus(`🐢 ${flag} ゆっくり再生 (${settings.slowRate.toFixed(2)}x)...`, 'playing');
    const ok = await this.speakEnglishChunk(chunk, accent, settings.slowRate, token);
    if (ok) {
      storage.recordPlay(chunk, accent, 6);
      this.renderChunkStats();
      this.setStatus('ゆっくり再生完了');
    }
  }

  async togglePlayMain() {
    if (this.isPlayingSequence) {
      this.stopAll();
      return;
    }
    if (!speechEngine.isSupported()) {
      this.showToast('お使いのブラウザは音声合成に対応していません');
      return;
    }

    if (this.mode === 'eigomimi') {
      await this.runEigoMimiLoop();
    } else if (this.mode === 'shadowing') {
      await this.runShadowingSession();
    } else if (this.mode === 'flash') {
      await this.runFlashPrompt();
    } else if (this.mode === 'playlist') {
      await this.runPlaylistLoop();
    }
  }

  async runEigoMimiLoop() {
    const token = speechEngine.newSequenceToken();
    this.setPlayingButtonState(true);

    while (speechEngine.isTokenActive(token)) {
      const chunk = this.getCurrentChunk();
      if (!chunk) break;
      const settings = storage.getSettings();
      const steps = settings.eigoMimiSteps;
      const accent = speechEngine.resolveAccent(settings.accent);
      const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';

      // Step 1: Japanese
      if (steps.ja) {
        if (settings.hideEnglishBeforeReveal) this.setEnglishHidden(true);
        this.setStatus('🇯🇵 日本語を聞いています...', 'playing');
        const ok = await speechEngine.speak(chunk.ja, {
          langKind: 'ja',
          rate: 1.05,
          voiceURI: settings.jaVoiceURI,
          token,
          audioKey: buildAudioKey(chunk, 'ja', 'ja'),
          useNeural: settings.audioEngine !== 'browser',
        });
        if (!ok) break;
      }

      // Step 2: Thinking Pause
      if (steps.pauseSec > 0) {
        this.setStatus(`⏳ 英語で言ってみよう (${steps.pauseSec.toFixed(1)}秒)...`, 'paused-wait');
        const ok = await speechEngine.wait(steps.pauseSec * 1000, token);
        if (!ok) break;
      }

      this.setEnglishHidden(false);

      // Step 3: English Normal
      if (steps.normal1) {
        this.setStatus(`${flag} 英語（標準 ${settings.rate.toFixed(2)}x）`, 'playing');
        const ok = await this.speakEnglishChunk(chunk, accent, settings.rate, token);
        if (!ok) break;
        if (!(await speechEngine.wait(550, token))) break;
      }

      // Step 4: English Slow
      if (steps.slow) {
        this.setStatus(`🐢 ${flag} 英語（ゆっくり ${settings.slowRate.toFixed(2)}x）`, 'playing');
        const ok = await this.speakEnglishChunk(chunk, accent, settings.slowRate, token);
        if (!ok) break;
        if (!(await speechEngine.wait(550, token))) break;
      }

      // Step 5: English Normal Final
      if (steps.normal2) {
        this.setStatus(`✨ ${flag} 英語（仕上げ ${settings.rate.toFixed(2)}x）`, 'playing');
        const ok = await this.speakEnglishChunk(chunk, accent, settings.rate, token);
        if (!ok) break;
      }

      storage.recordPlay(chunk, accent, 10);
      this.renderChunkStats();

      if (!settings.autoAdvance) {
        break;
      }

      this.setStatus('次のチャンクへ進みます...', 'paused-wait');
      if (!(await speechEngine.wait(900, token))) break;
      this.index = (this.index + 1) % this.deck.length;
      this.render();
    }

    if (speechEngine.isTokenActive(token)) {
      this.setPlayingButtonState(false);
      this.setStatus('英語耳フロー完了！');
    }
  }

  async runShadowingSession() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    const token = speechEngine.newSequenceToken();
    const settings = storage.getSettings();
    const repeats = settings.shadowRepeatCount || 3;
    const accent = speechEngine.resolveAccent(settings.accent);
    const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';

    this.setEnglishHidden(false);
    this.setPlayingButtonState(true);

    let autoRecorded = false;
    if (settings.autoRecordOnShadow && shadowRecorder.isRecordingSupported()) {
      try {
        await this.startRecordingInternal(chunk);
        autoRecorded = true;
      } catch (err) {
        this.showToast(`自動録音スキップ: ${err.message}`);
      }
    }

    for (let i = 1; i <= repeats; i++) {
      if (!speechEngine.isTokenActive(token)) break;
      this.setStatus(`🎙️ シャドウイング ${i}/${repeats}回目 (${flag} ${settings.rate.toFixed(2)}x)`, 'playing');
      const ok = await this.speakEnglishChunk(chunk, accent, settings.rate, token);
      if (!ok) break;
      if (i < repeats) {
        this.setStatus(`💬 続けて声に出してみよう (${i}/${repeats})...`, 'paused-wait');
        if (!(await speechEngine.wait(900, token))) break;
      }
    }

    if (autoRecorded && shadowRecorder.isRecording) {
      await speechEngine.wait(700, token);
      await this.stopRecordingInternal(chunk);
    }

    if (speechEngine.isTokenActive(token)) {
      storage.recordPlay(chunk, accent, repeats * 4);
      this.renderChunkStats();
      this.setPlayingButtonState(false);
      this.setStatus('シャドウイング完了！A/B比較で聞き比べてみましょう');
    }
  }

  async runFlashPrompt() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    const token = speechEngine.newSequenceToken();
    const settings = storage.getSettings();
    const accent = speechEngine.resolveAccent(settings.accent);

    this.setPlayingButtonState(true);
    this.setEnglishHidden(true);
    this.setStatus('🇯🇵 日本語を聞いて英語を思い浮かべよう...', 'playing');
    const okJa = await speechEngine.speak(chunk.ja, {
      langKind: 'ja',
      rate: 1.05,
      voiceURI: settings.jaVoiceURI,
      token,
      audioKey: buildAudioKey(chunk, 'ja', 'ja'),
      useNeural: settings.audioEngine !== 'browser',
    });
    if (!okJa) return;

    const pause = Math.max(1.5, settings.eigoMimiSteps.pauseSec || 2.5);
    this.setStatus(`⚡ 口に出してみよう (${pause.toFixed(1)}秒後に正解表示)...`, 'paused-wait');
    if (!(await speechEngine.wait(pause * 1000, token))) return;

    this.setEnglishHidden(false);
    const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';
    this.setStatus(`✅ 正解 (${flag})`, 'playing');
    await this.speakEnglishChunk(chunk, accent, settings.rate, token);
    if (speechEngine.isTokenActive(token)) {
      this.setPlayingButtonState(false);
      this.setStatus('下のボタンで自己評価しましょう！');
    }
  }

  async runPlaylistLoop() {
    const token = speechEngine.newSequenceToken();
    this.setPlayingButtonState(true);

    while (speechEngine.isTokenActive(token)) {
      const chunk = this.getCurrentChunk();
      if (!chunk) break;
      const settings = storage.getSettings();
      const accent = speechEngine.resolveAccent(settings.accent);
      const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';

      this.setEnglishHidden(false);
      this.setStatus(`🔁 聞き流し (${flag}) — ${chunk.chunk}`, 'playing');
      const okEn = await this.speakEnglishChunk(chunk, accent, settings.rate, token);
      if (!okEn) break;
      if (!(await speechEngine.wait(450, token))) break;

      const okJa = await speechEngine.speak(chunk.ja, {
        langKind: 'ja',
        rate: 1.1,
        voiceURI: settings.jaVoiceURI,
        token,
        audioKey: buildAudioKey(chunk, 'ja', 'ja'),
        useNeural: settings.audioEngine !== 'browser',
      });
      if (!okJa) break;

      storage.recordPlay(chunk, accent, 6);
      this.renderChunkStats();

      if (!(await speechEngine.wait(850, token))) break;
      this.index = (this.index + 1) % this.deck.length;
      this.render();
    }

    if (speechEngine.isTokenActive(token)) {
      this.setPlayingButtonState(false);
    }
  }

  // ---- Shadowing Recording ----
  async toggleRecording() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    if (shadowRecorder.isRecording) {
      await this.stopRecordingInternal(chunk);
    } else {
      try {
        await this.startRecordingInternal(chunk);
      } catch (err) {
        this.showToast(`マイク録音エラー: ${err.message || '許可を確認してください'}`);
      }
    }
  }

  async startRecordingInternal(chunk) {
    this.els.waveformPlaceholder.classList.add('hidden');
    this.els.btnRecordToggle.classList.add('recording');
    this.els.btnRecordLabel.textContent = '録音ストップ (R)';
    this.els.recStatusBadge.textContent = '録音中...';
    this.setStatus('🔴 シャドウイング録音中...', 'recording');

    await shadowRecorder.startRecording(chunk.id, this.els.waveformCanvas, (rec) => {
      const accent = speechEngine.resolveAccent(storage.getSettings().accent);
      storage.recordShadowing(chunk, accent, Math.round(rec.durationSec) + 2);
      this.els.btnRecordToggle.classList.remove('recording');
      this.els.btnRecordLabel.textContent = '録音スタート (R)';
      this.els.recStatusBadge.textContent = `録音済 (${rec.durationSec.toFixed(1)}秒)`;
      this.updateRecorderButtons();
      this.renderChunkStats();
      this.showToast('シャドウイングを録音しました！A/B比較で聞き比べできます');
    });
  }

  async stopRecordingInternal() {
    await shadowRecorder.stopRecording();
    this.els.btnRecordToggle.classList.remove('recording');
    this.els.btnRecordLabel.textContent = '録音スタート (R)';
    this.setStatus('録音完了');
  }

  updateRecorderButtons() {
    const chunk = this.getCurrentChunk();
    const rec = chunk ? shadowRecorder.getRecording(chunk.id) : null;
    this.els.btnPlayMine.disabled = !rec;
    this.els.btnAbCompare.disabled = !rec;
    if (rec) {
      this.els.recStatusBadge.textContent = `録音済 (${rec.durationSec.toFixed(1)}秒)`;
      this.els.waveformPlaceholder.textContent = `録音データあり（${rec.durationSec.toFixed(1)}秒）`;
      this.els.waveformPlaceholder.classList.remove('hidden');
    } else if (!shadowRecorder.isRecording) {
      this.els.recStatusBadge.textContent = '準備OK';
      this.els.waveformPlaceholder.textContent = 'マイク録音すると波形が表示されます';
      this.els.waveformPlaceholder.classList.remove('hidden');
      const ctx = this.els.waveformCanvas.getContext('2d');
      ctx.clearRect(0, 0, this.els.waveformCanvas.width, this.els.waveformCanvas.height);
    }
  }

  async playMyRecording() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    speechEngine.stop();
    this.setStatus('🎧 自分の録音を再生中...', 'playing');
    await shadowRecorder.playRecording(chunk.id);
    this.setStatus('再生完了');
  }

  async playABComparison() {
    const chunk = this.getCurrentChunk();
    if (!chunk || !shadowRecorder.getRecording(chunk.id)) return;
    const token = speechEngine.newSequenceToken();
    const settings = storage.getSettings();
    const accent = speechEngine.resolveAccent(settings.accent);
    const flag = accent === 'uk' ? '🇬🇧 UK' : '🇺🇸 US';

    this.setStatus(`🔁 A/B比較 ① お手本 (${flag})`, 'playing');
    const ok = await this.speakEnglishChunk(chunk, accent, settings.rate, token);
    if (!ok) return;
    if (!(await speechEngine.wait(500, token))) return;

    this.setStatus('🔁 A/B比較 ② 自分の録音', 'playing');
    await shadowRecorder.playRecording(chunk.id);
    if (speechEngine.isTokenActive(token)) {
      this.setStatus('A/B比較完了！リズムとリンキングを比べてみましょう');
    }
  }

  // ---- Speech Recognition ----
  clearRecognitionUI() {
    this.els.recogResult.classList.add('hidden');
    this.els.recogScoreBadge.textContent = '—';
  }

  toggleSpeechRecognition() {
    if (shadowRecorder.isRecognizing) {
      shadowRecorder.stopRecognition();
      this.els.btnSpeechCheck.textContent = '🎤 話して発音チェック';
      return;
    }
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    const targetMode = this.getEffectiveSpeakTarget();
    const targetText = targetMode === 'sentence' ? chunk.sentence : chunk.chunk;
    const accent = speechEngine.resolveAccent(storage.getSettings().accent);

    speechEngine.stop();
    this.els.btnSpeechCheck.textContent = '⏹ 聞き取り中... 英語で話してください';
    this.els.recogResult.classList.remove('hidden');
    this.els.recogWords.innerHTML = '';
    this.els.recogHeard.textContent = '聞き取っています...';

    shadowRecorder.startRecognition({
      accent,
      onInterim: (txt) => {
        this.els.recogHeard.textContent = `認識中: "${txt}"`;
      },
      onResult: (finalTxt) => {
        const { score, wordStates } = scoreTranscriptMatch(targetText, finalTxt);
        this.els.recogScoreBadge.textContent = `一致率 ${score}%`;
        this.els.recogWords.innerHTML = wordStates
          .map((w) => `<span class="recog-word ${w.matched ? 'ok' : 'miss'}">${escapeHtml(w.word)}</span>`)
          .join('');
        this.els.recogHeard.textContent = `認識結果: "${finalTxt}"`;
        storage.recordShadowing(chunk, accent, 5);
        this.renderChunkStats();
        if (score >= 85) {
          this.showToast(`素晴らしい！一致率 ${score}% 🎉`);
        }
      },
      onError: (msg) => {
        this.els.recogHeard.textContent = msg;
        this.showToast(msg);
      },
      onEnd: () => {
        this.els.btnSpeechCheck.textContent = '🎤 話して発音チェック';
      },
    });
  }

  renderTargetPills() {
    const isShadowing = this.mode === 'shadowing';
    const target = this.getEffectiveSpeakTarget();
    this.els.targetBtns.forEach((b) => {
      const hideBoth = isShadowing && b.dataset.target === 'both';
      b.classList.toggle('hidden', hideBoth);
      b.classList.toggle('active', b.dataset.target === target);
    });
    if (this.els.enContent) {
      this.els.enContent.dataset.speakTarget = target;
    }
  }

  renderChunkStats() {
    const chunk = this.getCurrentChunk();
    if (!chunk) return;
    const p = storage.getChunkProgress(chunk.id);
    this.els.statPlays.textContent = `${p.plays}回`;
    this.els.statShadows.textContent = `${p.shadows}回`;
    this.els.statLast.textContent = formatDateShort(p.lastPracticed);
  }

  render() {
    const chunk = this.getCurrentChunk();
    const settings = storage.getSettings();

    this.els.modeHintText.textContent = MODE_HINTS[this.mode] || '';
    this.els.speedSlider.value = String(settings.rate);
    this.els.speedValue.textContent = `${settings.rate.toFixed(2)}x`;
    this.els.chkAutoRecord.checked = Boolean(settings.autoRecordOnShadow);
    this.els.shadowRepeatSelect.value = String(settings.shadowRepeatCount || 3);
    this.renderTargetPills();
    this.setPlayingButtonState(this.isPlayingSequence);

    if (!chunk) return;

    const prog = storage.getChunkProgress(chunk.id);
    const cat = getCategoryMeta(chunk.category);
    const reg = REGION_LABELS[chunk.region] || REGION_LABELS.both;

    this.els.deckCounter.textContent = `${this.index + 1} / ${this.deck.length}`;
    this.els.badges.innerHTML = `
      <span class="badge badge-cat">${cat.icon} ${escapeHtml(cat.label)}</span>
      <span class="badge ${reg.cls}">${reg.badge}</span>
      <span class="badge badge-level">Lv.${chunk.level} ${LEVEL_LABELS[chunk.level] || ''}</span>
    `;

    this.els.btnFav.textContent = prog.favorite ? '★' : '☆';
    this.els.btnFav.classList.toggle('active', prog.favorite);

    this.els.statusSegBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.status === prog.status);
    });

    this.els.jaChunk.textContent = chunk.ja;
    this.els.jaSentence.textContent = chunk.sentenceJa;

    this.els.enChunkText.innerHTML = renderWordSpans(chunk.chunk, 'c');
    this.els.enSentenceText.innerHTML = renderWordSpans(chunk.sentence, 's');

    this.setEnglishHidden(this.enHidden);

    if (chunk.usAlt || chunk.ukAlt) {
      this.els.usukBox.classList.remove('hidden');
      this.els.usAlt.textContent = chunk.usAlt || chunk.sentence;
      this.els.ukAlt.textContent = chunk.ukAlt || chunk.sentence;
    } else {
      this.els.usukBox.classList.add('hidden');
    }

    this.els.phonetic.textContent = chunk.phoneticTip;
    this.els.nuance.textContent = chunk.nuance;

    this.els.quizGradeBar.classList.toggle('hidden', this.mode !== 'flash');

    this.updateRecorderButtons();
    this.renderChunkStats();
  }
}
