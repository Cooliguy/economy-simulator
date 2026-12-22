import getFlag from "./getFlag";

/**
 * Seasonal logo artwork (public/img/brand/*-{season}.png).
 *
 *   halloween: October
 *   winter:    December, January, February
 *   spring:    March, April, May
 *   summer:    June, July, August
 *   (none):    September and November use the standard blue logo
 *
 * Override with the "logoSeason" flag in config.json: "auto" (default), "none" (always the standard logo),
 * or one of "halloween" | "winter" | "spring" | "summer" to force a variant (e.g. for an event).
 */
export const SEASONS = ['halloween', 'winter', 'spring', 'summer'];

export const seasonForDate = (date) => {
  const month = date.getMonth() + 1; // 1-12, in the visitor's local time
  if (month === 10) return 'halloween';
  if (month === 12 || month <= 2) return 'winter';
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  return null;
};

export const getSeason = (date = new Date()) => {
  const forced = getFlag('logoSeason', 'auto');
  if (forced === 'none') return null;
  if (SEASONS.includes(forced)) return forced;
  return seasonForDate(date);
};

/** Paths of the logo images for a season (null = standard logo). */
export const logoAssets = (season) => {
  const suffix = season ? '-' + season : '';
  return {
    icon: `/img/brand/icon${suffix}.png`,
    wordmark: `/img/brand/wordmark${suffix}.png`,
    full: `/img/brand/logo${suffix}.png`,
  };
};
