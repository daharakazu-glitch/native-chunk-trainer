import { CATEGORIES, REGION_LABELS, getCategoryMeta } from './data/index.js';
import { storage } from './storage.js';
import { speechEngine, buildAudioKey } from './speech.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STATUS_META = {
  new: { label: '未学習', next: 'learning' },
  learning: { label: '練習中', next: 'mastered' },
  mastered: { label: '習得済 ✓', next: 'new' },
};

export class LibraryUI {
  constructor({ getAllChunks, onOpenInStudio, onPracticeFiltered, onOpenAddModal, showToast }) {
    this.getAllChunks = getAllChunks;
    this.onOpenInStudio = onOpenInStudio;
    this.onPracticeFiltered = onPracticeFiltered;
    this.onOpenAddModal = onOpenAddModal;
    this.showToast = showToast;

    this.els = {
      search: document.getElementById('library-search'),
      filterCategory: document.getElementById('filter-category'),
      filterRegion: document.getElementById('filter-region'),
      filterStatus: document.getElementById('filter-status'),
      resultCount: document.getElementById('library-result-count'),
      grid: document.getElementById('library-grid'),
      btnPracticeFiltered: document.getElementById('btn-practice-filtered'),
      btnOpenAdd: document.getElementById('btn-open-add-chunk'),
      totalBadge: document.getElementById('library-total-badge'),
    };

    this._populateCategoryFilter();
    this._bindEvents();
    this.render();
  }

  _populateCategoryFilter() {
    const opts = CATEGORIES.map((c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join('');
    this.els.filterCategory.insertAdjacentHTML('beforeend', opts + '<option value="custom">⭐ マイチャンク</option>');
  }

  _bindEvents() {
    this.els.search.addEventListener('input', () => this.render());
    this.els.filterCategory.addEventListener('change', () => this.render());
    this.els.filterRegion.addEventListener('change', () => this.render());
    this.els.filterStatus.addEventListener('change', () => this.render());

    this.els.btnPracticeFiltered.addEventListener('click', () => {
      const list = this.getFilteredChunks();
      if (!list.length) {
        this.showToast('該当するチャンクがありません');
        return;
      }
      this.onPracticeFiltered(list);
    });

    this.els.btnOpenAdd.addEventListener('click', () => this.onOpenAddModal());

    // Event delegation on grid
    this.els.grid.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-action]');
      if (!btn) return;
      const card = btn.closest('[data-chunk-id]');
      if (!card) return;
      const id = Number(card.dataset.chunkId);
      const chunk = this.getAllChunks().find((c) => c.id === id);
      if (!chunk) return;

      const action = btn.dataset.action;
      const settings = storage.getSettings();

      if (action === 'play-us' || action === 'play-uk' || action === 'play-slow') {
        const accent = action === 'play-uk' ? 'uk' : action === 'play-us' ? 'us' : speechEngine.resolveAccent(settings.accent);
        const rate = action === 'play-slow' ? settings.slowRate : settings.rate;
        const voiceURI = accent === 'uk' ? settings.ukVoiceURI : settings.usVoiceURI;
        const useNeural = settings.audioEngine !== 'browser';
        const token = speechEngine.newSequenceToken();
        (async () => {
          const ok1 = await speechEngine.speak(chunk.chunk, {
            langKind: accent,
            rate,
            voiceURI,
            token,
            audioKey: buildAudioKey(chunk, accent, 'chunk'),
            useNeural,
          });
          if (!ok1) return;
          if (!(await speechEngine.wait(260, token))) return;
          const ok2 = await speechEngine.speak(chunk.sentence, {
            langKind: accent,
            rate,
            voiceURI,
            token,
            audioKey: buildAudioKey(chunk, accent, 'sentence'),
            useNeural,
          });
          if (ok2) storage.recordPlay(chunk, accent, 4);
        })();
      } else if (action === 'open-studio') {
        const filteredIds = this.getFilteredChunks().map((c) => c.id);
        this.onOpenInStudio(chunk.id, filteredIds);
      } else if (action === 'fav') {
        storage.toggleFavorite(chunk.id);
        this.render();
      } else if (action === 'cycle-status') {
        const cur = storage.getChunkProgress(chunk.id).status;
        storage.setChunkStatus(chunk.id, STATUS_META[cur].next);
        this.render();
      } else if (action === 'delete-custom') {
        if (confirm(`マイチャンク「${chunk.chunk}」を削除しますか？`)) {
          storage.deleteCustomChunk(chunk.id);
          this.showToast('マイチャンクを削除しました');
          this.render();
        }
      }
    });
  }

  getFilteredChunks() {
    const q = this.els.search.value.trim().toLowerCase();
    const cat = this.els.filterCategory.value;
    const reg = this.els.filterRegion.value;
    const st = this.els.filterStatus.value;

    return this.getAllChunks().filter((c) => {
      if (cat !== 'all' && c.category !== cat) return false;
      if (reg !== 'all' && c.region !== reg) return false;
      const prog = storage.getChunkProgress(c.id);
      if (st === 'favorites' && !prog.favorite) return false;
      if (st !== 'all' && st !== 'favorites' && prog.status !== st) return false;
      if (q) {
        const hay = `${c.chunk} ${c.sentence} ${c.ja} ${c.sentenceJa} ${c.nuance} ${c.usAlt || ''} ${c.ukAlt || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  render() {
    const all = this.getAllChunks();
    this.els.totalBadge.textContent = String(all.length);
    const list = this.getFilteredChunks();
    this.els.resultCount.textContent = `${list.length} / ${all.length}件`;

    if (!list.length) {
      this.els.grid.innerHTML = `
        <div class="dashboard-card" style="grid-column: 1 / -1; text-align: center; padding: 36px;">
          <p style="margin:0; font-weight:700;">条件に一致するチャンクが見つかりませんでした。</p>
          <p style="margin:6px 0 0; color: var(--text-muted); font-size:0.86rem;">検索語やフィルタを変更してみてください。</p>
        </div>
      `;
      return;
    }

    this.els.grid.innerHTML = list
      .map((c) => {
        const prog = storage.getChunkProgress(c.id);
        const cat = getCategoryMeta(c.category);
        const reg = REGION_LABELS[c.region] || REGION_LABELS.both;
        const stInfo = STATUS_META[prog.status] || STATUS_META.new;
        return `
          <article class="lib-card" data-chunk-id="${c.id}">
            <div class="lib-card-top">
              <div class="chunk-badges">
                <span class="badge badge-cat">${cat.icon} ${escapeHtml(cat.label)}</span>
                <span class="badge ${reg.cls}">${reg.badge}</span>
              </div>
              <div style="display:flex; gap:5px; align-items:center;">
                <button type="button" class="status-chip ${prog.status}" data-action="cycle-status" title="クリックしてステータス切替">${stInfo.label}</button>
                <button type="button" class="fav-btn ${prog.favorite ? 'active' : ''}" style="width:28px;height:28px;font-size:0.95rem;" data-action="fav" aria-label="お気に入り">${prog.favorite ? '★' : '☆'}</button>
              </div>
            </div>
            <h3 class="lib-card-chunk">${escapeHtml(c.chunk)}</h3>
            <p class="lib-card-ja">${escapeHtml(c.ja)}</p>
            <p class="lib-card-sentence">${escapeHtml(c.sentence)}</p>
            <div class="lib-card-footer">
              <div class="lib-card-audio">
                <button type="button" class="btn btn-subtle btn-sm" data-action="play-us" title="US発音で再生">🇺🇸</button>
                <button type="button" class="btn btn-subtle btn-sm" data-action="play-uk" title="UK発音で再生">🇬🇧</button>
                <button type="button" class="btn btn-subtle btn-sm" data-action="play-slow" title="ゆっくり再生">🐢</button>
              </div>
              <div style="display:flex; gap:5px;">
                ${c.isCustom ? '<button type="button" class="btn btn-danger-outline btn-sm" data-action="delete-custom" title="削除">🗑️</button>' : ''}
                <button type="button" class="btn btn-accent-outline btn-sm" data-action="open-studio">🎙️ 練習する</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }
}
