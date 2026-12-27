# Planificador de bases de Stationeers

Editor de bases por plantas, con una vista 3D o un corte lateral debajo. Se construye en cualquiera de ellas.

## Abrirlo

- **Como web (recomendado):** sirve esta carpeta por `https` o en `localhost` (`python -m http.server` y abre `http://localhost:8000`). En el primer uso guarda la aplicación y los iconos de la wiki, y después funciona sin conexión.
- **Como archivo:** abre `index.html` con doble clic. El editor funciona sin conexión, pero los iconos solo se conservan si la wiki permite leerlos desde otra web o si los cargas con «Cargar desde archivos».

Los planos se guardan solos en el navegador. El menú «Plano» crea uno nuevo, abre los anteriores y los guarda o abre como archivo (Ctrl+S y Ctrl+O). Guarda en archivo lo que no quieras perder.

## Qué se ve

- Un **frame** ocupa la casilla entera (2 m): bloque relleno. Incompleto, trazo discontinuo.
- Una **pared, ventana o puerta** va en una cara: línea. Pulsa cerca de un borde para usar esa cara, o en el centro para usar suelo o techo (fondo o frente en el corte).
- En planta, el suelo se ve como fondo (liso si es frame, rayado si es pared) y el techo como marca en la esquina (rellena o hueca). Una puerta es un hueco con dos hojas.
- Las vistas están enlazadas: al editar en una, la otra pasa por ese punto, con el mismo zoom.
- Las máquinas ocupan su medida real en la rejilla de 0,5 m.
- En cada casilla de 2 m hay tres posiciones por lado y una más en el límite, compartida con la casilla vecina. Ventilaciones, consolas, sensores y demás equipos pequeños usan solo las tres de dentro. Cables y tuberías también pueden ir por el límite, dentro de la pared.
- Los planos y archivos de la versión anterior, con cuatro posiciones, se convierten solos. Si alguna conexión no se puede mantener, se avisa.

## Colocar, seleccionar y mover

No hay modos: depende de si llevas algo en la mano. Funciona igual en 3D, planta y corte.

- Al elegir una pieza de la lista la llevas en el ratón y puedes colocarla tantas veces como quieras. G la gira.
- La sueltas con un clic derecho sin arrastrar, con Esc, con «Soltar» o pulsándola otra vez en la lista. Arrastrar con el botón derecho sigue moviendo la vista.
- Con la mano vacía, un clic selecciona una pieza o una línea entera. Para mover una máquina, arrástrala; para lo demás, selecciónalo y arrástralo.
- Mientras la mueves valen las mismas reglas que al ponerla: se pega a suelo, paredes y techo, y G la gira. Esc la devuelve a su sitio, y todo el movimiento se deshace de una vez.

## Vista 3D

- Arrastra para girarla, con el botón derecho para moverla, y con la rueda para el zoom. Las teclas , y . la giran un cuarto de vuelta.
- Muestra la planta activa y las de debajo. «plantas de encima» añade el resto.
- «Bajar las que tapan» baja las paredes, puertas y frames que quedan entre la cámara y una sala. También se pueden ver todas enteras o todas bajadas.
- Un equipo en alto lleva una plomada hasta el suelo. Al señalarlo se lee dónde está, y con un clic se selecciona.
- Un clic coloca la pieza en la superficie que señalas: suelo, pared, o lado o parte de arriba de un frame. Una pared se levanta en el borde más cercano. Antes del clic se ve dónde irá.
- Con «Techo», o manteniendo Mayús, la pieza cuelga del techo de la planta activa, que se ve transparente. Un frame o una pared pasan a ser ese techo.
- Con cables, tuberías y «Rectángulo», arrastrar traza; para girar usa entonces el botón central, los botones o las teclas. «Borrar» y «Pintar» actúan con un clic.
- «Corte» recupera la vista de corte.

## Cables y tuberías

Elige el tipo y arrastra: traza una L por la rejilla de 0,5 m. Si empiezas o terminas sobre una línea del mismo tipo, se engancha a su altura. Los tramos verticales se trazan en el corte. Dos líneas paralelas no se unen, y una máquina corta la línea en dos.

«Pintar» colorea toda la línea conectada con uno de los 12 colores del juego.

Las máquinas muestran sus conexiones: flechas grises (objetos), amarillas (gas) y azules (líquido), y puntos de corriente y datos. Al empezar o soltar una línea cerca de una conexión de su tipo, se engancha. El tipo y el sentido son los del juego; el lugar en la máquina es orientativo.

## Zonas

«Zona» marca un área arrastrando y le pone título y color. Son anotaciones: no cambian lo construido ni los materiales. Cada una ocupa la planta en la que se dibuja; en el panel «Zonas» se amplía a más plantas. La casilla «zonas» (H) las oculta todas, y cada una tiene la suya. Las que caben enteras en una selección se copian, se mueven y se guardan en la sección con ella.

## Secciones

Sin nada en la mano, arrastra en la planta o el corte para marcar una zona, ajusta los límites y pulsa «Guardar sección». «Colocar» la inserta en cualquier plano. Al colocarla se copia: cambiar después la sección no cambia lo ya colocado.

## Archivos

- `datos.js`: piezas, costes e iconos. Aquí se añaden piezas nuevas.
- `app.js`: editor. `vista3d.js`: vista 3D (WebGL, sin bibliotecas). `sw.js`: copia para usar sin conexión; sube la versión de `APP` si cambia la lista de archivos.

`python empaquetar.py` genera un único HTML para abrir con doble clic, con los iconos de `iconos/` dentro. Ni la carpeta ni ese HTML se suben al repositorio.

Los iconos son de la [wiki de Stationeers](https://stationeers-wiki.com) y no se incluyen. La aplicación los busca en este orden: guardados en el navegador, carpeta `iconos/` junto a `index.html`, y la wiki.
