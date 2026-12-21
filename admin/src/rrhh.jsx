// Personal y RRHH (#/personal, R7 · BEN-SIS-MEM-015 §3): plantilla, fichajes por revisar, registro de
// jornada, EPIs y documentos laborales bajo un módulo con pestañas. Mismas tablas, RPC y funciones de antes.
// Se carga aparte (import() desde app.jsx) para no engordar el paquete principal.
import { useState } from 'preact/hooks';
import { ControlHorario } from './control.jsx';
import { RegistroJornada } from './registro.jsx';
import { Personal } from './personal.jsx';
import { CosteHora } from './coste-hora.jsx';
import { esAdmin } from './datos.js';

export const PESTANAS = [['plantilla', 'Plantilla'], ['fichajes', 'Fichajes por revisar'], ['registro', 'Registro de jornada'], ['epis', 'EPIs'], ['documentos', 'Documentos laborales'], ['coste', 'Coste por hora']];

export function Rrhh({ base, vista, foco }) {
  // P1: documentos laborales y fichajes (ubicación GPS) siguen solo para Administración; el coste por hora
  // (MEM-016, son sueldos) también
  const pest = esAdmin() ? PESTANAS : PESTANAS.filter(([k]) => !['documentos', 'fichajes', 'registro', 'coste'].includes(k));
  const v = pest.some(([k]) => k === vista) ? vista : 'plantilla';
  const [sel, setSel] = useState(null);   // trabajador elegido: se mantiene entre pestañas
  return (
    <>
      <header class="cab">
        <div><h1>Personal y RRHH</h1><span class="sub">{esAdmin() ? 'Plantilla, fichajes, registro de jornada, EPIs, documentos laborales y coste por hora · solo Administración' : 'Plantilla y EPIs · solo lectura'}</span></div>
      </header>
      <nav class="pestanas pestanas-obra" aria-label="Personal y RRHH">
        {pest.map(([id, t]) => <a href={`#/personal/${id}`} class={v === id ? 'on' : ''} aria-current={v === id ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'fichajes' ? <ControlHorario base={base} />
        : v === 'registro' ? <RegistroJornada base={base} />
        : v === 'coste' ? <CosteHora base={base} foco={foco} />
        : <Personal base={base} foco={foco} vista={v === 'plantilla' ? '' : v} sel={sel} setSel={setSel} />}
    </>
  );
}
