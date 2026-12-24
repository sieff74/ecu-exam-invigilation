// Generates sample Excel files in ./sample-data for trying the system.
import ExcelJS from 'exceljs';
import fs from 'node:fs';

const COLLEGES = ['ENG', 'MED', 'SCI', 'BUS', 'LAW', 'ART', 'EDU', 'CS'];
const FIRST = ['Ahmed', 'Sara', 'Omar', 'Layla', 'Yousef', 'Mona', 'Khaled', 'Noor', 'Hassan', 'Rana', 'Faisal', 'Huda', 'Tariq', 'Dina', 'Sami', 'Reem', 'Ali', 'Maha', 'Ziad', 'Hala'];
const LAST = ['Al-Saleh', 'Haddad', 'Nasser', 'Khalil', 'Mansour', 'Farah', 'Aziz', 'Qasim', 'Rahman', 'Barakat', 'Hamdan', 'Jaber'];

fs.mkdirSync('sample-data', { recursive: true });
async function save(file, header, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(header).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  ws.columns.forEach((c) => { c.width = 18; });
  await wb.xlsx.writeFile(`sample-data/${file}`);
  console.log(`sample-data/${file}: ${rows.length} rows`);
}

// Hall map: 3 buildings × 5 floors × 2 halls
const halls = [];
let k = 0;
for (const b of ['A', 'B', 'C']) for (let f = 1; f <= 5; f++) for (let n = 1; n <= 2; n++) {
  halls.push([b, f, `${b}${f}0${n}`, [30, 40, 50, 60, 80][(f + n) % 5], COLLEGES[k++ % 8]]);
}
await save('hall-map.xlsx', ['Building', 'Floor', 'Hall', 'Capacity', 'College'], halls);

// Exam days: 4 days starting today
const day0 = new Date();
const days = [0, 1, 2, 3].map((d) => new Date(day0.getTime() + d * 86400000));
const dm = (d) => `${d.getDate()}/${d.getMonth() + 1}`;

// Invigilators in the "matrix" layout: the name cell is coloured by college (no College column)
// and there is a 1 under each day the person works.
const FILL = { ENG: 'FFBFDBFE', MED: 'FFFECACA', SCI: 'FFBBF7D0', BUS: 'FFFDE68A', LAW: 'FFDDD6FE', ART: 'FFFBCFE8', EDU: 'FFA5F3FC', CS: 'FFD9D9D9' };
{
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('المعيدين');
  ws.addRow(['م', 'الاسم', ...days.map(dm)]).font = { bold: true };
  const used = new Set();
  let i = 0, n = 0;
  for (const c of COLLEGES) for (let j = 0; j < 10; j++) {
    let name;
    do { name = `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}`; i++; } while (used.has(name));
    used.add(name);
    n++;
    // each person works 3 of the 4 days
    const off = n % 4;
    const row = ws.addRow([n, name, ...days.map((_, k) => (k === off ? '' : 1))]);
    row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[c] } };
  }
  ws.getColumn(2).width = 24;
  await wb.xlsx.writeFile('sample-data/invigilators.xlsx');
  console.log(`sample-data/invigilators.xlsx: ${n} rows, ${days.length} day columns, colours instead of a College column`);
}

// Exam places & times: one Time column like "9:00-11:00"
const SUBJECTS = { ENG: 'Statics', MED: 'Anatomy', SCI: 'Physics I', BUS: 'Accounting', LAW: 'Civil Law', ART: 'Art History', EDU: 'Pedagogy', CS: 'Data Structures' };
const exams = [];
days.forEach((date, d) => {
  for (const [t, off] of [['9:00-11:00', 0], ['12:00-14:00', 1]]) {
    for (let h = 0; h < 12; h++) {
      const hall = halls[(h * 2 + d + off) % halls.length];
      exams.push([date.toLocaleDateString('en-CA'), t, hall[0], hall[2], hall[4], SUBJECTS[hall[4]]]);
    }
  }
});
await save('exam-schedule.xlsx', ['Date', 'Time', 'Building', 'Hall', 'College', 'Subject'], exams);
