import { favouritesInTop, parseFavourites } from './score-check.js';

describe('score-check (F3.2 acceptance)', () => {
  it('reads exactly 3 different numbers from 1 to 10', () => {
    expect(parseFavourites('2,5,9', 10)).toEqual([2, 5, 9]);
    expect(parseFavourites(' 2 5; 9 ', 10)).toEqual([2, 5, 9]);
    expect(parseFavourites('2,2,9', 10)).toBeNull();
    expect(parseFavourites('2,5', 10)).toBeNull();
    expect(parseFavourites('0,5,9', 10)).toBeNull();
    expect(parseFavourites('2,5,11', 10)).toBeNull();
    expect(parseFavourites('a,b,c', 10)).toBeNull();
  });

  const scores = (values: number[]) => values.map((score, i) => ({ n: i + 1, score }));

  it('passes when the favourites are in the top 4', () => {
    expect(favouritesInTop(scores([90, 80, 10, 85, 20, 30, 40, 50, 60, 5]), [1, 2, 4])).toBe(true);
    expect(favouritesInTop(scores([90, 80, 10, 85, 20, 30, 40, 50, 60, 5]), [1, 2, 9])).toBe(true); // 9 is 4th
  });

  it('fails when a favourite is 5th or only tied with a non-favourite for 4th', () => {
    expect(favouritesInTop(scores([90, 80, 10, 85, 20, 30, 40, 50, 60, 5]), [1, 2, 8])).toBe(false);
    expect(favouritesInTop(scores([90, 80, 70, 60, 60, 0, 0, 0, 0, 0]), [1, 2, 5])).toBe(false);
  });
});
