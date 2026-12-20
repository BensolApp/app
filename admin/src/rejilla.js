// Rejilla tipo hoja (R4, BEN-SIS-MEM-015 §8 opción B): AG Grid Community sin React, solo
// los módulos que se usan. Se carga aparte con import() desde hoja.jsx: solo pesa en las
// pantallas de presupuesto y certificaciones. Colores con los tokens del panel (claro y oscuro).
import {
  createGrid, ModuleRegistry, ClientSideRowModelModule, TextEditorModule, PinnedRowModule,
  CellStyleModule, RowStyleModule, CsvExportModule, RowApiModule, themeQuartz,
} from 'ag-grid-community';

ModuleRegistry.registerModules([ClientSideRowModelModule, TextEditorModule, PinnedRowModule, CellStyleModule, RowStyleModule, CsvExportModule, RowApiModule]);

export const tema = themeQuartz.withParams({
  fontFamily: 'inherit', fontSize: 13, headerFontWeight: 600, rowHeight: 32, headerHeight: 34, spacing: 6,
  wrapperBorderRadius: 6, borderRadius: 4, cellHorizontalPadding: 10,
  backgroundColor: 'var(--papel)', foregroundColor: 'var(--tinta)', chromeBackgroundColor: 'var(--gris)',
  headerTextColor: 'var(--t2)', borderColor: 'var(--l2)', accentColor: 'var(--tinta)',
  oddRowBackgroundColor: 'var(--papel)', selectedRowBackgroundColor: 'var(--acento-cl)',
});

export { createGrid };
