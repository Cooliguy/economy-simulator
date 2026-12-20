let mockFlag = 'auto';
jest.mock('../lib/getFlag', () => ({ __esModule: true, default: (name, def) => (name === 'logoSeason' ? mockFlag : def) }));
const { seasonForDate, getSeason, logoAssets } = require('../lib/season');

const d = (month, day = 15) => new Date(2026, month - 1, day);

describe('seasonal logo', () => {
  afterEach(() => { mockFlag = 'auto'; });

  it('maps every month to the right season', () => {
    const expected = {
      1: 'winter', 2: 'winter', 3: 'spring', 4: 'spring', 5: 'spring', 6: 'summer', 7: 'summer',
      8: 'summer', 9: null, 10: 'halloween', 11: null, 12: 'winter',
    };
    for (const [month, season] of Object.entries(expected)) {
      expect(seasonForDate(d(Number(month)))).toBe(season);
    }
  });

  it('switches exactly at month boundaries', () => {
    expect(seasonForDate(new Date(2026, 8, 30, 23, 59))).toBe(null);
    expect(seasonForDate(new Date(2026, 9, 1, 0, 0))).toBe('halloween');
    expect(seasonForDate(new Date(2026, 9, 31, 23, 59))).toBe('halloween');
    expect(seasonForDate(new Date(2026, 10, 1, 0, 0))).toBe(null);
  });

  it('honours the logoSeason flag', () => {
    mockFlag = 'none';
    expect(getSeason(d(10))).toBe(null);
    mockFlag = 'summer';
    expect(getSeason(d(1))).toBe('summer');
    mockFlag = 'nonsense';
    expect(getSeason(d(10))).toBe('halloween');
  });

  it('builds asset paths', () => {
    expect(logoAssets(null).icon).toBe('/img/brand/icon.png');
    expect(logoAssets('winter').wordmark).toBe('/img/brand/wordmark-winter.png');
  });
});
