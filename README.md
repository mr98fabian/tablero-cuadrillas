# Tablero de Cuadrillas · Project Frontier

Organigrama visual 2.5D para organizar a la gente de un proyecto de construcción eléctrica: quién está bajo quién, en qué edificio, y mover personas entre cuadrillas sin fricción. **No es nómina**: no hay tarifas, costos ni pagos.

- Vite + React + TypeScript · React Flow (`@xyflow/react`) + dagre · Zustand · IndexedDB · PWA (funciona sin conexión tras la primera carga).
- Sin backend. Los datos viven solo en el navegador del dispositivo donde se cargan.

## Instalar y correr local

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # compila a dist/
npm run preview    # sirve dist/ (aquí sí funciona el modo sin conexión)
```

## Desplegar en Vercel

**Opción A — desde la web (recomendada):**
1. Entra a https://vercel.com → **Add New… → Project**.
2. Importa el repositorio de GitHub de este proyecto.
3. Vercel detecta el preset **Vite** (build `npm run build`, salida `dist`). No cambies nada.
4. **Deploy**. La URL queda lista para abrir en cualquier PC o teléfono.

**Opción B — con el CLI:**
```bash
npx vercel login
npx vercel --prod
```

## Cargar la lista de gente

1. **Más → Cargar lista de gente**.
2. Baja la **plantilla CSV** y llénala en Excel, o sube tu propio archivo (`.xlsx` / `.csv`), o copia las celdas en Excel y pégalas.
3. Revisa qué columna es cada dato (se sugiere solo, en español o inglés).
4. Corrige en la vista previa lo que marque error y toca **Cargar**. Las filas con error se quedan fuera; el resto entra. Se puede **Deshacer**.

Columnas de la plantilla:

| Columna | Ejemplo | Notas |
|---|---|---|
| `nombre` | Juan Pérez | Único dato obligatorio |
| `apodo` | Juancho | Opcional; también se puede buscar por apodo |
| `rol` | jefatura, super, gf, foreman, journeyman, apprentice | También entiende "capataz", "aprendiz", "JM", "APR"… |
| `reporta_a` | Pedro Ruiz | Nombre del jefe directo. Si no existe, la persona entra a **Sin asignar** |
| `edificio` | 301 | Edificio o área |
| `telefono` | 555-0100 | Nunca sale en el póster |
| `certificaciones` | `CPR:2027-01-31; OSHA 10` | Separadas por `;`. La fecha de vencimiento es opcional |

**Respaldo:** Más → *Guardar respaldo* baja un `.json`; *Abrir respaldo* lo restaura (sirve para pasar la lista de un dispositivo a otro).

## Imprimir

**Imprimir póster** abre la hoja de impresión:

- **Formato:** Árbol (por defecto, hoja horizontal) o Lista (por cuadrilla, hoja vertical).
- **Alcance:** Toda la gente, Un Super o Un Foreman. Viene preseleccionada la rama que estás viendo.
- **Árbol + Toda la gente:** hoja 1 = resumen (jefatura y supers con conteos); después una sección por super, cada una en hoja nueva; al final Sin asignar.
- **Árbol + Un Super:** su árbol completo; ningún bloque de foreman se parte entre hojas.
- **Árbol + Un Foreman:** su cuadrilla en una hoja.
- Siempre con fecha, hora y QR a la vista viva. **Nunca salen teléfonos.** Con un borrador abierto se imprime el borrador, marcado como tal.

## Cómo se usa

- **Mover:** toca a la persona → **Mover a…** → toca el destino. En PC también se arrastra desde el asa de la tarjeta; soltar fuera de un jefe válido no cambia nada. Con teclado: selecciona y pulsa `M`.
- **Deshacer:** botón Deshacer, el aviso que aparece tras cada acción, o `Ctrl+Z`.
- **Probar cambios (borrador):** mueve gente sin tocar la lista real, mira el antes y después, y aplica o descarta.
- **Capas:** Conteos · Alertas · Edificio · Certificaciones.
- **Más:** idioma ES/EN, Modo sol (alto contraste para exteriores), respaldo y carga de lista.

## En el teléfono y la tablet

- **Teléfono:** organigrama con los supers lado a lado (se panea en horizontal) y cada rama bajando en vertical. Abre en la rama del primer super (o la fijada / la última vista) a escala legible; tocar un super o GF vuela a su rama. Abajo, al alcance del pulgar: **Buscar · Agregar persona · Mover a… · Imprimir póster · Más**. "Todos" o "Ver todo" muestran el proyecto completo.
- **Vertical / Horizontal:** junto a Árbol/Lista se elige la orientación del árbol (arriba→abajo o izquierda→derecha). Se guarda en el dispositivo y conserva la rama que estabas viendo.
- **Mover en 3 toques:** persona → Mover a… → destino. Sin nadie elegido, **Mover a…** primero pregunta a quién.
- **Tablet en vertical:** árbol 60 % y la persona 40 % a la derecha; en horizontal, panel flotante. Se puede arrastrar con el dedo.
- **Instalar:** Más → *Instalar en este teléfono* (Android/Chrome). En iPhone: Compartir → *Agregar a inicio*. Ya instalada, funciona en modo avión: ver, buscar, mover y agregar.

## Reglas de alertas

- Tamaño de cuadrilla: ideal 6–10, aviso 11–12, crítico 13+.
- Certificaciones: aviso a 60 y 30 días, crítico a 7 días y vencidas.
- Cuadrilla sin foreman, cuadrilla sin nadie con CPR vigente, falta de badge u OSHA, y cuadrilla atrasada (menos del 50 % con 20+ circuitos).

Los umbrales están en `src/lib/alerts.ts`.

## Estructura

```
src/
  components/     interfaz (árbol, lista, panel, hojas)
  data/sampleData.ts   datos de ejemplo ficticios
  lib/
    layout.ts     posiciones del árbol (dagre + cuadrillas apiladas)
    counts.ts     árbol, conteos, destinos válidos
    alerts.ts     reglas de alertas
    importExport.ts  CSV/XLSX/JSON
    repository.ts loadPeople / savePeople (IndexedDB)
    search.ts     búsqueda tolerante
    i18n.ts       textos ES/EN
  store.ts        estado, deshacer, borrador, guardado automático
```

Para pasar de IndexedDB a una API (p. ej. Railway) basta reescribir `src/lib/repository.ts`; los componentes no cambian.

## Privacidad

La URL pública solo contiene datos de ejemplo ficticios. La lista real vive únicamente en el IndexedDB del navegador donde se importe; nada se envía a un servidor.

Los logos de MMR están en `src/assets/` (`mmr-logo-blanco.png` para el encabezado, `mmr-logo-color.png` para el póster).

## Enlaces

- Repositorio: https://github.com/mr98fabian/tablero-cuadrillas
- Vercel: cada push a `main` publica en producción automáticamente.
