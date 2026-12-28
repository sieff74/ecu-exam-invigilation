// ECU colleges and the exams office's Google Sheets. No database here: also used by the Vercel lookup.
export const DEFAULT_COLLEGES = [
  { name: 'كلية حاسبات', abbr: 'CS', color: '#00ff00' },
  { name: 'كلية بيطري', abbr: 'V', color: '#f1c232' },
  { name: 'كلية فنون', abbr: 'ART', color: '#ffccff' },
  { name: 'كلية تمريض', abbr: 'NUR', color: '#ff0000' },
  { name: 'كلية دراسات أدبية', abbr: 'L', color: '#bdd7ee' },
  { name: 'كلية إنسانيات', abbr: 'H', color: '#b7b7b7' },
  { name: 'كلية إعلام', abbr: 'MEDIA', color: '#3c78d8' },
  { name: 'كلية قانون', abbr: 'LAW', color: '#ff00ff' },
];
// The exams office's Google Sheets – linked from the first start, so everything loads by itself.
export const DEFAULT_SHEETS = {
  sheet_exam_url: 'https://docs.google.com/spreadsheets/d/1hSU8Aadqs_0l1nku5StWbr1kkV3DwTCu2XSXTfiyYoY/edit?usp=sharing',
  sheet_inv_url: 'https://docs.google.com/spreadsheets/d/1znUOnEzudWalNQzD_fnHke18Xnup8bGDqVjGaux5Qhg/edit?usp=sharing',
  public_sheet_link: 'https://docs.google.com/spreadsheets/d/1hSU8Aadqs_0l1nku5StWbr1kkV3DwTCu2XSXTfiyYoY/edit?usp=sharing',
};

// Days that are not counted at all (their committees are left out of every schedule and count), e.g. a day before
// the real exam period. Vercel can override this with the SKIP_DATES environment variable: 2026-12-23,2027-01-01
export const SKIP_DATES = ['2026-12-23'];
export const skipDates = () => new Set(
  (typeof process !== 'undefined' && process.env?.SKIP_DATES ? process.env.SKIP_DATES.split(',') : SKIP_DATES).map((d) => d.trim()).filter(Boolean));
