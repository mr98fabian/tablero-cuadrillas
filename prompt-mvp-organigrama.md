PROMPT MVP — Tablero de Cuadrillas (organigrama visual 2.5D) · GitHub + Vercel · marca MMR
Modelo: Fable (construcción larga de una sola pasada)
Salida: repositorio GitHub listo para desplegar en Vercel (URL para abrir en la PC del trabajo)

Construye el MVP completo de "Tablero de Cuadrillas": el organigrama visual de un proyecto de construcción eléctrica (data center, Project Frontier). Su único trabajo es ORGANIZAR A LA GENTE: quién está bajo quién, en qué edificio/área, y mover personas entre cuadrillas sin fricción. NO es nómina: nada de tarifas, costos ni pagos. Es un demo para convencer a un jefe: debe verse elegante y futurista (2.5D con los colores MMR) y sentirse tan fácil que nadie prefiera Excel. Trabajas en la PC de Fabian con Claude Code: dejas el proyecto corriendo local, el repo en GitHub y el despliegue en Vercel hecho o con los pasos exactos listos.

REFERENTES (copia la experiencia, no el código)
- Functionly: organigrama como modelo vivo, modo borrador con impacto antes/después, CSV que auto-genera el árbol, capas guardadas.
- ChartHop: capas de datos sobre el árbol con impacto instantáneo al mover.
- Assignar: "built for 5AM" — mover la cuadrilla entera en un movimiento, marcar no-calificados antes de asignar, el móvil confirma lo prellenado.
- RIVET: asignar por certificación con alertas, sin doble tecleo.

STACK Y ESTRUCTURA
- Vite + React + TypeScript. Árbol con React Flow (@xyflow/react, MIT) + @dagrejs/dagre. Estado con Zustand. Persistencia en IndexedDB. PWA con vite-plugin-pwa (offline tras la primera carga).
- CSS propio con variables (sin kits de UI pesados). Sin backend.
- Capa repositorio (loadPeople/savePeople en src/lib) para poder cambiar IndexedDB por una API (Railway) después sin reescribir componentes.
- Estructura: src/components, src/data/sampleData.ts, src/lib (layout, conteos, alertas, import/export). README completo: instalar, correr local, desplegar en Vercel, cargar la lista de gente por CSV, imprimir póster. .gitignore estándar.
- Orden de construcción: primero prueba el mover-personas (menú "Mover a…" + arrastre en PC) sobre React Flow; si React Flow pelea el arrastre, cae a d3-org-chart (MIT) y anótalo en el resumen.

JERARQUÍA Y DATOS
- Niveles: Super → GF (general foreman) → Foreman → Cuadrilla (journeymen y aprendices). Bench "Sin asignar" y vacantes como nodos fantasma.
- Persona: id, nombre, rol (super/gf/foreman/journeyman/apprentice), parentId, edificio/área, teléfono, certificaciones [{tipo, vencimiento}]; foreman: {circuitosAsignados, circuitosTerminados} (avance de su cuadrilla, no dinero).
- Certificaciones típicas: licencia JM/master, OSHA 10/30, NFPA 70E (≤3 años), qualified person, CPR, lift, forklift, confined space, LOTO, badge de sitio, NCCER.
- Datos de ejemplo ficticios: 2 supers, 4 GF, 10 foremen, ~60 de cuadrilla, nombres ES/EN, edificios 301/302. Casos sembrados: certificaciones vencidas y por vencer, un foreman con 13 personas (span crítico), una cuadrilla sin CPR, 3 personas en Sin asignar, 2 vacantes.

DISEÑO 2.5D FUTURISTA (la estrella del demo)
- Profundidad por nivel: las tarjetas flotan con elevación (sombras en capas + brillo superior sutil); el Super se sienta más alto (sombra más fuerte, leve escala), la cuadrilla más plana. Bordes luminosos finos maroon sobre superficies vino oscuro.
- Parallax: el fondo tiene capas (rejilla tipo blueprint + resplandores maroon suaves) que se mueven a distinta velocidad al panear/zoom. En PC, leve inclinación 3D de la tarjeta al pasar el cursor.
- Conexiones con luz: líneas maroon con brillo; la rama enfocada lleva flujo animado (guiones en movimiento) y el resto se atenúa.
- Modo enfoque: al tocar una rama, esta se levanta (escala + sombra + brillo) y el resto baja a segundo plano (sensación de profundidad de campo), con transiciones suaves tipo resorte.
- Rendimiento: animar solo transform/opacity, blur con moderación, 60 fps con 200 nodos. `prefers-reduced-motion` apaga parallax, inclinación y flujo. En Modo sol el 2.5D se aplana: contraste primero, elegancia después.

FUNCIONES (núcleo MVP, en este orden)
1. Árbol protagonista: tarjetas React Flow con zoom/paneo, minimapa, controles, colapsar/expandir con conteo visible, pin "Mi rama", breadcrumbs. En móvil abre en rama enfocada (una rama grande y legible) con interruptor de un toque a vista Lista por foreman para movimientos rápidos.
2. Tarjeta de persona (panel al tocar): avatar con iniciales, rol, edificio/área, teléfono (tel:/sms:), certificaciones con semáforo e icono+texto, y en foremen: conteo, ratio JM:APR y barra de avance de circuitos.
3. Mover personas, la tarea sagrada:
   - Móvil: tocar persona → "Mover a…" → tocar destino = máximo 3 toques. El menú muestra primero Recientes (3) y Frecuentes, luego buscador, luego todos agrupados por GF con conteo y edificio.
   - PC: arrastrar con handle visible y destino resaltado; soltar fuera de un destino válido no cambia nada. Toda acción de arrastre tiene alternativa sin arrastrar (menú y teclado).
   - Mover un foreman mueve su cuadrilla completa y lo anuncia antes de soltar ("+6 personas").
   - Cada movimiento confirma con vibración (si el dispositivo lo permite) y mensaje "Juan Pérez → Ruiz · Deshacer".
4. Deshacer universal: toda acción reversible se ejecuta sin confirmación y ofrece Deshacer (toast ≥8 s + botón persistente + Ctrl+Z). Confirmación solo en aplicar un borrador de >10 personas, borrado definitivo y vaciado, nombrando el impacto. Nadie desaparece: sin foreman → "Sin asignar" visible con contador; sin certificación → "Sin registrar".
5. Modo Borrador: banner persistente "BORRADOR — aún no aplicado", panel antes/después con conteos, span y alertas nuevas/resueltas por foreman (+2/−1), Aplicar/Descartar abajo, deshacer tras aplicar.
6. Capas (interruptores grandes con texto): Conteos · Alertas · Edificio · Certificaciones. Por defecto solo nombre, rol y conteo; en móvil, una capa activa a la vez además de la base.
7. Alertas con reglas eléctricas: span ideal 6–10, aviso 11–12, crítico 13+; certificaciones a 60/30/7 días y vencidas; cuadrilla sin foreman; cuadrilla sin nadie con CPR; aviso al asignar a alguien sin la certificación requerida; cuadrilla atrasada (avance <50% con muchos circuitos).
8. Buscar y agregar sin fricción:
   - Búsqueda tolerante: sin acentos, por nombre/apodo/foreman/edificio/certificación, tolera 1–2 errores y ofrece "¿Quisiste decir…?". Al tocar un resultado, la persona queda centrada con su ruta Super › GF › Foreman.
   - Agregar persona: un solo campo obligatorio (nombre); foreman/edificio/rol prellenados por contexto. "Agregar varias": lista de nombres, uno por línea. Editar nombre/rol/edificio inline en la tarjeta, sin formulario completo.
   - Micrófono en Buscar y Agregar (es-US/en-US según idioma), transcripción editable antes de guardar; sin soporte o sin red, el flujo táctil queda intacto.
9. Cargar la lista de gente: plantilla CSV descargable + subir CSV/XLSX o pegar desde Excel + mapeo sugerido ES/EN + vista previa con errores editables + éxito parcial + deshacer importación. Export/import JSON de respaldo.
10. Póster: imprimir en ≤2 toques (alcance = vista actual, fecha y hora impresas, QR a la vista viva), vista previa antes de imprimir, sin teléfonos.
11. Primer uso que enseña solo: datos de ejemplo editables y borrables en 1 toque + checklist de 3 pasos que se marca solo; estados vacíos que dicen qué pasa, qué aparecerá y un botón para empezar. Sin tour obligatorio.

REGLAS DE FACILIDAD (verificables, no negociables)
- Regla de 3 toques: encontrar, mover, agregar e imprimir se logran en ≤3 toques desde la pantalla inicial (buscador, árbol/lista, Agregar, Mover, Imprimir; todo lo demás a un nivel, con etiqueta de texto).
- Táctil: objetivos ≥48×48 px, acciones primarias móviles ≥56 px de alto, separación ≥8 px (lo destructivo ≥16 px de lo frecuente). Acciones primarias en la mitad inferior en móvil (barra fija u hoja inferior).
- Texto de campo: nombres 18–20 px, datos ≥16 px, ninguna etiqueta <14 px. Ningún botón solo con icono: icono+texto siempre.
- Modo sol: fondo claro, contraste ≥7:1 en texto normal, bordes visibles, ningún estado comunicado solo por color. Contraste AA en ambos temas; foco de teclado visible.
- Guardado automático e instantáneo en el dispositivo, con el estado en palabras ("Guardado en el teléfono"). Funciona en modo avión para ver, buscar, mover y agregar.
- ES/EN conmutables al instante; textos sin jerga de software; botones verbo+objeto ("Mover a…", "Agregar persona").

MARCA MMR GROUP
- Fabian dejará en src/assets/: mmr-logo-blanco.png (encabezado oscuro) y mmr-logo-color.png (póster). No deformar ni recolorear; aire alrededor.
- Primario MMR: #850129. Interactivo en oscuro: #C21847. Fondo: #0F0A0C. Superficies: #1A1116. Texto: #F7F2F3 / secundario #C9B8BC.
- Tarjetas por nivel: Super sólido maroon con texto blanco · GF degradado maroon oscuro · Foreman barra superior maroon + conteo grande · Journeyman neutro · Aprendiz borde discontinuo + chip "APR" · Vacante fantasma punteada.
- Semánticos (el maroon nunca significa peligro): OK #2FBF71 · por vencer #F5A524 · crítico #FF4D4D, siempre con icono+texto. Edificios con punto de color categórico Okabe-Ito.
- Encabezado: logo blanco + "Tablero de Cuadrillas" + "Project Frontier". Titulares sans gruesa (Archivo o Inter 700–900, mayúsculas con tracking leve); números tabulares.

DESPLIEGUE (GitHub + Vercel)
- `npm run build` sin errores antes de cerrar.
- git init + commit inicial. Crea el repo en GitHub con gh CLI si está autenticado y haz push; si no, deja los comandos exactos en README y resumen.
- Vercel: importa el repo con preset Vite. Si el CLI está autenticado, despliega y reporta la URL; si no, pasos exactos (Add New → Project → importar repo → Deploy).
- Privacidad: la URL pública contiene solo datos ficticios. Los datos reales viven solo en el IndexedDB del navegador donde se importen; el póster oculta teléfonos.

CRITERIOS DE ACEPTACIÓN
- Build verde; corre igual en local y desplegado; modo avión funcional tras la primera carga.
- Mover en móvil = 3 toques; arrastrar en PC con validación; deshacer restaura cualquier movimiento; nadie desaparece al quitarle el foreman (cae en Sin asignar).
- Modo Borrador: antes/después correcto, Aplicar/Descartar y deshacer tras aplicar.
- Búsqueda tolerante centra a la persona con su ruta; agregar persona con solo el nombre en ≤10 s; importación con vista previa y errores editables.
- Alertas detectan los casos sembrados: span 13+, certificación vencida y por vencer, cuadrilla sin CPR, bench y vacantes visibles.
- 2.5D: elevación por nivel, parallax de fondo, flujo en la rama enfocada y modo enfoque funcionando a 60 fps; reduced-motion los apaga; Modo sol legible con contraste ≥7:1.
- Póster en ≤2 toques con fecha/QR y sin teléfonos. ES/EN completo sin jerga.

CIERRE
Resumen con: URL del repo, URL de Vercel (o pasos exactos pendientes), cómo cargar la lista de gente, resultado de la prueba de mover (React Flow o fallback) y decisiones ante ambigüedades (elige siempre la opción más simple que cumpla los criterios).
