import { CATEGORIES } from './data/index.js';
import { storage } from './storage.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeProgressRingSVG(percent, color = 'var(--accent)') {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = 24;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  return `
    <svg class="kpi-ring" viewBox="0 0 60 60" aria-hidden="true">
      <circle cx="30" cy="30" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="6"></circle>
      <circle cx="30" cy="30" r="${r}" fill="none" stroke="${color}" stroke-width="6"
        stroke-linecap="round"
        stroke-dasharray="${circ.toFixed(1)}"
        stroke-dashoffset="${offset.toFixed(1)}"
        transform="rotate(-90 30 30)"></circle>
      <text x="30" y="34" text-anchor="middle" font-size="13" font-weight="800" fill="var(--text)">${Math.round(clamped)}%</text>
    </svg>
  `;
}

function formatHistoryType(type) {
  switch (type) {
    case 'shadow':
      return '🎙️ シャドウイング';
    case 'quiz_easy':
      return '✨ 瞬間英作文・習得';
    case 'quiz_almost':
      return '🤔 瞬間英作文・惜しい';
    case 'quiz_again':
      return '😅 瞬間英作文・復習';
    default:
      return '🎧 音声練習';
  }
}

function formatRelativeTime(iso) {
  const d = new Date(iso);
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'たった今';
  if (diffMin < 60) return `${diffMin}分前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}時間前`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export class ProgressDashboardUI {
  constructor({ getAllChunks, onPracticeCategory, onOpenChunk, onExportJSON }) {
    this.getAllChunks = getAllChunks;
    this.onPracticeCategory = onPracticeCategory;
    this.onOpenChunk = onOpenChunk;
    this.onExportJSON = onExportJSON;

    this.els = {
      kpiGrid: document.getElementById('progress-kpi-grid'),
      barChart: document.getElementById('activity-bar-chart'),
      balanceLabel: document.getElementById('accent-balance-label'),
      balanceViz: document.getElementById('accent-balance-viz'),
      statusBreakdown: document.getElementById('status-breakdown'),
      catGrid: document.getElementById('category-progress-grid'),
      historyList: document.getElementById('history-list'),
      btnExportQuick: document.getElementById('btn-export-quick'),
    };

    this.els.btnExportQuick.addEventListener('click', () => this.onExportJSON());

    this.els.catGrid.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-cat-id]');
      if (!btn) return;
      this.onPracticeCategory(btn.dataset.catId);
    });

    this.els.historyList.addEventListener('click', (ev) => {
      const li = ev.target.closest('li[data-chunk-id]');
      if (!li) return;
      this.onOpenChunk(Number(li.dataset.chunkId));
    });

    this.render();
  }

  render() {
    const all = this.getAllChunks();
    const total = all.length || 1;
    let mastered = 0;
    let learning = 0;
    let untouched = 0;

    for (const c of all) {
      const st = storage.getChunkProgress(c.id).status;
      if (st === 'mastered') mastered += 1;
      else if (st === 'learning') learning += 1;
      else untouched += 1;
    }

    const masteryPct = (mastered / total) * 100;
    const today = storage.getTodayStats();
    const goal = storage.getSettings().dailyGoal || 15;
    const todayChunks = today.chunksPracticed.length;
    const goalPct = Math.min(100, (todayChunks / goal) * 100);
    const streak = storage.getStreak();
    const totals = storage.state.totals;
    const totalMinutes = Math.round(totals.seconds / 60);

    // 1. KPI Cards
    this.els.kpiGrid.innerHTML = `
      <div class="kpi-card">
        ${makeProgressRingSVG(masteryPct, 'var(--success)')}
        <div>
          <div class="kpi-label">全体の習得率</div>
          <div class="kpi-value">${mastered} <span style="font-size:0.85rem;font-weight:600;color:var(--text-muted)">/ ${all.length}</span></div>
          <div class="kpi-sub">練習中 ${learning}件</div>
        </div>
      </div>

      <div class="kpi-card">
        ${makeProgressRingSVG(goalPct, 'var(--accent)')}
        <div>
          <div class="kpi-label">今日の目標</div>
          <div class="kpi-value">${todayChunks} <span style="font-size:0.85rem;font-weight:600;color:var(--text-muted)">/ ${goal}</span></div>
          <div class="kpi-sub">${todayChunks >= goal ? '目標達成！🎉' : `あと ${goal - todayChunks} チャンク`}</div>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-icon-box" style="background:var(--warn-soft)">🔥</div>
        <div>
          <div class="kpi-label">連続学習ストリーク</div>
          <div class="kpi-value">${streak}日</div>
          <div class="kpi-sub">今日 ${today.plays}再生 / ${today.shadows}録音</div>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-icon-box" style="background:var(--accent-soft)">🎙️</div>
        <div>
          <div class="kpi-label">累計トレーニング</div>
          <div class="kpi-value">${totalMinutes}分</div>
          <div class="kpi-sub">総再生 ${totals.plays}回 ・ シャドウイング ${totals.shadows}回</div>
        </div>
      </div>
    `;

    // 2. 14-day Activity Chart
    const days = storage.getLast14Days();
    const maxVal = Math.max(5, ...days.map((d) => d.chunks));
    this.els.barChart.innerHTML = days
      .map((d) => {
        const pct = Math.max(4, Math.round((d.chunks / maxVal) * 100));
        const cls = d.isToday && d.chunks > 0 ? 'is-today' : d.chunks > 0 ? 'has-data' : '';
        return `
          <div class="bar-col" title="${d.key} (${d.weekday}): ${d.chunks}チャンク / ${d.plays}再生 / ${d.shadows}録音">
            <span class="bar-val">${d.chunks || ''}</span>
            <div class="bar-fill ${cls}" style="height: ${pct}%"></div>
            <span class="bar-label">${d.label.split('/')[1]}</span>
          </div>
        `;
      })
      .join('');

    // 3. US / UK Balance
    const usPlays = totals.usPlays || 0;
    const ukPlays = totals.ukPlays || 0;
    const sumPlays = usPlays + ukPlays;
    const usPct = sumPlays ? Math.round((usPlays / sumPlays) * 100) : 50;
    const ukPct = sumPlays ? 100 - usPct : 50;
    this.els.balanceLabel.textContent = `合計 ${sumPlays}回再生`;
    this.els.balanceViz.innerHTML = `
      <div class="balance-bar-track">
        <div class="balance-us" style="width:${usPct}%"></div>
        <div class="balance-uk" style="width:${ukPct}%"></div>
      </div>
      <div class="balance-legend">
        <span>🇺🇸 US: ${usPlays}回 (${sumPlays ? usPct : 0}%)</span>
        <span>🇬🇧 UK: ${ukPlays}回 (${sumPlays ? ukPct : 0}%)</span>
      </div>
    `;

    // 4. Status Breakdown
    this.els.statusBreakdown.innerHTML = [
      { label: '習得済', count: mastered, color: 'var(--success)' },
      { label: '練習中', count: learning, color: 'var(--warn)' },
      { label: '未学習', count: untouched, color: 'var(--text-muted)' },
    ]
      .map((row) => {
        const pct = Math.round((row.count / total) * 100);
        return `
          <div class="breakdown-row">
            <span style="width:48px;font-weight:700;">${row.label}</span>
            <div class="breakdown-track">
              <div class="breakdown-fill" style="width:${pct}%;background:${row.color}"></div>
            </div>
            <span style="width:52px;text-align:right;font-weight:700;">${row.count}件</span>
          </div>
        `;
      })
      .join('');

    // 5. Category Mastery Grid
    this.els.catGrid.innerHTML = CATEGORIES.map((cat) => {
      const items = all.filter((c) => c.category === cat.id);
      const done = items.filter((c) => storage.getChunkProgress(c.id).status === 'mastered').length;
      const inProg = items.filter((c) => storage.getChunkProgress(c.id).status === 'learning').length;
      const pct = items.length ? Math.round((done / items.length) * 100) : 0;
      return `
        <div class="cat-prog-card">
          <div class="cat-prog-top">
            <span>${cat.icon} ${escapeHtml(cat.label)}</span>
            <span>${pct}%</span>
          </div>
          <div class="cat-prog-bar">
            <div class="cat-prog-fill" style="width:${pct}%;background:${cat.color}"></div>
          </div>
          <div class="cat-prog-foot">
            <span>習得 ${done}/${items.length} ・ 練習中 ${inProg}</span>
            <button type="button" class="btn-link" data-cat-id="${cat.id}">練習する →</button>
          </div>
        </div>
      `;
    }).join('');

    // 6. Recent History
    const hist = storage.state.history.slice(0, 15);
    if (!hist.length) {
      this.els.historyList.innerHTML = `<li style="color:var(--text-muted);font-size:0.85rem;padding:8px 0;">まだ練習履歴がありません。「音声・シャドウイング練習」タブで最初のチャンクを再生してみましょう！</li>`;
    } else {
      this.els.historyList.innerHTML = hist
        .map((h) => {
          const flag = h.accent === 'uk' ? '🇬🇧' : '🇺🇸';
          return `
            <li class="history-item" data-chunk-id="${h.chunkId}">
              <div class="history-left">
                <span>${flag}</span>
                <span class="history-chunk">${escapeHtml(h.chunkText)}</span>
                <span class="badge-soft">${formatHistoryType(h.type)}</span>
              </div>
              <span class="history-time">${formatRelativeTime(h.ts)}</span>
            </li>
          `;
        })
        .join('');
    }
  }
}
