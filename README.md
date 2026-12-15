# Pronosticador Pro

Interfaz base para una aplicación de análisis de parleys centrada en **fútbol, baloncesto y tenis**. Tema oscuro de alto contraste, diseño responsive y datos totalmente tipados. Incluye fichas de investigación por selección, simulador de parleys, generador automático por rango de riesgo y registro persistente de resultados en pesos colombianos. La capa de datos puede conectarse a una API deportiva real mediante variables de entorno; si no hay clave o la respuesta no trae estadísticas completas, la app usa un respaldo local marcado explícitamente. No consume casas de apuestas.

## Stack

- React 19 + TypeScript
- Vite 8
- Tailwind CSS v4 (`@tailwindcss/vite`)
- Datos mock locales + API deportiva opcional con respaldo seguro

## Comandos

```bash
npm install
npm run dev      # servidor de desarrollo
npm run build    # verificación de tipos + build de producción
npm run preview  # previsualizar el build
npm run lint     # oxlint
```

## Despliegue en Cloudflare

El sitio es estático: `npm run build` genera `dist/` y `wrangler.toml` la publica como archivos estáticos de Cloudflare Workers (rutas desconocidas devuelven `index.html`).

```bash
npx wrangler login   # solo la primera vez
npm run deploy       # build + wrangler deploy
```

En Cloudflare Pages también funciona: comando de build `npm run build` y carpeta de salida `dist`. Las variables `VITE_*` se leen durante el build, así que deben estar en `.env.local` o en las variables de build del proyecto en Cloudflare.

## Variables de entorno

Copia `.env.example` como `.env.local` para conectar una API deportiva. Sin estas variables la app funciona con el respaldo local.

| Variable | Uso |
| --- | --- |
| `VITE_SPORTS_API_KEY` | Clave enviada en `Authorization: Bearer …` y `X-API-Key`. Si falta, se usa el respaldo. |
| `VITE_SPORTS_API_URL` | Endpoint HTTP que devuelve las selecciones en JSON. Si falta, se usa el respaldo. |

> Con el prefijo `VITE_`, el valor queda incluido en el bundle del navegador. Usa una clave pública/limitada o un proxy propio; nunca publiques una clave secreta.

## Estructura

```text
src/
├─ components/
│  ├─ Header.tsx           # marca, filtros de deporte/riesgo, buscador y monto COP
│  ├─ Hero.tsx             # resumen, rangos de riesgo, mercados y fuente de selecciones
│  ├─ DataSourceNotice.tsx # estado de la API, respaldo y botón de actualización
│  ├─ DailyGenerator.tsx   # botón "Generar parleys del día" y aviso de propuestas
│  ├─ ParleyBuilder.tsx    # simulador: selecciones, cuotas, riesgo y avisos de rango
│  ├─ PerformanceBar.tsx   # resumen superior: resueltos, efectividad y balance en COP
│  ├─ RiskSection.tsx      # grupo de tarjetas por nivel de riesgo
│  ├─ ParleyCard.tsx       # cuota total, confianza, retorno, resultado y patas
│  ├─ ParleyLegItem.tsx    # mercado, línea, cuota, fuente y ficha desplegable
│  ├─ ResultControl.tsx    # selector Pendiente / Ganado / Perdido
│  ├─ ConfidenceMeter.tsx
│  ├─ RiskBadge.tsx
│  ├─ EmptyState.tsx
│  ├─ Footer.tsx
│  └─ icons.tsx
├─ data/
│  ├─ mockParleys.ts       # 12 parleys: 4 por rango de riesgo y 3 deportes
│  ├─ legResearch.ts       # fichas estadísticas de las patas mock
│  └─ builderSelections.ts # 14 selecciones de respaldo con su ficha
├─ services/
│  └─ sportsDataService.ts # API deportiva, validación y fallback marcado
├─ types/
│  └─ index.ts             # Sport, Market, Parley, ParleyLeg, filtros...
├─ utils/
│  ├─ format.ts            # moneda COP, cuotas, normalización de texto
│  ├─ parleyCalculator.ts  # cuota combinada, clasificación de riesgo y retorno
│  ├─ parleyGenerator.ts   # propuestas automáticas por rango sin contradicciones
│  └─ parley.ts            # metadatos, filtros, búsqueda y agrupación
├─ App.tsx
├─ index.css               # tema Tailwind, tipografías y utilidades
└─ main.tsx
```

## Lógica principal

La cuota total **no se almacena**: `calculateTotalOdds` multiplica las cuotas de las patas y redondea el resultado a dos decimales. `calculateRiskLevel` clasifica automáticamente esa cuota y `calculatePayout` calcula los montos en COP sin decimales:

| Nivel | Rango oficial |
| --- | --- |
| Moderada | 2.00x – 3.00x (incluido) |
| Riesgo | 5.00x – 10.00x (10.00x se clasifica como Súper riesgo) |
| Súper riesgo | 10.00x o superior |

El tramo entre 3.01x y 4.99x **no pertenece a ningún rango**. `getRiskRangeGap` calcula cuánto sobra sobre Moderada y cuánto falta para Riesgo, y el simulador muestra ese aviso antes de permitir agregar el ticket.

Los datos mock están construidos para que los 12 tickets caigan exactamente en uno de los tres rangos:

- Moderada: 2.82x, 2.92x, 2.82x, 2.73x
- Riesgo: 6.20x, 7.96x, 5.34x, 9.26x
- Súper riesgo: 14.02x, 26.48x, 12.03x, 20.27x

Mercados soportados en las selecciones: `Gana`, `Gana o Empata`, `Ambos Marcan`, `Goles`, `Tiros de Esquina`, `Amarillas` y `Tiro al Arco de Jugador`.

## Integración de datos deportivos

`src/services/sportsDataService.ts` lee `VITE_SPORTS_API_KEY` y `VITE_SPORTS_API_URL`. Si ambas existen, consulta el endpoint con `sports`, `markets` e `includeStats=true` y envía la clave en `Authorization` y `X-API-Key`.

Cada selección recibida se valida antes de usarla:

- deporte (`futbol`, `baloncesto`, `tenis` o alias en inglés),
- mercado dentro de los siete soportados,
- evento, competición y selección no vacíos,
- cuota numérica entre 1.01 y 1000,
- `investigacion` con 5 resultados de racha (`V/E/D`), promedio, contexto y conclusión.

Si falta la clave/URL, la URL es inválida, la API falla, tarda más de 8 segundos, devuelve un JSON inválido o no trae estadísticas completas, se usa el respaldo local sin romper la interfaz. Cada pata queda marcada con `esDatoReal: false` y `fuenteDato: "Simulado / Respaldo"`. Si la API cubre solo una parte, se completa la cobertura con respaldo y la fuente global se muestra como **Datos mixtos**.

Ejemplo mínimo de respuesta:

```json
{
  "selections": [
    {
      "sport": "futbol",
      "competition": "LaLiga",
      "event": "Real Madrid vs Barcelona",
      "market": "Gana",
      "line": "ML",
      "selection": "Real Madrid",
      "odds": 1.65,
      "note": "Dato opcional",
      "investigacion": {
        "racha": ["V", "V", "E", "V", "D"],
        "promedioClave": { "etiqueta": "Victorias como local", "valor": "9/11" },
        "contexto": "Local · descanso de 5 días",
        "conclusion": "Favorito con respaldo estadístico."
      }
    }
  ]
}
```

La barra **Fuente de los datos** muestra si las selecciones vienen de la API, son mixtas o de respaldo, el motivo y un botón **Actualizar** que fuerza una nueva consulta. Las tarjetas y el simulador marcan cada pata con `API` o `Respaldo`.

## Generador automático de parleys

`src/utils/parleyGenerator.ts` recibe las selecciones disponibles (reales o de respaldo) y busca combinaciones de 2 a 5 patas:

- **Moderada:** cuota total entre 2.00x y 3.00x.
- **Riesgo:** cuota total entre 5.00x y 10.00x.
- **Súper riesgo:** cuota total de 10.00x o más.

No combina dos selecciones contradictorias del mismo partido: bloquea el mismo mercado con selección/línea distinta y dos ganadores incompatibles (`Gana` / `Gana o Empata`). Ordena las propuestas por cercanía a la cuota ideal de cada rango y evita repetir combinaciones ya presentes en el tablero. El botón **Generar parleys del día** agrega hasta una propuesta nueva por rango, indica si algún rango no tenía combinaciones y las tarjetas generadas quedan disponibles para los filtros de deporte y riesgo existentes.

## Funcionalidad incluida

- Selector de deporte: Todos, Fútbol, Baloncesto y Tenis.
- Filtro por riesgo: Todos, Moderada 2x–3x, Riesgo 5x–10x y Súper riesgo 10x+.
- Buscador por equipo, jugador, torneo, mercado o competición, sin distinguir acentos.
- Agrupación automática de tarjetas por nivel de riesgo y contadores calculados.
- Monto base editable en pesos colombianos (por defecto **$ 20.000**) con accesos de **$ 10.000**, **$ 20.000** y **$ 50.000**; se guarda en `localStorage`.
- Todos los montos se formatean en COP sin decimales (`es-CO`), incluidos inversión, retorno y ganancia.
- Simulador **+ Armar Parley**: usa las selecciones de la fuente activa (API o respaldo), ajusta la cuota de cada pata, mira la cuota total, el riesgo y la ganancia en vivo, y agrega el ticket a la lista activa.
- Aviso en el simulador cuando la cuota cae fuera de rango, indicando cuánto falta para Moderada o Riesgo y cuánto sobra sobre Moderada.
- **Generador "Parleys del día"**: arma propuestas nuevas para Moderada, Riesgo y Súper riesgo sin patas contradictorias y las agrega al tablero.
- **Fuente de datos visible**: barra con estado de la API/respaldo, motivo, conteo de selecciones y botón de actualización; cada pata indica `API` o `Respaldo`.
- **Ficha de investigación por pata**: racha de los últimos 5 resultados, promedio clave del mercado, contexto de localía/superficie y conclusión. Se despliega dentro de cada selección sin saturar la tarjeta.
- **Resultado por parley**: selector Pendiente / Ganado / Perdido en cada tarjeta.
- Parleys personalizados, generados y resultados persistidos en `localStorage` (`pronosticador-pro:custom-parleys` y `pronosticador-pro:results`).
- **Barra superior de rendimiento**: parleys resueltos (Ganados / Perdidos), efectividad (%), total apostado y balance neto en COP, calculados solo con parleys cerrados.
- Ganancias y pérdidas con formato limpio: `+$18.200` / `-$18.200`, sin espacio entre el signo y el monto.
- Cálculo por tarjeta de inversión, retorno potencial y ganancia estimada.
- Barras de confianza, resumen de análisis y hallazgos de investigación.
- Estado vacío con limpieza de filtros.
- Aviso de datos simulados y juego responsable.

## Próximos pasos sugeridos

- Conectar un proveedor deportivo real y ajustar el parser al contrato de su API.
- Persistir filtros en la URL o en estado global.
- Incorporar tests automatizados para los cálculos de cuota, rangos, generador y fallback del servicio.

---

> Prototipo de demostración. Las cuotas, análisis y retornos son ejemplos y no constituyen recomendaciones de apuesta. +18.
