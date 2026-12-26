# 0034. Carpetas y discos: el admin elige qué se comparte

- Estado: aceptada
- Fecha: 2026-12-25
- Requisitos: RF-13 (nuevo), §4, §7; modifica en parte ADR 0007; interfaz en ADR 0027 §99

## Contexto
Hasta la 1.1.2, cada carpeta directa de `/shares` se compartía sola al arrancar. Para
compartir varias carpetas de un disco había que montarlas una a una y recrear el
contenedor cada vez; si se montaba el disco entero, se compartía todo o nada. Se pide
montar los discos una vez y elegir las carpetas desde la web.

## Decisión
1. **Montaje y share son cosas distintas.** Lo montado en `/shares` se detecta al
   arrancar y solo lo ve el admin («Discos»). Se comparte lo que añade en Ajustes, con
   efecto inmediato. Lo que se monta después no se añade solo: el Inicio avisa al admin.
2. **Un montaje entero o carpetas sueltas de él, nunca una dentro de otra** (409). Los
   permisos son por share: con dos superpuestos, quien no tiene acceso a uno entraría por
   el otro, y cada uno tendría su papelera sobre los mismos archivos. Se comparan
   componentes enteros, no texto: «Foto» no contiene «Fotos».
3. **Se identifica por la clave `montaje/ruta`**, en la columna `name` de `shares`; un
   montaje entero es solo su nombre, como antes, así que los existentes conservan id,
   permisos y papelera. Sigue valiendo ADR 0007: otra carpeta con el mismo montaje y ruta
   hereda los permisos de la anterior.
4. **Cada share tiene su propia raíz confinada** (ADR 0020), también si es una carpeta de
   un montaje: desde ella no se llega a sus hermanas, ni por symlink. Se abre sin seguir
   symlinks y con el nombre exacto; en un disco que no distingue mayúsculas, dos claves
   no pueden ser la misma carpeta. No se ofrecen las ocultas ni las del sistema de
   Windows (ADR 0033), que como raíz de un share dejarían de estar protegidas.
5. **Quitar solo oculta** (`added = 0`). El share deja de existir para todos, por web y
   por MCP (404); lo que ya estaba en curso termina, pero una subida no se publica: se
   vuelve a autorizar justo antes. Los archivos, los permisos y la papelera se conservan,
   y al añadirlo otra vez vuelve con el mismo id.
   - Al guardar los permisos de un usuario se conservan los de las carpetas quitadas, que
     el admin no ve en la matriz.
   - La papelera no se purga mientras está quitado, y al volver quedan al menos 7 días:
     si no, lo vencido desaparecería en la primera hora sin poder restaurarlo.
   - El resto del mantenimiento sigue: subidas abandonadas y conciliación al arrancar.
6. **Nombre visible**: el de la carpeta. Si se repite entre las añadidas, con su disco,
   «Fotos (Disco E)», y con un número si aun así coincide; un montaje entero conserva el
   suyo. Quien no es admin no ve la ruta ni, salvo en ese caso, el disco.
7. **Una carpeta que falta queda no disponible** (503) y el admin puede reintentarlo o
   quitarla. Se comprueba al arrancar y al añadirla, no en cada petición: si alguien la
   renombra o borra desde fuera con el servidor en marcha, no se nota hasta reiniciar o
   quitarla y volver a añadirla. Mientras tanto, la renombrada sigue funcionando y la
   borrada responde que no existe.
8. **Migración 0005**: lo que ya se compartía queda añadido, también lo que no estaba
   montado. Una instalación nueva no comparte nada hasta que el admin elige, en un paso de
   la bienvenida que se puede saltar.
9. **«Discos» es informativo**: espacio total, usado y libre de cada montaje. Dos
   montajes del mismo disco dan las mismas cifras, así que no se suman ni se muestra un
   total. Sin herramientas nuevas en el MCP (RF-11: nada de administración).
10. **El registro de shares se sustituye entero** y cada operación usa una instantánea.
    Los cambios van de uno en uno y en una tarea propia, para que dos admins no añadan a
    la vez carpetas superpuestas ni un cliente que se va deje la base de datos y la
    memoria distintas.

## Alternativas descartadas
- **Seguir compartiendo solo lo que se monta** y añadir encima las carpetas sueltas: al
  montar un disco se vería entero antes de poder elegir.
- **Permitir carpetas superpuestas**: habría que calcular los permisos por ruta, no por
  share.
- **Borrar permisos y papelera al quitar**: quitar por error no tendría arreglo.
- **Montar discos desde la web**: exige privilegios sobre el host, que ADR 0031 y 0032 ya
  descartaron.
- **Vigilar el disco** para notar renombrados: un proceso más para un caso raro, y no
  funciona bien en los montajes de red ni en Docker Desktop.

## Consecuencias
- Montar un disco o carpeta nuevos sigue exigiendo recrear el contenedor; elegir qué se
  comparte de lo montado, no.
- La 1.1.2 no arranca con la base de datos ya migrada: antes de actualizar hay que copiar
  `/data` (README «Actualización»).
- Si se quita una carpeta suelta y luego se añade su montaje entero, la papelera de la
  primera sigue dentro, oculta, y no se ve ni se purga. Mover la carpeta que la contiene o
  borrarla definitivamente se la lleva.
- Una carpeta que vuelve sin reiniciar se concilia en el siguiente arranque.
- Editar el nombre visible queda para más adelante.
