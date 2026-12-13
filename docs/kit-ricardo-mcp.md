# Kit de Ricardo — conectar tu asistente al organigrama (MCP)

Con esto tu IA puede **consultar** el organigrama de las cuadrillas y, si tú lo confirmas,
**hacer cambios** (añadir, mover, editar, marcar vacante). Nunca ve teléfonos ni badges.

---

## 1. Lo que necesitas

1. **La dirección del servidor** (cópiala tal cual):

   ```
   https://ricardocuadrilla.com/api/mcp
   ```

2. **Tu token personal.** Es una clave larga que empieza por `cos_mcp_`.
   Te lo entregan **una sola vez**. Es solo tuyo: quien lo tenga puede hacer cambios en tu nombre.

---

## 2. Conectarlo en Muse (o en tu app de IA)

En la configuración de tu asistente, busca la opción para añadir un **servidor MCP remoto**
(a veces se llama «conector», «integración» o «MCP server»). Rellena:

| Campo | Qué poner |
|---|---|
| Tipo / transporte | **HTTP** (también llamado «Streamable HTTP»). No es SSE ni «local». |
| URL | `https://ricardocuadrilla.com/api/mcp` |
| Cabecera (header) | Nombre: `Authorization` — Valor: `Bearer ` + tu token |

Ejemplo del valor de la cabecera (con tu token de verdad en lugar de las X):

```
Bearer cos_mcp_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

- Fíjate en el espacio después de `Bearer`.
- **Nunca** pegues el token dentro de la URL (por ejemplo `...?token=...`): el servidor lo rechaza.
- Si tu app te ofrece «iniciar sesión con OAuth» para este servidor, **no** lo uses: este servidor
  funciona solo con la cabecera `Authorization`.
- Si no encuentras dónde poner la cabecera, pide ayuda a quien te entregó el token antes de probar
  otra cosa.

**Para comprobar que funciona**, dile a tu asistente:

> Usa el servidor del organigrama y dame el resumen general.

Si responde con números de personas, supers y alertas, ya está conectado.

---

## 3. Frases que puedes usar

**Consultas (no cambian nada):**

- «Dame el resumen del organigrama.»
- «¿Dónde está Juan Pérez? ¿A quién reporta?»
- «Enséñame la cuadrilla de Fernando.»
- «¿Quién trabaja en el edificio B?»
- «¿Cuántos journeymen y aprendices hay debajo de Sara?»
- «¿Qué vacantes hay?»
- «¿Qué alertas críticas hay hoy?»

**Cambios (siempre te pedirá tu «sí» antes):**

- «Añade a Luis Gómez como journeyman en la cuadrilla de Fernando.»
- «Mueve a Juan Pérez con el foreman Felipe.»
- «Cambia el título de Ana a "Líder de turno".»
- «Pon los circuitos de Fernando en 40 asignados y 25 terminados.»
- «Juan ya no está: deja su puesto vacante.»
- «Pon a Pedro Ruiz en la vacante de la cuadrilla de Felipe.»

---

## 4. Cómo funcionan los cambios (importante)

Cada cambio va en **dos pasos**:

1. Tu asistente te enseña un **resumen** de lo que va a hacer. En ese momento **todavía no ha cambiado nada**.
2. Solo si tú respondes **«sí»**, lo aplica. Si dices que no, o no contestas, no pasa nada.

Lee el resumen con calma: nombre, a quién reportará, edificio. Si algo no cuadra, di «no» y corrígelo.
Si pasan unos 10 minutos o alguien cambia esa persona mientras tanto, tu asistente tendrá que
volver a enseñarte el resumen.

---

## 5. Qué puede y qué no puede hacer

**Sí puede:**
- Consultar personas, cuadrillas, edificios, conteos, vacantes y alertas.
- Añadir personas o puestos vacantes, moverlas de jefe, editar nombre, apodo, título, edificio y circuitos.
- Retirar a alguien **dejando su puesto vacante** (la gente de debajo se queda donde está).

**No puede:**
- Ver ni cambiar **teléfonos** ni **badges** (ni tú por aquí, ni nadie).
- **Borrar** a nadie definitivamente (eso solo desde la app).
- Cambiar certificaciones ni el puesto de alguien (por ejemplo, de journeyman a foreman) — eso desde la app.
- Crear cuentas, usuarios, roles ni tokens.
- Romper las reglas del organigrama: un journeyman/aprendiz va con un foreman, un foreman con un GF,
  un GF con un super, un super con la jefatura.

Todo cambio queda registrado (quién, cuándo, qué había antes y qué hay después).

---

## 6. Cuida tu token

- Se muestra **una sola vez**. Guárdalo solo en la configuración de tu asistente.
- No lo mandes por chat, correo ni captura de pantalla. No lo compartas con nadie.
- **Si lo pierdes o crees que alguien lo vio:** avisa enseguida a quien te lo entregó. Lo
  **desactivan al momento** y te dan uno nuevo. El viejo deja de funcionar para siempre.
- Si tu asistente dice «No autorizado», el token está mal copiado, caducó o fue desactivado: pide uno nuevo.
- Si dice «Demasiadas peticiones», espera un minuto y vuelve a intentarlo.
