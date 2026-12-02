import { CHUNKS_PART_1 } from './chunks-part1.js';
import { CHUNKS_PART_2 } from './chunks-part2.js';

export const CATEGORIES = [
  { id: 'reactions', label: '相づち・リアクション', en: 'Reactions & Backchanneling', icon: '💬', color: '#2563eb' },
  { id: 'openers', label: '切り出し・つなぎ', en: 'Openers & Transitions', icon: '🔗', color: '#7c3aed' },
  { id: 'opinions', label: '意見・本音・同意', en: 'Opinions & Agreement', icon: '💡', color: '#d97706' },
  { id: 'requests', label: 'お願い・提案・誘い', en: 'Requests & Invitations', icon: '🤝', color: '#059669' },
  { id: 'emotions', label: '感情・驚き・共感', en: 'Emotions & Empathy', icon: '✨', color: '#db2777' },
  { id: 'daily', label: '日常動作・予定・時間', en: 'Daily Life & Plans', icon: '🕒', color: '#0891b2' },
  { id: 'mishaps', label: 'トラブル・フォロー', en: 'Mishaps & Follow-ups', icon: '🛟', color: '#ea580c' },
  { id: 'usuk', label: 'US・UK ローカル表現', en: 'US & UK Everyday Flavor', icon: '🌎', color: '#4f46e5' },
];

export const REGION_LABELS = {
  both: { label: 'US・UK 共通', badge: 'US/UK', cls: 'region-both' },
  us: { label: 'US 頻出', badge: '🇺🇸 US', cls: 'region-us' },
  uk: { label: 'UK 頻出', badge: '🇬🇧 UK', cls: 'region-uk' },
};

export const LEVEL_LABELS = {
  1: '基本',
  2: '定番',
  3: '上級',
};

export const BUILTIN_CHUNKS = [...CHUNKS_PART_1, ...CHUNKS_PART_2];

export function getCategoryMeta(categoryId) {
  return CATEGORIES.find((c) => c.id === categoryId) || {
    id: 'custom',
    label: 'マイチャンク',
    en: 'Custom Chunks',
    icon: '⭐',
    color: '#6366f1',
  };
}
