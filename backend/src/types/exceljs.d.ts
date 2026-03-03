declare module 'exceljs' {
  interface Worksheet {
    addRow(data: unknown[]): void;
    getRow(row: number): { font: unknown; [k: string]: unknown };
    views?: unknown[];
  }
  interface WorkbookInstance {
    addWorksheet(name: string, opts?: { views?: unknown[] }): Worksheet;
    xlsx: { writeBuffer(): Promise<ArrayBuffer> };
  }
  interface ExcelJSModule {
    Workbook: new () => WorkbookInstance;
  }
  const exceljs: ExcelJSModule;
  export default exceljs;
}
