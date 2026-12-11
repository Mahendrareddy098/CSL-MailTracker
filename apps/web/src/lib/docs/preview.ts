import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

export type DocumentPreviewPayload =
  | { kind: 'html'; html: string; warnings: string[] }
  | { kind: 'sheets'; sheets: { name: string; html: string }[]; truncated: boolean }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'unsupported' };

const MAX_PREVIEW_TEXT_BYTES = 512 * 1024;
const MAX_SHEETS = 10;
const MAX_SHEET_ROWS = 400;

function sanitizePreviewHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|form|meta|link|base)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|form|meta|link|base)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(\b(?:href|src)\s*=\s*)(["'])\s*(?:javascript|vbscript):[^"']*\2/gi,
      '$1$2#$2',
    )
    .replace(
      /(\bsrc\s*=\s*)(["'])\s*data:(?!image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,)[^"']*\2/gi,
      '$1$2#$2',
    );
}

export function classifyPreviewKind(
  filename: string,
  contentType: string,
): 'pdf' | 'image' | 'docx' | 'spreadsheet' | 'text' | 'other' {
  const lowerName = filename.toLowerCase();
  const lowerType = contentType.toLowerCase();

  if (lowerType.includes('pdf') || lowerName.endsWith('.pdf')) return 'pdf';
  if (lowerType.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(lowerName)) {
    return 'image';
  }
  if (
    lowerName.endsWith('.docx') ||
    lowerType.includes('wordprocessingml.document')
  ) {
    return 'docx';
  }
  if (
    /\.(xlsx|xls|csv|ods)$/i.test(lowerName) ||
    lowerType.includes('spreadsheetml') ||
    lowerType.includes('ms-excel') ||
    lowerType === 'text/csv'
  ) {
    return 'spreadsheet';
  }
  if (
    /\.(txt|md|markdown|json|log|xml|yaml|yml)$/i.test(lowerName) ||
    lowerType.startsWith('text/plain') ||
    lowerType === 'application/json'
  ) {
    return 'text';
  }
  return 'other';
}

export async function renderDocumentPreview(
  bytes: Buffer,
  filename: string,
  contentType: string,
): Promise<DocumentPreviewPayload> {
  const kind = classifyPreviewKind(filename, contentType);

  if (kind === 'docx') {
    const result = await mammoth.convertToHtml({ buffer: bytes });
    return {
      kind: 'html',
      html: sanitizePreviewHtml(result.value || '<p>(Empty document)</p>'),
      warnings: result.messages.map((m) => m.message).slice(0, 10),
    };
  }

  if (kind === 'spreadsheet') {
    const workbook = XLSX.read(bytes, { type: 'buffer' });
    let truncated = false;
    const sheetNames = workbook.SheetNames.slice(0, MAX_SHEETS);
    if (workbook.SheetNames.length > MAX_SHEETS) truncated = true;

    const sheets = sheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      if (!sheet) return { name, html: '<p>(Empty sheet)</p>' };
      const ref = sheet['!ref'];
      let targetSheet = sheet;
      if (ref) {
        const range = XLSX.utils.decode_range(ref);
        if (range.e.r - range.s.r + 1 > MAX_SHEET_ROWS) {
          truncated = true;
          const cappedRange = {
            s: range.s,
            e: { r: range.s.r + MAX_SHEET_ROWS - 1, c: range.e.c },
          };
          targetSheet = { ...sheet, '!ref': XLSX.utils.encode_range(cappedRange) };
        }
      }
      const rawHtml = XLSX.utils.sheet_to_html(targetSheet, { editable: false });
      const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      return {
        name,
        html: sanitizePreviewHtml(bodyMatch ? bodyMatch[1] : rawHtml),
      };
    });
    return { kind: 'sheets', sheets, truncated };
  }

  if (kind === 'text') {
    const truncated = bytes.length > MAX_PREVIEW_TEXT_BYTES;
    const slice = truncated ? bytes.subarray(0, MAX_PREVIEW_TEXT_BYTES) : bytes;
    return {
      kind: 'text',
      text: slice.toString('utf8'),
      truncated,
    };
  }

  return { kind: 'unsupported' };
}
