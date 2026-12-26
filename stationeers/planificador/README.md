# Planificador de bases de Stationeers

Editor de bases por plantas con un corte lateral. Las dos vistas se editan igual.

## Abrirlo

- **Como web (recomendado):** sirve esta carpeta por `https` o en `localhost` (`python -m http.server` y abre `http://localhost:8000`). En el primer uso guarda la aplicación y los iconos de la wiki, y después funciona sin conexión.
- **Como archivo:** abre `index.html` con doble clic. El editor funciona sin conexión, pero los iconos solo se conservan si la wiki permite leerlos desde otra web o si los cargas con «Cargar desde archivos».

Los planos se guardan en el navegador. Exporta a archivo lo que no quieras perder.

## Qué se ve

- Un **frame** ocupa la casilla entera (2 m): bloque relleno. Incompleto, trazo discontinuo.
- Una **pared, ventana o puerta** va en una cara: línea. Pulsa cerca de un borde para usar esa cara, o en el centro para usar suelo o techo (fondo o frente en el corte).
- En planta, la marca de arriba a la derecha es el techo y la de abajo a la izquierda el suelo: rellena si es frame, hueca si es wall.

## Secciones

Con «Seleccionar» marca una zona, ajusta los límites y pulsa «Guardar sección». «Colocar» la inserta en cualquier plano. Al colocarla se copia: cambiar después la sección no cambia lo ya colocado.

## Archivos

- `datos.js`: piezas, costes e iconos. Aquí se añaden piezas nuevas.
- `app.js`: editor. `sw.js`: copia para usar sin conexión; sube la versión de `APP` si cambia la lista de archivos.

Los iconos son de la [wiki de Stationeers](https://stationeers-wiki.com) y no se incluyen en el repositorio.
