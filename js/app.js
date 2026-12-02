import { BUILTIN_CHUNKS, CATEGORIES } from './data/index.js';
import { storage } from './storage.js';
import { speechEngine } from './speech.js';
import { PracticeStudioUI } from './ui-practice.js';
import { LibraryUI } from './ui-library.js';
import { ProgressDashboardUI } from './ui-progress.js';

let toastTimer = null;

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function getAllChunks() {
  return [...storage.state.customChunks, ...BUILTIN_CHUNKS];
}

const FONT_FAMILIES = {
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif',
  arial: 'Arial, "Helvetica Neue", "Hiragino Sans", "Noto Sans JP", sans-serif',
  times: '"Times New Roman", Times, "Hiragino Mincho ProN", "Yu Mincho", Georgia, serif',
  georgia: 'Georgia, "Times New Roman", "Hiragino Mincho ProN", "Yu Mincho", serif',
  helvetica: '"Helvetica Neue", Helvetica, Arial, "Hiragino Sans", sans-serif',
  verdana: 'Verdana, Geneva, "Hiragino Sans", "Noto Sans JP", sans-serif',
  rounded: '"Hiragino Maru Gothic ProN", "BIZ UDPGothic", ui-rounded, "Helvetica Rounded", sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Hiragino Sans", monospace',
};

const FONT_LABELS = {
  system: '標準フォント',
  arial: 'Arial',
  times: 'Times New Roman',
  georgia: 'Georgia',
  helvetica: 'Helvetica Neue',
  verdana: 'Verdana',
  rounded: '丸ゴシック系',
  mono: 'Monospace',
};

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'dark' || theme === 'light') {
    root.setAttribute('data-theme', theme);
  } else {
    root.removeAttribute('data-theme');
  }
}

function applyTypography(fontFamily, fontSize) {
  const root = document.documentElement;
  const familyStack = FONT_FAMILIES[fontFamily] || FONT_FAMILIES.system;
  const clampedSize = Math.max(80, Math.min(150, Number(fontSize) || 100));
  root.style.setProperty('--font-body', familyStack);
  root.style.setProperty('--font-scale', String(clampedSize / 100));
}

function setupLightDismissDialog(dialogEl) {
  if (!dialogEl) return;
  dialogEl.addEventListener('click', (ev) => {
    if (ev.target === dialogEl) {
      dialogEl.close();
    }
  });
  dialogEl.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => dialogEl.close());
  });
}

function initApp() {
  // Apply saved theme & typography
  const initSettings = storage.getSettings();
  applyTheme(initSettings.theme);
  applyTypography(initSettings.fontFamily, initSettings.fontSize);

  // Header stats updater
  const headerGoalText = document.getElementById('header-goal-text');
  const headerStreakText = document.getElementById('header-streak-text');
  const accentBtns = document.querySelectorAll('.accent-btn');

  function updateHeader() {
    const settings = storage.getSettings();
    const today = storage.getTodayStats();
    headerGoalText.textContent = `今日 ${today.chunksPracticed.length}/${settings.dailyGoal}`;
    headerStreakText.textContent = `${storage.getStreak()}日`;
    accentBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.accent === settings.accent));
    });
  }

  // Accent Switcher
  accentBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      storage.updateSettings({ accent: btn.dataset.accent });
      const labels = { us: '🇺🇸 アメリカ英語 (US)', uk: '🇬🇧 イギリス英語 (UK)', mix: '🌎 US・UK ランダムミックス' };
      showToast(`アクセントを ${labels[btn.dataset.accent]} に切り替えました`);
      updateHeader();
    });
  });

  // Tab Switching
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');
  let activeTab = 'practice';

  function switchTab(tabName) {
    activeTab = tabName;
    tabBtns.forEach((b) => {
      const isActive = b.dataset.tab === tabName;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-selected', String(isActive));
    });
    tabPanels.forEach((p) => {
      p.classList.toggle('active', p.id === `panel-${tabName}`);
    });
    if (tabName === 'library') libraryUI.render();
    if (tabName === 'progress') progressUI.render();
    if (tabName === 'practice') practiceUI.render();
  }

  tabBtns.forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // Export Helper
  function exportBackupJSON() {
    const json = storage.exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chunkear-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('進捗データをJSONで保存しました');
  }

  // Instantiate main views
  const practiceUI = new PracticeStudioUI({
    getAllChunks,
    showToast,
  });

  const modalAddChunk = document.getElementById('modal-add-chunk');
  const libraryUI = new LibraryUI({
    getAllChunks,
    showToast,
    onOpenInStudio: (chunkId, filteredIds) => {
      practiceUI.openChunkById(chunkId, filteredIds);
      switchTab('practice');
    },
    onPracticeFiltered: (list) => {
      practiceUI.openFilteredDeck(list);
      switchTab('practice');
      showToast(`絞り込んだ ${list.length} 件を練習デッキにセットしました`);
    },
    onOpenAddModal: () => {
      modalAddChunk.showModal();
    },
  });

  const progressUI = new ProgressDashboardUI({
    getAllChunks,
    onPracticeCategory: (catId) => {
      practiceUI.openCategoryDeck(catId);
      switchTab('practice');
    },
    onOpenChunk: (chunkId) => {
      practiceUI.openChunkById(chunkId);
      switchTab('practice');
    },
    onExportJSON: exportBackupJSON,
  });

  // Subscribe to state changes
  storage.subscribe(() => {
    updateHeader();
    if (activeTab === 'progress') progressUI.render();
  });
  updateHeader();

  // Theme Toggle
  document.getElementById('btn-theme').addEventListener('click', () => {
    const cur = storage.getSettings().theme;
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    let next = 'dark';
    if (cur === 'dark' || (cur === 'system' && prefersDark)) {
      next = 'light';
    }
    storage.updateSettings({ theme: next });
    applyTheme(next);
    showToast(next === 'dark' ? 'ダークモードに切り替えました' : 'ライトモードに切り替えました');
  });

  // Typography Controls (Quick Bar + Settings Modal synced)
  const quickFontSelect = document.getElementById('quick-font-select');
  const btnFontDec = document.getElementById('btn-font-dec');
  const btnFontInc = document.getElementById('btn-font-inc');
  const btnFontReset = document.getElementById('btn-font-reset');
  const cfgFontFamily = document.getElementById('cfg-font-family');
  const cfgFontSize = document.getElementById('cfg-font-size');
  const cfgFontSizeVal = document.getElementById('cfg-font-size-val');
  const cfgFontResetBtn = document.getElementById('cfg-font-reset-btn');
  const fontPresetBtns = document.querySelectorAll('.font-preset-btn');

  function syncTypographyUI() {
    const s = storage.getSettings();
    const fam = s.fontFamily || 'system';
    const sz = Math.max(80, Math.min(150, Number(s.fontSize) || 100));
    applyTypography(fam, sz);
    if (quickFontSelect) quickFontSelect.value = fam;
    if (cfgFontFamily) cfgFontFamily.value = fam;
    if (btnFontReset) btnFontReset.textContent = `${sz}%`;
    if (cfgFontSize) cfgFontSize.value = String(sz);
    if (cfgFontSizeVal) cfgFontSizeVal.textContent = `${sz}%`;
    fontPresetBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.size) === sz));
  }

  function setFontFamily(fam, toast = true) {
    storage.updateSettings({ fontFamily: fam });
    syncTypographyUI();
    if (toast) showToast(`フォントを「${FONT_LABELS[fam] || fam}」に変更しました`);
  }

  function setFontSize(sz) {
    const clamped = Math.max(80, Math.min(150, Math.round(Number(sz) / 5) * 5));
    storage.updateSettings({ fontSize: clamped });
    syncTypographyUI();
  }

  if (quickFontSelect) {
    quickFontSelect.addEventListener('change', () => setFontFamily(quickFontSelect.value));
  }
  if (cfgFontFamily) {
    cfgFontFamily.addEventListener('change', () => setFontFamily(cfgFontFamily.value));
  }
  if (btnFontDec) {
    btnFontDec.addEventListener('click', () => setFontSize((storage.getSettings().fontSize || 100) - 10));
  }
  if (btnFontInc) {
    btnFontInc.addEventListener('click', () => setFontSize((storage.getSettings().fontSize || 100) + 10));
  }
  if (btnFontReset) {
    btnFontReset.addEventListener('click', () => {
      setFontSize(100);
      showToast('文字サイズを標準 (100%) に戻しました');
    });
  }
  if (cfgFontSize) {
    cfgFontSize.addEventListener('input', () => setFontSize(cfgFontSize.value));
  }
  if (cfgFontResetBtn) {
    cfgFontResetBtn.addEventListener('click', () => setFontSize(100));
  }
  fontPresetBtns.forEach((b) => {
    b.addEventListener('click', () => setFontSize(Number(b.dataset.size)));
  });
  syncTypographyUI();

  // Dialogs
  const modalSettings = document.getElementById('modal-settings');
  const modalShortcuts = document.getElementById('modal-shortcuts');
  setupLightDismissDialog(modalSettings);
  setupLightDismissDialog(modalAddChunk);
  setupLightDismissDialog(modalShortcuts);

  document.getElementById('btn-shortcuts').addEventListener('click', () => modalShortcuts.showModal());
  document.getElementById('btn-settings').addEventListener('click', () => {
    populateSettingsModal();
    modalSettings.showModal();
  });

  // Settings Modal Controls
  const selAudioEngine = document.getElementById('select-audio-engine');
  const neuralStatusEl = document.getElementById('neural-engine-status');
  const selUS = document.getElementById('select-us-voice');
  const selUK = document.getElementById('select-uk-voice');
  const selJA = document.getElementById('select-ja-voice');

  speechEngine.waitForManifest().then((ok) => {
    if (neuralStatusEl) {
      neuralStatusEl.textContent = ok
        ? '✨ 高音質ニューラル音声（US: Ava & Andrew / UK: Sonia & Ryan / JP: Nanami）が有効です。マイチャンクのみブラウザ音声を使用します。'
        : '⚠️ ニューラル音声ファイルが見つからないため、ブラウザ音声で再生します。';
    }
  });

  function populateVoiceSelects() {
    const s = storage.getSettings();
    const fill = (selectEl, kind, selectedURI) => {
      const voices = speechEngine.getVoicesByLocale(kind);
      if (!voices.length) {
        selectEl.innerHTML = `<option value="">自動選択（端末デフォルト）</option>`;
        return;
      }
      selectEl.innerHTML =
        `<option value="">自動おすすめ (${voices[0].name})</option>` +
        voices
          .map(
            (v) =>
              `<option value="${v.voiceURI.replace(/"/g, '&quot;')}" ${v.voiceURI === selectedURI ? 'selected' : ''}>${v.name} (${v.lang})</option>`
          )
          .join('');
    };
    fill(selUS, 'us', s.usVoiceURI);
    fill(selUK, 'uk', s.ukVoiceURI);
    fill(selJA, 'ja', s.jaVoiceURI);
  }

  speechEngine.onVoicesReady(() => populateVoiceSelects());
  populateVoiceSelects();

  function populateSettingsModal() {
    populateVoiceSelects();
    const s = storage.getSettings();
    if (selAudioEngine) selAudioEngine.value = s.audioEngine || 'neural';
    document.getElementById('cfg-step-ja').checked = s.eigoMimiSteps.ja;
    document.getElementById('cfg-pause-sec').value = s.eigoMimiSteps.pauseSec;
    document.getElementById('cfg-step-normal1').checked = s.eigoMimiSteps.normal1;
    document.getElementById('cfg-step-slow').checked = s.eigoMimiSteps.slow;
    document.getElementById('cfg-step-normal2').checked = s.eigoMimiSteps.normal2;
    document.getElementById('cfg-auto-advance').checked = s.autoAdvance;
    document.getElementById('cfg-slow-rate').value = s.slowRate;
    document.getElementById('cfg-daily-goal').value = s.dailyGoal;
    syncTypographyUI();
  }

  if (selAudioEngine) {
    selAudioEngine.addEventListener('change', () => {
      storage.updateSettings({ audioEngine: selAudioEngine.value });
      showToast(selAudioEngine.value === 'neural' ? '✨ ニューラルネイティブ音声に切り替えました' : '💻 ブラウザ内蔵音声に切り替えました');
    });
  }
  selUS.addEventListener('change', () => storage.updateSettings({ usVoiceURI: selUS.value }));
  selUK.addEventListener('change', () => storage.updateSettings({ ukVoiceURI: selUK.value }));
  selJA.addEventListener('change', () => storage.updateSettings({ jaVoiceURI: selJA.value }));

  document.getElementById('btn-test-us').addEventListener('click', () => {
    const s = storage.getSettings();
    speechEngine.speak("Hey! How's it going? Ready for the weekend?", {
      langKind: 'us',
      rate: s.rate,
      voiceURI: selUS.value,
      audioKey: 'us/108_sentence',
      useNeural: s.audioEngine !== 'browser',
    });
  });
  document.getElementById('btn-test-uk').addEventListener('click', () => {
    const s = storage.getSettings();
    speechEngine.speak('Here is the link you asked for. Cheers for that, really appreciate it!', {
      langKind: 'uk',
      rate: s.rate,
      voiceURI: selUK.value,
      audioKey: 'uk/106_sentence',
      useNeural: s.audioEngine !== 'browser',
    });
  });
  document.getElementById('btn-test-ja').addEventListener('click', () => {
    const s = storage.getSettings();
    speechEngine.speak('なるほどね、まあそうだよね', {
      langKind: 'ja',
      rate: 1.05,
      voiceURI: selJA.value,
      audioKey: 'ja/001',
      useNeural: s.audioEngine !== 'browser',
    });
  });

  const bindStepCfg = (id, key, isNumber = false) => {
    document.getElementById(id).addEventListener('change', (ev) => {
      const val = isNumber ? Number(ev.target.value) : ev.target.checked;
      storage.updateSettings({ eigoMimiSteps: { [key]: val } });
    });
  };
  bindStepCfg('cfg-step-ja', 'ja');
  bindStepCfg('cfg-pause-sec', 'pauseSec', true);
  bindStepCfg('cfg-step-normal1', 'normal1');
  bindStepCfg('cfg-step-slow', 'slow');
  bindStepCfg('cfg-step-normal2', 'normal2');

  document.getElementById('cfg-auto-advance').addEventListener('change', (ev) => {
    storage.updateSettings({ autoAdvance: ev.target.checked });
  });
  document.getElementById('cfg-slow-rate').addEventListener('change', (ev) => {
    storage.updateSettings({ slowRate: Math.max(0.5, Math.min(0.95, Number(ev.target.value) || 0.72)) });
  });
  document.getElementById('cfg-daily-goal').addEventListener('change', (ev) => {
    storage.updateSettings({ dailyGoal: Math.max(1, Number(ev.target.value) || 15) });
  });

  document.getElementById('btn-export-json').addEventListener('click', exportBackupJSON);
  document.getElementById('input-import-json').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      storage.importJSON(text);
      applyTheme(storage.getSettings().theme);
      syncTypographyUI();
      practiceUI.rebuildDeck(false);
      practiceUI.render();
      libraryUI.render();
      progressUI.render();
      showToast('バックアップデータを復元しました！');
    } catch (err) {
      showToast(`インポート失敗: ${err.message}`);
    } finally {
      ev.target.value = '';
    }
  });

  document.getElementById('btn-reset-progress').addEventListener('click', () => {
    if (confirm('すべての進捗記録と学習履歴をリセットしますか？（マイチャンクと音声設定は保持されます）')) {
      storage.resetProgress();
      practiceUI.render();
      libraryUI.render();
      progressUI.render();
      showToast('進捗をリセットしました');
    }
  });

  // Add Custom Chunk Form
  const newChunkCatSel = document.getElementById('new-chunk-category');
  newChunkCatSel.innerHTML =
    '<option value="custom">⭐ マイチャンク</option>' +
    CATEGORIES.map((c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join('');

  document.getElementById('form-add-chunk').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const chunkText = document.getElementById('new-chunk-en').value;
    const jaText = document.getElementById('new-chunk-ja').value;
    if (!chunkText.trim() || !jaText.trim()) return;

    const added = storage.addCustomChunk({
      chunk: chunkText,
      ja: jaText,
      sentence: document.getElementById('new-sentence-en').value,
      sentenceJa: document.getElementById('new-sentence-ja').value,
      category: newChunkCatSel.value,
      region: document.getElementById('new-chunk-region').value,
      phoneticTip: document.getElementById('new-chunk-phonetic').value,
    });

    ev.target.reset();
    modalAddChunk.close();
    practiceUI.rebuildDeck(false);
    libraryUI.render();
    showToast(`「${added.chunk}」を追加しました！`);
  });

  // Keyboard Shortcuts (when not typing in inputs/modals)
  document.addEventListener('keydown', (ev) => {
    if (activeTab !== 'practice') return;
    if (modalSettings.open || modalAddChunk.open || modalShortcuts.open) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (ev.code === 'Space') {
      ev.preventDefault();
      practiceUI.togglePlayMain();
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      practiceUI.step(1);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      practiceUI.step(-1);
    } else if (ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      practiceUI.playQuickSlow();
    } else if (ev.key.toLowerCase() === 'r') {
      ev.preventDefault();
      practiceUI.toggleRecording();
    } else if (ev.key.toLowerCase() === 'a') {
      ev.preventDefault();
      practiceUI.playABComparison();
    } else if (ev.key.toLowerCase() === 'h') {
      ev.preventDefault();
      practiceUI.toggleEnglishVisibility();
    } else if (ev.key.toLowerCase() === 'm') {
      ev.preventDefault();
      practiceUI.toggleMasteredShortcut();
    }
  });
}

document.addEventListener('DOMContentLoaded', initApp);
