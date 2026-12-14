/** Renders a tabular report to .xlsx (exceljs) or .pdf (pdfkit, DejaVu font for Latin + Cyrillic). */
import { createRequire } from 'node:module';
import path from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

export type CellValue = string | number | null;

export interface ReportColumn {
  key: string;
  header: string;
  /** Relative width (Excel characters; also used proportionally in PDF). */
  width: number;
  align?: 'left' | 'right' | 'center';
}

export interface Report {
  title: string;
  subtitle?: string;
  columns: ReportColumn[];
  rows: Record<string, CellValue>[];
  /** Optional legend printed under the table (e.g. timesheet codes). */
  note?: string;
}

const require = createRequire(import.meta.url);
const fontDir = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const FONT = path.join(fontDir, 'DejaVuSansCondensed.ttf');
const FONT_BOLD = path.join(fontDir, 'DejaVuSansCondensed-Bold.ttf');

export async function renderXlsx(r: Report): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mehnat HR Portal';
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '), {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.addRow([r.title]).font = { bold: true, size: 14 };
  if (r.subtitle) ws.addRow([r.subtitle]).font = { italic: true, color: { argb: 'FF475569' } };
  ws.addRow([]);
  const headerRow = ws.addRow(r.columns.map((c) => c.header));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.alignment = { vertical: 'middle', wrapText: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF157031' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } };
  });
  for (const row of r.rows) {
    const x = ws.addRow(r.columns.map((c) => row[c.key] ?? ''));
    x.alignment = { vertical: 'top', wrapText: true };
  }
  r.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width;
    if (c.align) col.alignment = { horizontal: c.align, vertical: 'top', wrapText: true };
  });
  const headerIdx = headerRow.number;
  ws.views = [{ state: 'frozen', ySplit: headerIdx }];
  ws.autoFilter = { from: { row: headerIdx, column: 1 }, to: { row: headerIdx, column: r.columns.length } };
  if (r.note) {
    ws.addRow([]);
    ws.addRow([r.note]).font = { italic: true, color: { argb: 'FF475569' } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function renderPdf(r: Report): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28, bufferPages: true, info: { Title: r.title, Producer: 'Mehnat HR Portal' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('body', FONT);
    doc.registerFont('bold', FONT_BOLD);

    const left = doc.page.margins.left;
    const usable = doc.page.width - left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom - 14;
    const total = r.columns.reduce((s, c) => s + c.width, 0);
    const widths = r.columns.map((c) => (c.width / total) * usable);
    const fontSize = r.columns.length > 20 ? 6 : r.columns.length > 10 ? 7.5 : 8.5;
    const pad = 3;

    doc.font('bold').fontSize(13).fillColor('#0f172a').text(r.title, left, doc.page.margins.top);
    if (r.subtitle) doc.font('body').fontSize(9).fillColor('#475569').text(r.subtitle);
    doc.moveDown(0.6);

    const rowHeight = (cells: string[], font: string) => {
      doc.font(font).fontSize(fontSize);
      return Math.max(...cells.map((t, i) => doc.heightOfString(t || ' ', { width: widths[i] - pad * 2 }))) + pad * 2;
    };

    const drawRow = (cells: string[], y: number, h: number, header: boolean, shade: boolean) => {
      if (header) doc.rect(left, y, usable, h).fill('#157031');
      else if (shade) doc.rect(left, y, usable, h).fill('#f1f5f9');
      let x = left;
      doc.font(header ? 'bold' : 'body').fontSize(fontSize).fillColor(header ? '#ffffff' : '#0f172a');
      cells.forEach((t, i) => {
        doc.text(t, x + pad, y + pad, { width: widths[i] - pad * 2, align: header ? 'left' : r.columns[i].align ?? 'left' });
        x += widths[i];
      });
      doc.moveTo(left, y + h).lineTo(left + usable, y + h).lineWidth(0.3).strokeColor('#cbd5e1').stroke();
    };

    const headerCells = r.columns.map((c) => c.header);
    const headerH = rowHeight(headerCells, 'bold');
    let y = doc.y;
    drawRow(headerCells, y, headerH, true, false);
    y += headerH;

    r.rows.forEach((row, idx) => {
      const cells = r.columns.map((c) => (row[c.key] === null || row[c.key] === undefined ? '' : String(row[c.key])));
      const h = rowHeight(cells, 'body');
      if (y + h > bottom) {
        doc.addPage();
        y = doc.page.margins.top;
        drawRow(headerCells, y, headerH, true, false);
        y += headerH;
      }
      drawRow(cells, y, h, false, idx % 2 === 1);
      y += h;
    });
    if (r.rows.length === 0) {
      doc.font('body').fontSize(9).fillColor('#64748b').text("Ma'lumot yo'q.", left, y + 8);
      y += 24;
    }
    if (r.note) {
      if (y + 30 > bottom) {
        doc.addPage();
        y = doc.page.margins.top;
      }
      doc.font('body').fontSize(8).fillColor('#475569').text(r.note, left, y + 8, { width: usable });
    }

    const range = doc.bufferedPageRange();
    const stamp = new Date().toLocaleString('uz-UZ', { hour12: false });
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      // Writing inside the bottom margin would make pdfkit add a page; lift the margin temporarily.
      const marginBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('body').fontSize(7).fillColor('#94a3b8').text(
        `Mehnat HR Portal · ${stamp} · ${i + 1}/${range.count}`,
        left,
        doc.page.height - marginBottom + 6,
        { width: usable, align: 'right', lineBreak: false }
      );
      doc.page.margins.bottom = marginBottom;
    }
    doc.end();
  });
}
