// @ts-check
import { formatClock, formatHalf } from './formatClock.js';
import { BANNERS } from '../sim/state.js';

const BANNER_LABELS = [
  '',
  'GOAL!',
  'OFFSIDE',
  'FOUL',
  'YELLOW CARD',
  'RED CARD',
  'THROW-IN',
  'GOAL KICK',
  'CORNER',
  'FREE KICK',
  'PENALTY',
  'HALF TIME',
  'FULL TIME',
  'ADVANTAGE',
];

/**
 * Create top-center DOM scoreboard overlay (hidden when match.enabled === 0).
 */
export function createScoreboard() {
  const wrap = document.createElement('div');
  wrap.style.position = 'fixed';
  wrap.style.top = '10px';
  wrap.style.left = '50%';
  wrap.style.transform = 'translateX(-50%)';
  wrap.style.zIndex = '20';
  wrap.style.pointerEvents = 'none';
  wrap.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  wrap.style.textAlign = 'center';
  wrap.style.display = 'none';

  const bar = document.createElement('div');
  bar.style.background = 'rgba(10, 16, 26, 0.82)';
  bar.style.color = '#f8fafc';
  bar.style.padding = '6px 14px';
  bar.style.borderRadius = '6px';
  bar.style.border = '1px solid rgba(255,255,255,0.18)';
  bar.style.fontSize = '14px';
  bar.style.fontWeight = '700';
  bar.style.letterSpacing = '0.5px';

  const bannerEl = document.createElement('div');
  bannerEl.style.marginTop = '4px';
  bannerEl.style.padding = '3px 10px';
  bannerEl.style.borderRadius = '4px';
  bannerEl.style.background = 'rgba(234, 179, 8, 0.92)';
  bannerEl.style.color = '#0f172a';
  bannerEl.style.fontSize = '12px';
  bannerEl.style.fontWeight = '800';
  bannerEl.style.display = 'none';

  wrap.appendChild(bar);
  wrap.appendChild(bannerEl);
  document.body.appendChild(wrap);

  let lastBarText = '';
  let lastBannerText = '';

  /**
   * @param {import('../sim/state.js').MatchState} state
   */
  function update(state) {
    const m = state.match;
    if (!m || m.enabled !== 1) {
      if (wrap.style.display !== 'none') wrap.style.display = 'none';
      return;
    }
    if (wrap.style.display !== 'block') wrap.style.display = 'block';

    const clockStr = formatClock(state.clock.gameSeconds, m.half, m.stoppageAdded);
    const halfStr = formatHalf(m.half);
    const nextBar = `TEAM A  ${state.score.A} - ${state.score.B}  TEAM B   |   ${halfStr} ${clockStr}`;
    if (nextBar !== lastBarText) {
      bar.textContent = nextBar;
      lastBarText = nextBar;
    }

    const bCode = m.bannerTimer > 0 ? m.banner : BANNERS.NONE;
    const bText = BANNER_LABELS[bCode] ?? '';
    if (bText !== lastBannerText) {
      bannerEl.textContent = bText;
      bannerEl.style.display = bText ? 'inline-block' : 'none';
      lastBannerText = bText;
    }
  }

  function destroy() {
    wrap.remove();
  }

  return { update, destroy };
}
