/**
 * Secuencias de energización del edificio FICTICIO F-301 — PLANTILLA GENÉRICA de práctica y registro.
 * ⚠️ No es un MOP real: el trabajo real SIEMPRE sigue el MOP oficial del sitio y del fabricante.
 *
 * Estructura MOP (DISENO §4.2): gate inicial H0 (prerrequisitos sí/no) → pasos acción / resultado esperado
 * (con puntos HOLD) → cierre. Orden forzado: no se marca el paso N sin el N−1.
 * Texto editable aquí. Si cambias pasos de una secuencia, SUBE su `revision` (los registros guardan
 * sequence_key + revision + orden; nunca un id de servidor).
 */

export type Fase = 'H0' | 'paso' | 'cierre';

export interface Paso {
  orden: number;
  fase: Fase;
  accion: string;
  esperado: string;
  hold?: boolean;
}

export interface Secuencia {
  key: string;
  revision: number;
  nombre: string;
  resumen: string;
  aguasArriba: string | null;
  pasos: Paso[];
  abortar: { condiciones: string[]; regreso: string[] };
}

const H0_COMUN = (equipo: string): Paso[] => [
  { orden: 1, fase: 'H0', accion: `CONFIRMA permiso de trabajo vigente para ${equipo} (ficticio).`, esperado: 'Permiso firmado y a la mano. Sin permiso → no se sigue.' },
  { orden: 2, fase: 'H0', accion: 'VERIFICA LOTO: candados y tarjetas puestos, prueba de ausencia de voltaje hecha.', esperado: 'Cero voltaje medido con probador verificado antes y después (live-dead-live).' },
  { orden: 3, fase: 'H0', accion: 'CHECA que las pruebas previas del equipo estén completas y aceptadas.', esperado: 'Reportes de pruebas cerrados, sin pendientes abiertos.' },
  { orden: 4, fase: 'H0', accion: 'REVISA el área: puertas cerradas, sin herramienta adentro, PPE correcto para la categoría.', esperado: 'Área limpia y despejada; todos con el PPE indicado.' },
];

const renum = (pasos: Omit<Paso, 'orden'>[], desde: number): Paso[] => pasos.map((p, i) => ({ ...p, orden: desde + i }));

export const SECUENCIAS: Secuencia[] = [
  {
    key: 'energ-swgr',
    revision: 1,
    nombre: 'Energización Switchgear',
    resumen: 'Meter potencia al switchgear desde la acometida (ficticia) y dejar los alimentadores a UPS listos pero abiertos.',
    aguasArriba: null,
    pasos: [
      ...H0_COMUN('el switchgear'),
      ...renum([
        { fase: 'paso', accion: 'CONFIRMA que todos los breakers de salida están ABIERTOS y en posición de prueba/desconectado.', esperado: 'Indicadores en OPEN; ningún alimentador aguas abajo energizado.' },
        { fase: 'paso', accion: 'RETIRA LOTO del lado de entrada siguiendo el procedimiento de liberación.', esperado: 'Candados retirados por su dueño; registro de liberación firmado.', hold: true },
        { fase: 'paso', accion: 'CIERRA el breaker principal de entrada (ficticio M1).', esperado: 'Breaker principal en CLOSED; medidor muestra voltaje de fase dentro de rango.' },
        { fase: 'paso', accion: 'VERIFICA voltajes fase-fase y fase-tierra en el medidor del tablero.', esperado: 'Valores balanceados y dentro de tolerancia; sin alarmas en el relevador.', hold: true },
        { fase: 'paso', accion: 'REVISA con termografía/olfato/oído: nada raro en el tablero energizado.', esperado: 'Sin puntos calientes, olor a quemado ni zumbidos anormales.' },
        { fase: 'paso', accion: 'DEJA los alimentadores a UPS listos pero ABIERTOS (los cierra la secuencia de UPS).', esperado: 'Alimentadores en OPEN con etiqueta de «listo para UPS».' },
      ], 5),
      { orden: 11, fase: 'cierre', accion: 'ACTUALIZA etiquetas de estado y avisa al siguiente frente (UPS).', esperado: 'Tablero marcado ENERGIZADO; aviso dado y anotado en bitácora.' },
    ],
    abortar: {
      condiciones: ['Alarma o disparo del relevador de protección', 'Voltajes fuera de rango o desbalanceados', 'Olor a quemado, humo, arco o ruido anormal', 'Alguien entra al área sin autorización'],
      regreso: ['ABRE el breaker principal de entrada', 'Vuelve a poner LOTO según procedimiento', 'Avisa al supervisor y anota qué viste (registra un Problema)', 'No vuelvas a intentar sin revisión'],
    },
  },
  {
    key: 'energ-ups',
    revision: 1,
    nombre: 'Energización UPS + Baterías',
    resumen: 'Pasar el UPS de bypass a línea normal con baterías conectadas, sin carga crítica todavía.',
    aguasArriba: 'Switchgear del mismo lado en verde',
    pasos: [
      ...H0_COMUN('el UPS y su banco de baterías'),
      ...renum([
        { fase: 'paso', accion: 'CONFIRMA que el switchgear del mismo lado está energizado y su alimentador a UPS está listo.', esperado: 'Secuencia de SWGR en verde; alimentador listo y abierto.' },
        { fase: 'paso', accion: 'CIERRA el alimentador del switchgear hacia la entrada del UPS.', esperado: 'Voltaje presente en la entrada del UPS; pantalla del UPS enciende.', hold: true },
        { fase: 'paso', accion: 'VERIFICA en la pantalla del UPS: rectificador arriba, sin alarmas activas.', esperado: 'Estado normal del rectificador; lista de alarmas vacía.' },
        { fase: 'paso', accion: 'MIDE voltaje del banco de baterías antes de conectarlo.', esperado: 'Voltaje DC dentro del rango de la placa (ficticio).' },
        { fase: 'paso', accion: 'CIERRA el breaker de baterías.', esperado: 'UPS reporta baterías conectadas y cargando.', hold: true },
        { fase: 'paso', accion: 'TRANSFIERE de bypass a inversor según la pantalla del UPS.', esperado: 'UPS en línea normal (online), bypass disponible pero abierto.' },
        { fase: 'paso', accion: 'REVISA temperatura del cuarto y del banco de baterías.', esperado: 'Temperaturas dentro de rango; ventilación funcionando.' },
      ], 5),
      { orden: 12, fase: 'cierre', accion: 'ETIQUETA el UPS como energizado sin carga y avisa al frente de PDU.', esperado: 'Etiqueta puesta; aviso anotado en bitácora.' },
    ],
    abortar: {
      condiciones: ['Alarma crítica en la pantalla del UPS', 'Voltaje de baterías fuera de rango', 'Calentamiento o hinchazón de baterías, olor a electrolito', 'Transferencia que no completa'],
      regreso: ['Regresa el UPS a bypass de mantenimiento si es seguro', 'ABRE el breaker de baterías', 'ABRE el alimentador del switchgear', 'Pon LOTO y registra el Problema con lo que viste'],
    },
  },
  {
    key: 'energ-pdu',
    revision: 1,
    nombre: 'Energización PDU',
    resumen: 'Energizar el PDU desde su UPS y verificar salidas sin conectar racks todavía.',
    aguasArriba: 'UPS del mismo lado en verde',
    pasos: [
      ...H0_COMUN('el PDU'),
      ...renum([
        { fase: 'paso', accion: 'CONFIRMA que todos los breakers de salida del PDU están ABIERTOS.', esperado: 'Todas las salidas en OFF; ningún rack recibe potencia.' },
        { fase: 'paso', accion: 'CIERRA el breaker de salida del UPS hacia este PDU.', esperado: 'Voltaje presente en la entrada del PDU.', hold: true },
        { fase: 'paso', accion: 'CIERRA el breaker principal del PDU.', esperado: 'Medidor del PDU muestra voltaje en rango; sin alarmas.' },
        { fase: 'paso', accion: 'VERIFICA rotación de fases y voltajes en el medidor del PDU.', esperado: 'Rotación correcta y voltajes balanceados.', hold: true },
        { fase: 'paso', accion: 'CIERRA UNA salida de prueba y mide en su receptáculo/terminal.', esperado: 'Voltaje correcto en la salida de prueba; luego se vuelve a abrir.' },
      ], 5),
      { orden: 10, fase: 'cierre', accion: 'DEJA salidas abiertas y etiquetadas, avisa al frente de CDU/racks.', esperado: 'PDU energizado sin carga; aviso anotado en bitácora.' },
    ],
    abortar: {
      condiciones: ['Rotación de fases incorrecta', 'Alarma del medidor o disparo de breaker', 'Voltaje en una salida que debería estar abierta'],
      regreso: ['ABRE el breaker principal del PDU', 'ABRE el breaker de salida del UPS hacia el PDU', 'Pon LOTO y registra el Problema'],
    },
  },
  {
    key: 'energ-cdu',
    revision: 1,
    nombre: 'Arranque CDU',
    resumen: 'Energizar la CDU y arrancar su circuito de enfriamiento en modo de prueba, sin carga térmica.',
    aguasArriba: 'PDU que la alimenta en verde y bombas del cuarto mecánico listas',
    pasos: [
      ...H0_COMUN('la CDU'),
      ...renum([
        { fase: 'paso', accion: 'CONFIRMA circuito lleno y purgado (sin aire) según el reporte de llenado.', esperado: 'Presión estática en rango; reporte de purga firmado.' },
        { fase: 'paso', accion: 'REVISA visualmente mangueras y conexiones: cero fugas.', esperado: 'Sin goteo ni humedad en conexiones rápidas y válvulas.', hold: true },
        { fase: 'paso', accion: 'CIERRA la alimentación eléctrica de la CDU desde su PDU.', esperado: 'Controlador de la CDU enciende sin alarmas.' },
        { fase: 'paso', accion: 'ARRANCA la bomba en modo manual a velocidad baja.', esperado: 'Flujo y presión diferencial suben de forma estable.', hold: true },
        { fase: 'paso', accion: 'VERIFICA sensores: temperatura de suministro/retorno, flujo y detector de fugas.', esperado: 'Lecturas coherentes; detector de fugas en normal.' },
        { fase: 'paso', accion: 'PASA a modo automático con setpoint de prueba.', esperado: 'La CDU controla sola y mantiene el setpoint sin alarmas.' },
      ], 5),
      { orden: 11, fase: 'cierre', accion: 'DEJA la CDU corriendo en prueba y avisa a mecánicos/IT.', esperado: 'Estado anotado en bitácora con lecturas finales.' },
    ],
    abortar: {
      condiciones: ['Cualquier fuga de líquido', 'Alarma de detector de fugas', 'Presión o flujo inestable / cavitación', 'Alarma eléctrica del controlador'],
      regreso: ['PARA la bomba', 'ABRE la alimentación eléctrica de la CDU', 'Aísla con válvulas si hay fuga y contén el líquido', 'Registra el Problema con foto'],
    },
  },
];

export const SECUENCIA_POR_KEY = Object.fromEntries(SECUENCIAS.map((s) => [s.key, s])) as Record<string, Secuencia>;
