import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import {
  addMinutes,
  compareMoments,
  daysInMonth,
  easter,
  formatDate,
  fromJulianDay,
  julianDay,
  minutesBetween,
  parseDate,
  weekday,
} from '../../src/core/julian.ts';

test('Julian day numbers at known days', () => {
  strictEqual(julianDay({ year: 1582, month: 10, day: 4 }), 2299160); // the last Julian day before the Gregorian reform
  strictEqual(julianDay({ year: 2000, month: 1, day: 1 }), 2451558); // Gregorian 14 January 2000
  strictEqual(julianDay({ year: 1495, month: 9, day: 16 }), 2267365);
  strictEqual(julianDay({ year: 1500, month: 2, day: 29 }), 2268992); // a leap day in the Julian calendar, not the Gregorian
  strictEqual(weekday(2299160), 'Thu');
  strictEqual(weekday(julianDay({ year: 1495, month: 11, day: 11 })), 'Wed');
});

test('every day from 1400 to 1600, counted month by month, agrees and round-trips', () => {
  let jd = julianDay({ year: 1400, month: 1, day: 1 });
  let w = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday(jd));
  for (let year = 1400; year <= 1600; year++) {
    for (let month = 1; month <= 12; month++) {
      for (let day = 1; day <= daysInMonth(year, month); day++) {
        const date = { year, month, day };
        strictEqual(julianDay(date), jd);
        deepStrictEqual(fromJulianDay(jd), date);
        strictEqual(weekday(jd), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][w]);
        deepStrictEqual(parseDate(formatDate(date)), date);
        jd++;
        w = (w + 1) % 7;
      }
    }
  }
});

test('Easter by the Julian computus: on a Sunday, between 22 March and 25 April', () => {
  deepStrictEqual(easter(1495), { year: 1495, month: 4, day: 19 });
  deepStrictEqual(easter(1492), { year: 1492, month: 4, day: 22 });
  deepStrictEqual(easter(2024), { year: 2024, month: 4, day: 22 }); // Gregorian 5 May 2024
  deepStrictEqual(easter(2025), { year: 2025, month: 4, day: 7 }); // Gregorian 20 April 2025
  for (let year = 1440; year <= 1530; year++) {
    const e = easter(year);
    strictEqual(weekday(julianDay(e)), 'Sun', String(year));
    const j = julianDay(e);
    strictEqual(j >= julianDay({ year, month: 3, day: 22 }) && j <= julianDay({ year, month: 4, day: 25 }), true, String(year));
  }
});

test('dates refused', () => {
  for (const bad of [
    { year: 1495, month: 2, day: 29 },
    { year: 1495, month: 4, day: 31 },
    { year: 1495, month: 13, day: 1 },
    { year: 1495, month: 0, day: 1 },
    { year: 0, month: 1, day: 1 },
    { year: 1495.5, month: 1, day: 1 },
  ]) {
    throws(() => julianDay(bad), RangeError, JSON.stringify(bad));
  }
  for (const text of ['1495-9-16', '1495-09-16T00:00', ' 1495-09-16', '1495-02-29', '14950-01-01']) {
    throws(() => parseDate(text), RangeError, text);
  }
  throws(() => fromJulianDay(0), RangeError);
  throws(() => fromJulianDay(1.5), RangeError);
});

test('the minute clock: across midnights, both ways', () => {
  const day = julianDay({ year: 1495, month: 9, day: 29 });
  deepStrictEqual(addMinutes({ day, minute: 1430 }, 20), { day: day + 1, minute: 10 });
  deepStrictEqual(addMinutes({ day, minute: 10 }, -20), { day: day - 1, minute: 1430 });
  deepStrictEqual(addMinutes({ day, minute: 0 }, 3 * 1440), { day: day + 3, minute: 0 });
  deepStrictEqual(addMinutes({ day, minute: 600 }, 0), { day, minute: 600 });
  strictEqual(minutesBetween({ day, minute: 1430 }, { day: day + 1, minute: 10 }), 20);
  strictEqual(minutesBetween({ day: day + 1, minute: 10 }, { day, minute: 1430 }), -20);
  strictEqual(compareMoments({ day, minute: 1439 }, { day: day + 1, minute: 0 }) < 0, true);
  strictEqual(compareMoments({ day, minute: 5 }, { day, minute: 5 }), 0);
  throws(() => addMinutes({ day, minute: 1440 }, 0), RangeError);
  throws(() => addMinutes({ day, minute: -1 }, 0), RangeError);
  throws(() => addMinutes({ day, minute: 0 }, 0.5), RangeError);
});
