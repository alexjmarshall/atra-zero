// Julian dates and the fiction's clock (Part 1, section 3; Part 4, section 2): the
// Julian day and the minute after local midnight. Integer arithmetic only, never the
// platform's `Date`, which is proleptic Gregorian (Part 11, section 7). The formulas
// are the checker's (design/zero-spec/check_spec.py: `jd`, `from_jd`, `wd`, `easter`),
// so the engine and the checker agree on every day; M0.2o's vectors test 33,306 days
// and 91 Easters against them.

/** A date in the Julian calendar. */
export interface JulianDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** The fiction's clock: a Julian day number and the minute after local midnight (0 to 1439). */
export interface Moment {
  readonly day: number;
  readonly minute: number;
}

export const MINUTES_PER_DAY = 1440;

/** The days of the week, as `weekday` numbers them. */
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const div = (a: number, b: number): number => Math.floor(a / b);
const mod = (a: number, b: number): number => a - b * Math.floor(a / b);

/** Days in a Julian month: February has 29 in every year divisible by four. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return mod(year, 4) === 0 ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

/** Refuses a date that isn't a real day of the Julian calendar, in years 1 to 9999. */
export function checkDate(date: JulianDate): void {
  const { year, month, day } = date;
  if (![year, month, day].every(Number.isSafeInteger)) throw new RangeError(`not a date: ${JSON.stringify(date)}`);
  if (year < 1 || year > 9999) throw new RangeError(`year ${year} outside 1 to 9999`);
  if (month < 1 || month > 12) throw new RangeError(`no month ${month}`);
  if (day < 1 || day > daysInMonth(year, month)) throw new RangeError(`no day ${day} in ${year}-${month}`);
}

/** The Julian day number of a Julian-calendar date. */
export function julianDay(date: JulianDate): number {
  checkDate(date);
  const { year: y, month: m, day: d } = date;
  const a = div(14 - m, 12);
  const y2 = y + 4800 - a;
  const m2 = m + 12 * a - 3;
  return d + div(153 * m2 + 2, 5) + 365 * y2 + div(y2, 4) - 32083;
}

/** The Julian-calendar date of a Julian day number. */
export function fromJulianDay(jd: number): JulianDate {
  if (!Number.isSafeInteger(jd)) throw new RangeError(`not a day number: ${jd}`);
  const c = jd + 32082;
  const d = div(4 * c + 3, 1461);
  const e = c - div(1461 * d, 4);
  const m = div(5 * e + 2, 153);
  const date = { year: d - 4800 + div(m, 10), month: mod(m + 2, 12) + 1, day: e - div(153 * m + 2, 5) + 1 };
  checkDate(date);
  return date;
}

/** The day of the week of a Julian day number. */
export function weekday(jd: number): Weekday {
  if (!Number.isSafeInteger(jd)) throw new RangeError(`not a day number: ${jd}`);
  return WEEKDAYS[mod(jd, 7)] as Weekday;
}

/** Easter Sunday of a year, by the Julian computus. */
export function easter(year: number): JulianDate {
  if (!Number.isSafeInteger(year) || year < 1 || year > 9999) throw new RangeError(`year ${year} outside 1 to 9999`);
  const a = mod(year, 4);
  const b = mod(year, 7);
  const c = mod(year, 19);
  const d = mod(19 * c + 15, 30);
  const e = mod(2 * a + 4 * b - d + 34, 7);
  return { year, month: div(d + e + 114, 31), day: mod(d + e + 114, 31) + 1 };
}

/** A date written `YYYY-MM-DD` (the specification's README, *Dates*). */
export function formatDate(date: JulianDate): string {
  checkDate(date);
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

/** Reads `YYYY-MM-DD`, refusing any other form and any day the Julian calendar lacks. */
export function parseDate(text: string): JulianDate {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m === null) throw new RangeError(`not a date: ${JSON.stringify(text)}`);
  const date = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  checkDate(date);
  return date;
}

/** Refuses a moment whose day isn't a whole number or whose minute is outside the day. */
export function checkMoment(moment: Moment): void {
  if (!Number.isSafeInteger(moment.day)) throw new RangeError(`not a day number: ${moment.day}`);
  if (!Number.isSafeInteger(moment.minute) || moment.minute < 0 || moment.minute >= MINUTES_PER_DAY) {
    throw new RangeError(`minute ${moment.minute} outside the day`);
  }
}

/** A moment moved by whole minutes, forward or back, across midnights as needed. */
export function addMinutes(moment: Moment, minutes: number): Moment {
  checkMoment(moment);
  if (!Number.isSafeInteger(minutes)) throw new RangeError(`not whole minutes: ${minutes}`);
  const total = moment.minute + minutes;
  return { day: moment.day + div(total, MINUTES_PER_DAY), minute: mod(total, MINUTES_PER_DAY) };
}

/** Negative if `a` is before `b`, zero if the same, positive if after. */
export function compareMoments(a: Moment, b: Moment): number {
  checkMoment(a);
  checkMoment(b);
  return a.day !== b.day ? a.day - b.day : a.minute - b.minute;
}

/** Whole minutes from `a` to `b`. */
export function minutesBetween(a: Moment, b: Moment): number {
  checkMoment(a);
  checkMoment(b);
  return (b.day - a.day) * MINUTES_PER_DAY + (b.minute - a.minute);
}
