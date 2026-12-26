# 0034. Carpetas y discos: el admin elige qué se comparte

- Estado: aceptada
- Fecha: 2026-12-25
- Requisitos: RF-13 (nuevo), §4, §7; modifica en parte ADR 0007; interfaz en ADR 0027 §99–103

## Contexto
Hasta la 1.1.2, cada carpeta directa de `/shares` se compartía sola al arrancar. Para
compartir varias carpetas de un disco había que montarlas una a una y recrear el
contenedor cada vez; si se montaba el disco entero, se compartía todo o nada. Se pide
montar los discos una vez y elegir las carpetas desde la web.

## Decisión
1. **Montaje y share son cosas distintas.** Lo montado en `/shares` se detecta al
   arrancar y solo lo ve el admin («Discos»). Se comparte lo que añade en Ajustes, con
   efecto inmediato. Lo que se monta después no se añade solo: el Inicio avisa al admin.
2. **Un montaje entero o carpetas sueltas de él, nunca una dentro de otra** (409)
   (**sustituido por §12**: ahora se puede). Los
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
   no pueden ser la misma carpeta (entre dos montajes, ver §11). No se ofrecen las ocultas ni las del sistema de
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
   suyo. Quien no es admin no ve la ruta ni, salvo en ese caso, el disco
   (el disco sí, desde §13).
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
    la vez la misma carpeta ni un cliente que se va deje la base de datos y la
    memoria distintas.

## Alternativas descartadas
- **Seguir compartiendo solo lo que se monta** y añadir encima las carpetas sueltas: al
  montar un disco se vería entero antes de poder elegir.
- **Permisos por ruta** (ocultar una subcarpeta a quien tiene el disco): habría que
  calcularlos en cada operación, no por share.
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
- La papelera de una carpeta está dentro de ella, oculta: desde el disco que la contiene
  no se ve. Si se quita la carpeta, sigue ahí y no se purga. Mover la carpeta que la contiene o
  borrarla definitivamente se la lleva.
- Una carpeta que vuelve sin reiniciar se concilia en el siguiente arranque.
- Editar el nombre visible queda para más adelante.

## Precisiones (2026-12-26, 1.2.1)
11. **Disco o carpeta.** De cada montaje se averigua, al arrancar, en qué dispositivo está
    y en qué carpeta suya, con `/proc/self/mountinfo`. Si es la raíz del dispositivo es un
    disco; si no, una carpeta, y su disco es el montaje entero del mismo dispositivo, si
    lo hay. Así, `-v D:\peliculas:/shares/peliculas` deja de salir como «Disco entero»
    cuando también se monta `D:\`, y la misma carpeta no se añade dos veces aunque llegue
    por dos montajes.
    - La ruta y el dispositivo son del host: no salen en la API ni en los registros.
    - Ante la duda, carpeta sin disco conocido: un subvolumen de Btrfs, o un sistema sin
      `mountinfo` (desarrollo en Windows).
12. **Un disco y carpetas de dentro, a la vez** (sustituye §2, a petición). También una
    carpeta dentro de otra. Cada share tiene sus permisos y su papelera: el del disco
    incluye todo lo que hay en él; el de la carpeta, solo ella. No se restan: quien tiene
    el disco entra en todas sus carpetas, y la web lo avisa al dar ese permiso.
    - Desde el share de fuera no se puede renombrar, mover ni borrar una carpeta que
      también se comparte por separado, ni otra que la contenga: quien solo tiene esa
      carpeta la perdería. Responde 409 y dice cuál; antes hay que quitarla en Ajustes.
      Lo de dentro de ella se gestiona como siempre. Vale para la web y el MCP, y se mira
      la carpeta real: también si la otra llega por otro montaje.
    - Una carpeta quitada o no disponible no lo impide.
    - Si alguien mueve una carpeta en el mismo instante en que se añade, la comprobación
      puede no verla: queda no disponible, como en §7, y no se pierde nada.
    - Lo que se borra desde el disco va a la papelera del disco, y desde la carpeta, a la
      suya.
13. **Quién ve el espacio y el disco** (precisa §6 y §9). El tamaño y lo libre de un disco
    los ve quien tiene permiso sobre él. De una carpeta se dice en qué disco está, por el
    nombre de su montaje; la ruta sigue siendo solo para el admin. Quien no tiene ese
    disco ve además el espacio libre, como antes.
