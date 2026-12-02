// Calendar days as 'YYYY-MM-DD' text, computed in UTC so no time zone moves a day.

const DAY_MS = 86_400_000;

export const parseDay = (text) => Date.UTC(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10)));
export const formatDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (text, days) => formatDay(parseDay(text) + days * DAY_MS);
export const daysBetween = (from, to) => Math.round((parseDay(to) - parseDay(from)) / DAY_MS);
/** 0 = Monday … 6 = Sunday. */
export const weekday = (text) => (new Date(parseDay(text)).getUTCDay() + 6) % 7;
export const mondayOf = (text) => addDays(text, -weekday(text));
/** Every day in a half-open window [start, end). */
export function daysIn(start, end) {
  const out = [];
  for (let day = start; day < end; day = addDays(day, 1)) out.push(day);
  return out;
}
export const inWindow = (day, window) => day >= window.start && day < window.end;
export const dayOfYear = (text) => daysBetween(`${text.slice(0, 4)}-01-01`, text);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "7 March 2011" */
export const longDay = (text) => `${Number(text.slice(8, 10))} ${MONTHS[Number(text.slice(5, 7)) - 1]} ${text.slice(0, 4)}`;
/** "March 2011" */
export const monthName = (text) => `${MONTHS[Number(text.slice(5, 7)) - 1]} ${text.slice(0, 4)}`;
export const firstOfMonth = (text) => `${text.slice(0, 7)}-01`;
export function addMonths(text, months) {
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7)) - 1 + months;
  return formatDay(Date.UTC(year + Math.floor(month / 12), ((month % 12) + 12) % 12, 1));
}
