// Persistent storage & progress analytics (localStorage)

const STORAGE_KEY = 'nativeChunkTrainer_v1';

export function getTodayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDefaultState() {
  return {
    version: 1,
    settings: {
      audioEngine: 'neural', // 'neural' | 'browser'
      accent: 'us', // 'us' | 'uk' | 'mix'
      rate: 1.0,
      slowRate: 0.72,
      usVoiceURI: '',
      ukVoiceURI: '',
      jaVoiceURI: '',
      dailyGoal: 15,
      theme: 'system', // 'system' | 'light' | 'dark'
      fontFamily: 'system', // 'system' | 'arial' | 'times' | 'georgia' | 'helvetica' | 'verdana' | 'rounded' | 'mono'
      fontSize: 100, // 80 - 150 (%)
      speakTarget: 'both', // 'chunk' | 'sentence' | 'both'
      shadowSpeakTarget: 'sentence', // 'sentence' | 'chunk' (prevents repeating chunk + sentence in shadowing)
      eigoMimiSteps: {
        ja: true,
        pauseSec: 2.0,
        normal1: true,
        slow: true,
        normal2: true,
      },
      autoAdvance: true,
      hideEnglishBeforeReveal: false,
      shadowRepeatCount: 3,
      autoRecordOnShadow: false,
    },
    // chunkId -> { status: 'new'|'learning'|'mastered', plays: number, shadows: number, favorite: boolean, lastPracticed: isoString, notes: string }
    progress: {},
    // 'YYYY-MM-DD' -> { plays: number, shadows: number, chunksPracticed: number[], seconds: number }
    dailyStats: {},
    totals: {
      plays: 0,
      shadows: 0,
      usPlays: 0,
      ukPlays: 0,
      seconds: 0,
    },
    history: [], // recent up to 60 events { ts, chunkId, chunkText, type, accent }
    customChunks: [],
  };
}

class StorageManager {
  constructor() {
    this.state = this.load();
    this.listeners = new Set();
  }

  load() {
    const def = getDefaultState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      return {
        ...def,
        ...parsed,
        settings: {
          ...def.settings,
          ...(parsed.settings || {}),
          eigoMimiSteps: {
            ...def.settings.eigoMimiSteps,
            ...(parsed.settings?.eigoMimiSteps || {}),
          },
        },
        totals: { ...def.totals, ...(parsed.totals || {}) },
        progress: parsed.progress || {},
        dailyStats: parsed.dailyStats || {},
        history: Array.isArray(parsed.history) ? parsed.history : [],
        customChunks: Array.isArray(parsed.customChunks) ? parsed.customChunks : [],
      };
    } catch {
      return def;
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (err) {
      console.warn('Failed to save state:', err);
    }
    this.notify();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch (err) {
        console.error(err);
      }
    }
  }

  getSettings() {
    return this.state.settings;
  }

  updateSettings(patch) {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
      eigoMimiSteps: patch.eigoMimiSteps
        ? { ...this.state.settings.eigoMimiSteps, ...patch.eigoMimiSteps }
        : this.state.settings.eigoMimiSteps,
    };
    this.save();
  }

  getChunkProgress(chunkId) {
    return (
      this.state.progress[chunkId] || {
        status: 'new',
        plays: 0,
        shadows: 0,
        favorite: false,
        lastPracticed: null,
        notes: '',
      }
    );
  }

  setChunkStatus(chunkId, status) {
    const cur = this.getChunkProgress(chunkId);
    this.state.progress[chunkId] = {
      ...cur,
      status,
      lastPracticed: new Date().toISOString(),
    };
    this._touchDailyChunk(chunkId, 0, 0, 0);
    this.save();
  }

  toggleFavorite(chunkId) {
    const cur = this.getChunkProgress(chunkId);
    this.state.progress[chunkId] = {
      ...cur,
      favorite: !cur.favorite,
    };
    this.save();
    return this.state.progress[chunkId].favorite;
  }

  recordPlay(chunk, accent = 'us', seconds = 5) {
    const cur = this.getChunkProgress(chunk.id);
    const nextStatus = cur.status === 'new' ? 'learning' : cur.status;
    this.state.progress[chunk.id] = {
      ...cur,
      status: nextStatus,
      plays: cur.plays + 1,
      lastPracticed: new Date().toISOString(),
    };
    this.state.totals.plays += 1;
    if (accent === 'uk') this.state.totals.ukPlays += 1;
    else this.state.totals.usPlays += 1;
    this.state.totals.seconds += seconds;

    this._touchDailyChunk(chunk.id, 1, 0, seconds);
    this._pushHistory({
      ts: new Date().toISOString(),
      chunkId: chunk.id,
      chunkText: chunk.chunk,
      type: 'play',
      accent,
    });
    this.save();
  }

  recordShadowing(chunk, accent = 'us', seconds = 8) {
    const cur = this.getChunkProgress(chunk.id);
    const nextStatus = cur.status === 'new' ? 'learning' : cur.status;
    this.state.progress[chunk.id] = {
      ...cur,
      status: nextStatus,
      shadows: cur.shadows + 1,
      lastPracticed: new Date().toISOString(),
    };
    this.state.totals.shadows += 1;
    this.state.totals.seconds += seconds;

    this._touchDailyChunk(chunk.id, 0, 1, seconds);
    this._pushHistory({
      ts: new Date().toISOString(),
      chunkId: chunk.id,
      chunkText: chunk.chunk,
      type: 'shadow',
      accent,
    });
    this.save();
  }

  recordQuizResult(chunk, result, accent = 'us') {
    const cur = this.getChunkProgress(chunk.id);
    let nextStatus = cur.status;
    if (result === 'easy') nextStatus = 'mastered';
    else if (result === 'almost') nextStatus = 'learning';
    else if (result === 'again') nextStatus = 'learning';

    this.state.progress[chunk.id] = {
      ...cur,
      status: nextStatus,
      plays: cur.plays + 1,
      lastPracticed: new Date().toISOString(),
    };
    this.state.totals.seconds += 6;
    this._touchDailyChunk(chunk.id, 1, 0, 6);
    this._pushHistory({
      ts: new Date().toISOString(),
      chunkId: chunk.id,
      chunkText: chunk.chunk,
      type: `quiz_${result}`,
      accent,
    });
    this.save();
  }

  _touchDailyChunk(chunkId, addPlays, addShadows, addSeconds) {
    const key = getTodayKey();
    const cur = this.state.dailyStats[key] || {
      plays: 0,
      shadows: 0,
      chunksPracticed: [],
      seconds: 0,
    };
    const set = new Set(cur.chunksPracticed);
    if (chunkId != null) set.add(chunkId);
    this.state.dailyStats[key] = {
      plays: cur.plays + addPlays,
      shadows: cur.shadows + addShadows,
      chunksPracticed: Array.from(set),
      seconds: cur.seconds + addSeconds,
    };
  }

  _pushHistory(entry) {
    this.state.history.unshift(entry);
    if (this.state.history.length > 60) {
      this.state.history.length = 60;
    }
  }

  addCustomChunk(data) {
    const nextId =
      Math.max(1000, ...this.state.customChunks.map((c) => c.id)) + 1;
    const chunk = {
      id: nextId,
      category: data.category || 'custom',
      region: data.region || 'both',
      level: Number(data.level) || 2,
      chunk: data.chunk.trim(),
      sentence: (data.sentence || data.chunk).trim(),
      ja: data.ja.trim(),
      sentenceJa: (data.sentenceJa || data.ja).trim(),
      phoneticTip: (data.phoneticTip || '自然なリズムとイントネーションを意識してシャドウイングしましょう。').trim(),
      nuance: (data.nuance || '自分で追加したマイチャンクです。').trim(),
      usAlt: data.usAlt?.trim() || undefined,
      ukAlt: data.ukAlt?.trim() || undefined,
      isCustom: true,
    };
    this.state.customChunks.unshift(chunk);
    this.save();
    return chunk;
  }

  deleteCustomChunk(chunkId) {
    this.state.customChunks = this.state.customChunks.filter((c) => c.id !== chunkId);
    delete this.state.progress[chunkId];
    this.save();
  }

  getTodayStats() {
    const key = getTodayKey();
    return (
      this.state.dailyStats[key] || {
        plays: 0,
        shadows: 0,
        chunksPracticed: [],
        seconds: 0,
      }
    );
  }

  getStreak() {
    let streak = 0;
    const cursor = new Date();
    const todayKey = getTodayKey(cursor);
    const todayData = this.state.dailyStats[todayKey];
    const hasToday = todayData && (todayData.plays > 0 || todayData.shadows > 0 || todayData.chunksPracticed.length > 0);
    if (!hasToday) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (true) {
      const k = getTodayKey(cursor);
      const d = this.state.dailyStats[k];
      if (d && (d.plays > 0 || d.shadows > 0 || d.chunksPracticed.length > 0)) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  getLast14Days() {
    const out = [];
    const now = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = getTodayKey(d);
      const st = this.state.dailyStats[key] || { plays: 0, shadows: 0, chunksPracticed: [], seconds: 0 };
      out.push({
        key,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        weekday: ['日', '月', '火', '水', '木', '金', '土'][d.getDay()],
        chunks: st.chunksPracticed.length,
        plays: st.plays,
        shadows: st.shadows,
        seconds: st.seconds,
        isToday: i === 0,
      });
    }
    return out;
  }

  exportJSON() {
    return JSON.stringify(this.state, null, 2);
  }

  importJSON(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || !parsed.progress) {
      throw new Error('無効なバックアップファイルです。');
    }
    const def = getDefaultState();
    this.state = {
      ...def,
      ...parsed,
      settings: {
        ...def.settings,
        ...(parsed.settings || {}),
        eigoMimiSteps: {
          ...def.settings.eigoMimiSteps,
          ...(parsed.settings?.eigoMimiSteps || {}),
        },
      },
      totals: { ...def.totals, ...(parsed.totals || {}) },
    };
    this.save();
  }

  resetProgress() {
    const keepSettings = this.state.settings;
    const keepCustom = this.state.customChunks;
    this.state = getDefaultState();
    this.state.settings = keepSettings;
    this.state.customChunks = keepCustom;
    this.save();
  }
}

export const storage = new StorageManager();
