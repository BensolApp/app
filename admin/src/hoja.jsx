import { useEffect, useRef, useState } from 'preact/hooks';

// Hoja (R4, MEM-015): rejilla tipo Excel para presupuesto y certificaciones. La rejilla
// (AG Grid, rejilla.js) se carga solo al abrir una hoja. Teclado: flechas, Intro (edita y
// baja), Tab (siguiente), Esc (deshace la celda) y Ctrl+V pega una columna copiada de Excel.
// Regla 7: con editable=false ninguna columna se edita ni se pega, digan lo que digan las cols.
// La hoja no escribe nada: alEditar([{ id, campo, texto }], saltados al pegar) avisa a la pantalla, que valida
// y solo guarda cuando el usuario pulsa Guardar.
// filas: [{ id, _tipo?: 'cap' | 'sub' }] · total: fila fija de abajo · alto: llena su caja
// (si no, crece con las filas) · alSel(id): fila enfocada · csv: nombre del archivo de exportar.
let carga;
const rejilla = () => (carga ||= import('./rejilla.js'));

// Número en formato español o tal cual lo copia Excel: «1.234,5», «12,5 %», «1234.5».
// Con «,» y «.» a la vez, el último es el decimal («1,234.5» = 1234,5); con uno solo, lectura española.
export const numEs = (t) => {
  let s = String(t ?? '').replace(/[\s\u00a0€%]/g, '');
  if (s === '') return '';
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const v = Number(s);
  return Number.isFinite(v) ? v : NaN;
};

// der: cifra a la derecha (sin el tipo «rightAligned», que trae el editor numérico y no admite la coma)
const prep = (cols, editable, yo) => cols.map(({ der, ...c }) => {
  const ed = editable && c.editable;
  return {
    ...c,
    headerClass: der ? 'ag-right-aligned-header' : undefined,
    editable: ed ? (p) => !p.node.rowPinned && !p.data._tipo && (typeof c.editable !== 'function' || c.editable(p)) : false,
    // el editor abre con el valor en formato español (coma decimal); abrir y cerrar sin tocar no cambia nada
    cellEditorParams: ed ? { useFormatter: true } : undefined,
    valueSetter: ed ? (p) => {
      const antes = c.valueFormatter ? c.valueFormatter({ value: p.oldValue, data: p.data }) : String(p.oldValue ?? '');
      if (String(p.newValue ?? '') !== antes) yo.current.alEditar([{ id: p.data.id, campo: c.field, texto: p.newValue }]);
      return false;
    } : undefined,
    cellClass: (p) => [der ? 'ag-right-aligned-cell' : '', ed && !p.data._tipo && !p.node.rowPinned ? 'hoja-edit' : '', typeof c.cellClass === 'function' ? c.cellClass(p) : c.cellClass || ''].join(' '),
  };
});

export function Hoja({ filas, cols, total, editable = false, alEditar, alSel, alto, csv, etiqueta }) {
  const caja = useRef();
  const api = useRef();
  const yo = useRef();
  yo.current = { filas, cols, total, editable, alEditar, alSel };
  const [error, setError] = useState('');

  useEffect(() => {
    let vivo = true;
    rejilla().then(({ createGrid, tema }) => {
      if (!vivo || !caja.current) return;
      const y = yo.current;
      api.current = createGrid(caja.current, {
        theme: tema, columnDefs: prep(y.cols, y.editable, yo), rowData: y.filas, pinnedBottomRowData: y.total ? [y.total] : [],
        getRowId: (p) => String(p.data.id),
        getRowClass: (p) => (p.data && p.data._tipo ? 'hoja-' + p.data._tipo : ''),
        domLayout: alto ? 'normal' : 'autoHeight',
        defaultColDef: { sortable: false, resizable: true, suppressMovable: true, suppressHeaderMenuButton: true, cellDataType: false, cellEditor: 'agTextCellEditor' },
        enterNavigatesVertically: true, enterNavigatesVerticallyAfterEdit: true, stopEditingWhenCellsLoseFocus: true, suppressColumnVirtualisation: true,
        overlayNoRowsTemplate: '<span>Sin partidas</span>',
        onCellFocused: (e) => {
          if (e.rowIndex == null || e.rowPinned || !yo.current.alSel) return;
          const r = api.current && api.current.getDisplayedRowAtIndex(e.rowIndex);
          if (r && r.data && !r.data._tipo) yo.current.alSel(r.data.id);
        },
      });
    }).catch((e) => setError('No se pudo cargar la hoja: ' + ((e && e.message) || e)));
    return () => { vivo = false; if (api.current) api.current.destroy(); api.current = null; };
  }, []);
  useEffect(() => { if (api.current) api.current.updateGridOptions({ rowData: filas, pinnedBottomRowData: total ? [total] : [] }); }, [filas, total]);
  useEffect(() => { if (api.current) api.current.updateGridOptions({ columnDefs: prep(cols, editable, yo) }); }, [editable]);

  // Pegar una columna de Excel desde la celda enfocada hacia abajo. Capítulos y subtotales se saltan
  // sin gastar valor; una partida no editable gasta su valor (no se corre a la fila siguiente) y se avisa.
  const pegar = (e) => {
    const a = api.current;
    if (!yo.current.editable || !a || a.getEditingCells().length) return;
    const f = a.getFocusedCell();
    if (!f || f.rowPinned) return;
    const col = f.column.getColDef();
    if (typeof col.editable !== 'function') return;
    const texto = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
    const vals = texto.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((l) => l.split('\t')[0]);
    e.preventDefault();
    const cambios = [];
    let saltados = 0;
    for (let i = f.rowIndex, k = 0; k < vals.length; i++) {
      const node = a.getDisplayedRowAtIndex(i);
      if (!node) break;
      if (node.data._tipo) continue;
      if (!col.editable({ node, data: node.data, column: f.column, colDef: col })) { saltados++; k++; continue; }
      cambios.push({ id: node.data.id, campo: col.field, texto: vals[k++] });
    }
    if (cambios.length || saltados) yo.current.alEditar(cambios, saltados);
  };

  return (
    <div class={'hoja' + (alto ? ' hoja-llena' : '') + (editable ? ' hoja-editable' : ' hoja-lectura')} aria-label={etiqueta}>
      {error && <div class="aviso aviso-error">{error}</div>}
      <div class="hoja-rejilla" ref={caja} onPaste={editable ? pegar : undefined} />
      {csv && <div class="hoja-pie"><button type="button" class="btn btn-sec btn-peq exporta" onClick={() => api.current && api.current.exportDataAsCsv({ fileName: csv, columnSeparator: ';' })}>Exportar CSV</button></div>}
    </div>
  );
}
