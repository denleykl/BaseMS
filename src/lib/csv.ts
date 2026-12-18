const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/**
 * Prefixes cells a spreadsheet would execute. Leading spaces are ignored because
 * Excel and Sheets trim them when a file is imported.
 */
export function neutralizeFormula(text: string): string {
  return FORMULA_TRIGGER.test(text) || /^ +[=+\-@]/.test(text) ? `'${text}` : text;
}

export function csvCell(value: string | number | boolean | Date | null | undefined): string {
  if (value === null || value === undefined) return "";
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const safe = typeof value === "string" ? neutralizeFormula(raw) : raw;
  return /[",\r\n\t]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(
  header: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | Date | null | undefined>>,
): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = "CsvParseError";
  }
}

export interface CsvRow {
  /** 1-based line in the source file where the row starts. */
  line: number;
  cells: string[];
}

/** RFC 4180 parser: quoted fields, doubled quotes, embedded newlines, CRLF or LF, optional BOM. */
export function parseCsv(input: string): CsvRow[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let afterQuote = false;
  let line = 1;
  let rowLine = 1;

  const endRow = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0]?.trim() !== "") rows.push({ line: rowLine, cells });
    cells = [];
    cell = "";
    afterQuote = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (char === "\n") line += 1;
        cell += char;
      }
      continue;
    }
    if (char === ",") {
      cells.push(cell);
      cell = "";
      afterQuote = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      endRow();
      line += 1;
      rowLine = line;
    } else if (char === '"' && cell === "" && !afterQuote) {
      quoted = true;
    } else if (afterQuote) {
      throw new CsvParseError("Unexpected character after a closing quote", line);
    } else {
      cell += char;
    }
  }
  if (quoted) throw new CsvParseError("A quoted field is never closed", rowLine);
  if (cell !== "" || cells.length > 0) endRow();
  return rows;
}
