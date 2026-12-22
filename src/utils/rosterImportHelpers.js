import {
  normalizeDateOfBirth,
  normalizeGender,
  normalizeStudentName,
  parsePastedRosterText,
} from './rosterHelpers.js';

function cleanParentName(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim().replace(/\s+/g, ' ');
}

/**
 * Normalizes a raw phone value from CSV/Excel (including numbers where Excel stripped leading 0).
 */
export function normalizeImportedGhanaPhone(raw) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  if (!str) return '';
  // Remove scientific notation or trailing .0 from numeric Excel cells
  if (/^\d+\.0+$/.test(str)) {
    str = str.replace(/\.0+$/, '');
  }
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 9 && /^[235]/.test(digits)) {
    return `0${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('233')) {
    return `0${digits.slice(3)}`;
  }
  return str.replace(/[^\d+\s-]/g, '').trim();
}

function unwrapExcelCellValue(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part?.text || '').join('');
    }
    if ('result' in val && val.result !== undefined) {
      return unwrapExcelCellValue(val.result);
    }
    if ('text' in val && val.text !== undefined) {
      return String(val.text);
    }
    return '';
  }
  return String(val);
}

/**
 * RFC-4180 aware CSV / TSV / semicolon line splitter.
 */
export function parseDelimitedRows(text) {
  if (typeof text !== 'string') return [];
  const cleaned = text.replace(/^\uFEFF/, '');
  const nonEmptyLines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length === 0) return [];

  // Detect primary delimiter from first 5 lines
  const sample = nonEmptyLines.slice(0, 5).join('\n');
  const tabCount = (sample.match(/\t/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;

  let delimiter = ',';
  if (tabCount > 0 && tabCount >= commaCount && tabCount >= semiCount) {
    delimiter = '\t';
  } else if (semiCount > commaCount) {
    delimiter = ';';
  }

  const rows = [];
  for (const line of nonEmptyLines) {
    const cells = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    rows.push(cells);
  }
  return rows;
}

function detectHeaderColumns(headerRow = []) {
  const map = {
    fullName: -1,
    surname: -1,
    firstName: -1,
    gender: -1,
    dob: -1,
    parentName: -1,
    parentPhone: -1,
    serial: -1,
  };
  let matches = 0;

  headerRow.forEach((rawCell, idx) => {
    const h = String(rawCell || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s/]/g, ' ')
      .replace(/\s+/g, ' ');
    if (!h) return;

    if (map.serial === -1 && /^(s\s*\/?\s*n|no|#|num|number|id|index)$/.test(h)) {
      map.serial = idx;
      matches += 1;
    } else if (map.parentPhone === -1 && /(phone|tel|mobile|contact|whatsapp|parent.*num|guardian.*num)/.test(h)) {
      map.parentPhone = idx;
      matches += 1;
    } else if (map.parentName === -1 && /(parent|guardian|father|mother|next of kin)/.test(h)) {
      map.parentName = idx;
      matches += 1;
    } else if (map.dob === -1 && /(dob|birth|d o b)/.test(h)) {
      map.dob = idx;
      matches += 1;
    } else if (map.gender === -1 && /(gender|sex|m\s*\/\s*f)/.test(h)) {
      map.gender = idx;
      matches += 1;
    } else if (map.surname === -1 && /(surname|last name|family name)/.test(h)) {
      map.surname = idx;
      matches += 1;
    } else if (map.firstName === -1 && /(first name|other name|given name|forename)/.test(h)) {
      map.firstName = idx;
      matches += 1;
    } else if (map.fullName === -1 && /(name|learner|student|pupil|candidate)/.test(h)) {
      map.fullName = idx;
      matches += 1;
    }
  });

  const hasNameCol = map.fullName !== -1 || map.surname !== -1 || map.firstName !== -1;
  return hasNameCol && matches >= 1 ? map : null;
}

function looksLikePhone(val) {
  const digits = String(val || '').replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 13 && /^(0|233|[235])/.test(digits);
}

/**
 * Converts a 2D table of strings (from ExcelJS or CSV/TSV) into clean roster import entries.
 */
export function parseTabularRosterRows(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const cleanedRows = rows
    .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
    .filter((r) => r.some((c) => c.length > 0));
  if (cleanedRows.length === 0) return [];

  // Search top 3 rows for a header row (handles Excel sheets with a title banner on row 1)
  let headerIdx = -1;
  let colMap = null;
  for (let i = 0; i < Math.min(3, cleanedRows.length); i += 1) {
    const candidate = detectHeaderColumns(cleanedRows[i]);
    if (candidate) {
      headerIdx = i;
      colMap = candidate;
      break;
    }
  }

  const dataRows = headerIdx >= 0 ? cleanedRows.slice(headerIdx + 1) : cleanedRows;
  const results = [];

  for (const cells of dataRows) {
    if (colMap) {
      let rawName = '';
      if (colMap.fullName !== -1) {
        rawName = cells[colMap.fullName] || '';
      } else {
        const sName = colMap.surname !== -1 ? cells[colMap.surname] || '' : '';
        const fName = colMap.firstName !== -1 ? cells[colMap.firstName] || '' : '';
        rawName = `${sName} ${fName}`.trim();
      }
      const name = normalizeStudentName(rawName.replace(/^\d{1,3}[\.\)\-:\s]+/, ''));
      if (!name) continue;
      const gender = colMap.gender !== -1 ? normalizeGender(cells[colMap.gender]) : 'U';
      const dateOfBirth = colMap.dob !== -1 ? normalizeDateOfBirth(cells[colMap.dob]) : '';
      const parentName = colMap.parentName !== -1 ? cleanParentName(cells[colMap.parentName]) : '';
      const parentPhone =
        colMap.parentPhone !== -1 ? normalizeImportedGhanaPhone(cells[colMap.parentPhone]) : '';
      results.push({ name, gender, dateOfBirth, parentName, parentPhone });
      continue;
    }

    // Headerless row inference: skip leading S/N column if col 0 is pure small integer
    let startIdx = 0;
    if (cells.length >= 2 && /^\d{1,3}\.?$/.test(cells[0])) {
      startIdx = 1;
    }
    const rawName = cells[startIdx] || '';
    const name = normalizeStudentName(rawName.replace(/^\d{1,3}[\.\)\-:\s]+/, ''));
    if (!name) continue;

    let gender = 'U';
    let dateOfBirth = '';
    let parentName = '';
    let parentPhone = '';

    for (let c = startIdx + 1; c < cells.length; c += 1) {
      const val = cells[c];
      if (!val) continue;
      if (gender === 'U' && normalizeGender(val) !== 'U') {
        gender = normalizeGender(val);
      } else if (!dateOfBirth && normalizeDateOfBirth(val)) {
        dateOfBirth = normalizeDateOfBirth(val);
      } else if (!parentPhone && looksLikePhone(val)) {
        parentPhone = normalizeImportedGhanaPhone(val);
      } else if (!parentName) {
        parentName = cleanParentName(val);
      }
    }

    results.push({ name, gender, dateOfBirth, parentName, parentPhone });
  }

  return results;
}

/**
 * Smart unified parser for pasted text (supports plain WhatsApp lists, tab/comma tables with headers, or multi-column Excel copy/paste).
 */
export function parseBulkRosterInput(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const hasMultiColumn = lines.some((l) => l.includes('\t') || (l.match(/,/g) || []).length >= 2 || (l.match(/;/g) || []).length >= 1);

  if (hasMultiColumn) {
    const rows = parseDelimitedRows(trimmed);
    const structured = parseTabularRosterRows(rows);
    if (structured.length > 0) return structured;
  }

  return parsePastedRosterText(trimmed).map((item) => ({
    name: item.name,
    gender: item.gender,
    dateOfBirth: '',
    parentName: '',
    parentPhone: '',
  }));
}

/**
 * Parses an uploaded `.xlsx`, `.csv`, `.tsv`, or `.txt` File in the browser.
 */
export async function parseRosterUploadFile(file) {
  if (!file) throw new Error('No file selected.');
  const lowerName = String(file.name || '').toLowerCase();

  if (lowerName.endsWith('.xls')) {
    throw new Error(
      'Legacy .xls format is not supported directly. Please save the spreadsheet as .xlsx or .csv in Excel and try again.'
    );
  }

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt')) {
    const text = await file.text();
    const entries = parseBulkRosterInput(text);
    if (entries.length === 0) {
      throw new Error('No learner names could be detected in this file.');
    }
    return entries;
  }

  if (lowerName.endsWith('.xlsx')) {
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    const buffer = await file.arrayBuffer();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new Error('The Excel workbook contains no sheets.');
    }

    const rows = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const vals = [];
      const colCount = Math.max(row.cellCount, row.actualCellCount, 1);
      for (let c = 1; c <= Math.min(colCount, 20); c += 1) {
        vals.push(unwrapExcelCellValue(row.getCell(c).value).trim());
      }
      if (vals.some((v) => v.length > 0)) {
        rows.push(vals);
      }
    });

    const entries = parseTabularRosterRows(rows);
    if (entries.length === 0) {
      throw new Error('No learner rows were found in the first sheet of this Excel file.');
    }
    return entries;
  }

  throw new Error('Unsupported file format. Upload an .xlsx, .csv, .tsv, or .txt file.');
}

/**
 * Partitions parsed import entries into new entries, existing matches (for optional detail fill), and in-batch duplicates.
 */
export function classifyBulkImportEntries(entries = [], existingRows = []) {
  const existingNameSet = new Set(
    (Array.isArray(existingRows) ? existingRows : [])
      .map((r) => normalizeStudentName(r?.name))
      .filter(Boolean)
  );
  const seenBatch = new Set();

  const newEntries = [];
  const matchingExisting = [];
  let inBatchDuplicateCount = 0;

  for (const item of entries) {
    const cleanName = normalizeStudentName(item?.name);
    if (!cleanName) continue;
    if (seenBatch.has(cleanName)) {
      inBatchDuplicateCount += 1;
      continue;
    }
    seenBatch.add(cleanName);

    const normalized = {
      name: cleanName,
      gender: normalizeGender(item?.gender),
      dateOfBirth: normalizeDateOfBirth(item?.dateOfBirth),
      parentName: cleanParentName(item?.parentName),
      parentPhone: normalizeImportedGhanaPhone(item?.parentPhone),
    };

    if (existingNameSet.has(cleanName)) {
      matchingExisting.push(normalized);
    } else {
      newEntries.push(normalized);
    }
  }

  return {
    newEntries,
    matchingExisting,
    inBatchDuplicateCount,
  };
}

/**
 * Downloads a ready-to-fill `.xlsx` Class Roster Import template using ExcelJS.
 */
export async function downloadRosterImportTemplate(className = 'Class') {
  const ExcelJS = (await import('exceljs')).default;
  const { saveAs } = await import('file-saver');

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Class Roster');
  ws.columns = [
    { header: 'Learner Name', key: 'name', width: 30 },
    { header: 'Gender (M/F)', key: 'gender', width: 14 },
    { header: 'Date of Birth (YYYY-MM-DD)', key: 'dob', width: 24 },
    { header: 'Parent / Guardian Name', key: 'parentName', width: 26 },
    { header: 'Parent Phone', key: 'parentPhone', width: 18 },
  ];

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF065F46' },
  };

  ws.addRow({
    name: 'ABUSA BLESS',
    gender: 'F',
    dob: '2014-05-12',
    parentName: 'Mr. Abusa Kwame',
    parentPhone: '0244123456',
  });
  ws.addRow({
    name: 'MENSAH KOFI',
    gender: 'M',
    dob: '2014-09-23',
    parentName: 'Madam Ama Mensah',
    parentPhone: '0551987654',
  });

  // Format phone column as text so Excel keeps leading zeros
  ws.getColumn('parentPhone').numFmt = '@';

  const buf = await wb.xlsx.writeBuffer();
  const safeClass = String(className || 'Class').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
  saveAs(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `WebSBA_Roster_Template_${safeClass || 'Class'}.xlsx`
  );
}
