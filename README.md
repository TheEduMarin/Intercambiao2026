# 🎁 Amigo Secreto

App web para organizar un intercambio de regalos: un código para el grupo, un PIN
por persona y un sorteo aleatorio que nadie —ni el organizador— puede espiar.

## Cómo funciona

1. Alguien **crea el grupo** (queda como organizador) y comparte el código de 6 caracteres.
2. Cada amigo **se une con el código**, su nombre y un PIN de 4-8 dígitos. Ese PIN es su contraseña.
3. Todos llenan su **lista de deseos** (solo la ve quien le toque regalarle).
4. El organizador marca **exclusiones** (quién no debe sacar a quién: parejas, hermanos,
   dos que no se llevan bien) y **sortea**, en el momento o **programando fecha y hora**.
5. Si hay sorteo programado, todos ven un **contador en su propia hora** y el servidor
   sortea solo cuando llega el momento, aunque nadie esté conectado.
6. Cada uno entra y abre **solo su propia asignación**.

## Stack

| Parte | Tecnología |
| --- | --- |
| Backend | Node 20 + Express, sesión JWT (HS256) en cookie `httpOnly`, PIN con `scrypt` |
| Datos | Postgres gestionado (producción) o JSON en disco (desarrollo), misma interfaz |
| Frontend | React 19 + Vite |

## Correr en local

Dos terminales:

```bash
# terminal 1 — API en http://localhost:4000
cd backend && npm install && npm run dev

# terminal 2 — web en http://localhost:5173
cd frontend && npm install && npm run dev
```

Vite redirige `/api` al backend, así que la cookie de sesión viaja en el mismo origen.

### Variables de entorno (backend)

Ver `backend/.env.example`. Las que importan:

| Variable | Default | Para qué |
| --- | --- | --- |
| `JWT_SECRET` | — | **Obligatoria en producción.** Firma las sesiones. En desarrollo se genera sola en `data/.dev-jwt-secret` |
| `TRUST_PROXY` | `false` | `1` si hay un proxy delante (ver abajo). No es un servicio aparte ni cuesta nada |
| `PORT` | `4000` | Puerto del API |
| `DATABASE_URL` | — | Postgres. Sin ella se usa el archivo JSON local |
| `DATABASE_SSL` | `verify` | `no-verify` para no comprobar el certificado, `off` para local sin TLS |
| `DATABASE_CA_CERT` | — | CA del proveedor en PEM. Con Supabase no hace falta: su raíz viene incluida |
| `DATA_DIR` | `backend/data` | Solo en modo archivo JSON |
| `CORS_ORIGIN` | `http://localhost:5173` | Orígenes permitidos, separados por coma |
| `RETENTION_DAYS` | `90` | A los cuántos días se borran solos los grupos |
| `GEOFILTER` | `off` | Filtro geográfico por rangos de IP; `on` para activarlo |
| `GEO_ALLOW_EXTRA` | — | IP o CIDR siempre permitidos, separados por coma |
| `RATE_*`, `MAX_*` | ver `.env.example` | Topes por IP y por grupo |

## API

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| `POST` | `/api/groups` | cualquiera | Crea grupo + organizador, abre sesión |
| `POST` | `/api/groups/join` | cualquiera | Se une con código, nombre y PIN |
| `POST` | `/api/login` | cualquiera | Vuelve a entrar |
| `POST` | `/api/logout` | sesión | Sale del grupo activo (`{ todas: true }` sale de todos) |
| `POST` | `/api/switch` | sesión | Cambia cuál de los grupos abiertos es el activo |
| `GET` | `/api/me` | — | Estado de la sesión actual |
| `GET` | `/api/group` | sesión | Datos del grupo y participantes |
| `PATCH` | `/api/me` | sesión | Guarda la lista de deseos |
| `GET` | `/api/assignment` | sesión | **Solo la propia** asignación |
| `PATCH` | `/api/group` | organizador | Nombre, presupuesto, fecha, notas |
| `PUT` | `/api/group/exclusions` | organizador | Reemplaza la lista de pares excluidos |
| `PUT` | `/api/group/schedule` | organizador | Programa (ISO UTC) o cancela (`null`) el sorteo automático |
| `DELETE` | `/api/group/members/:id` | organizador | Saca a alguien (antes del sorteo) |
| `POST` | `/api/group/draw` | organizador | Hace el sorteo |
| `POST` | `/api/group/reset-draw` | organizador | Lo deshace si nadie lo vio aún |

## Decisiones

- **El sorteo no se puede espiar, ni por el organizador.** Las asignaciones viven en el
  servidor; el único endpoint que revela una es `/api/assignment` y solo devuelve la de
  quien pregunta. `/api/group` nunca las incluye. Lo único que el organizador ve de más
  es `hasRevealed` / `revealedCount`: **quién ya abrió su resultado, nunca cuál**. Para los
  demás participantes ese dato ni siquiera se serializa.
- **Sorteo programado.** El organizador fija fecha y hora; se guarda como instante UTC
  (`drawAt`) y el navegador lo muestra y cuenta en la zona horaria de cada quien, sin
  que nadie tenga que convertir nada. El sorteo lo hace el servidor (`src/scheduler.js`):
  un intervalo cada 15 s más una pasada al inicio de cada request, así se cumple a tiempo
  aunque el proceso se haya reiniciado. Si al llegar la hora falta gente o las exclusiones
  son imposibles, no sortea: cancela la programación y deja el motivo en `autoDrawStatus`
  para que el organizador lo vea.
- **Sorteo imparcial.** `crypto.randomInt` (no `Math.random`) y backtracking con orden
  aleatorio: respeta las exclusiones y, si no hay combinación posible, lo dice en vez
  de colgarse. Ver `backend/src/draw.js`.
- **Reiniciar el sorteo solo si nadie lo vio**, para que el organizador no pueda
  repetirlo hasta que le salga el resultado que quiere.
- **Nada de emails.** El código del grupo se comparte por chat y el PIN se guarda
  hasheado con `scrypt` + salt.

### Sobre `TRUST_PROXY` (no implica ningún costo)

No es un servicio que haya que contratar ni un contenedor que levantar: es **una
línea de configuración**. Toda plataforma de despliegue pone su propio balanceador
delante de tu app para terminar el HTTPS — eso viene incluido hasta en los planes
gratuitos. Ese balanceador es "el proxy".

El problema que resuelve: cuando hay un balanceador en medio, la conexión que ve
Node viene siempre de la IP interna de la plataforma, igual para todos los usuarios.
La IP real del visitante llega en la cabecera `X-Forwarded-For`. `TRUST_PROXY` le
dice a Express si creerle a esa cabecera.

| Dónde desplegás | Valor | Si te equivocás |
| --- | --- | --- |
| Render, Railway, Fly, Koyeb, o detrás de Nginx | `loopback, linklocal, uniquelocal` | Sin ponerlo, **todos los usuarios cuentan como una sola IP**: los primeros agotan los límites y el resto recibe `429` |
| Node expuesto directo a internet en un VPS | vacío | Poniéndolo, cualquiera falsea `X-Forwarded-For` y evade los límites |

Si te equivocás en el primer sentido, el servidor lo avisa en los logs la primera vez
que llega una cabecera `X-Forwarded-For` con `TRUST_PROXY` apagado. Y al arrancar
siempre imprime en qué modo está.

**Por qué nombres de rangos y no un número.** `TRUST_PROXY=1` significa "confía en
un salto". Render mete varias capas con IP privada, así que con `1` el servidor se
queda con una dirección interna (`10.x`) en vez de la del visitante: el filtro
geográfico bloquea a todo el mundo y los límites cuentan a todos juntos. Con
`loopback, linklocal, uniquelocal` se descartan todos los saltos privados y queda
la primera IP pública, sin importar cuántas capas haya. Tampoco se puede falsear:
lo que inyecte el visitante en `X-Forwarded-For` queda a la izquierda de su propia
IP, así que nunca gana.

> Cuidado con el tipo de dato: Express interpreta un **string** como lista de IPs o
> de rangos con nombre, y un **número** como cantidad de saltos. Una variable de
> entorno siempre llega como texto, así que `src/config.js` convierte los valores
> numéricos; `tests/trustproxy.test.mjs` verifica el comportamiento real con
> peticiones y distintas cadenas de `X-Forwarded-For`.

## Varios grupos a la vez

Una misma persona puede estar en el amigo secreto de la familia y en el de la
oficina sin entrar y salir. La cookie guarda **una sesión por grupo** y cuál está
activa; la interfaz muestra un selector arriba cuando hay más de uno.

```
{ ses: [{ g: grupoId, m: miembroId, v: tokenVersion }], act: grupoId }
```

- Crear o unirse a otro grupo **suma** una sesión en vez de reemplazar la actual.
- Cambiar de grupo (`/api/switch`) no pide el PIN: ya está autenticada.
- Cada grupo tiene su propio nombre, lista de deseos y rol: en uno podés ser
  organizadora y en otro no.
- "Salir" cierra solo el grupo activo (y revoca ese token de verdad, subiendo su
  `tokenVersion`); los demás siguen abiertos. Hay un "salir de todos" aparte.
- Si te sacan de un grupo, esa sesión desaparece sola de la lista sin tocar las otras.
- Tope de **10 grupos simultáneos** por cookie. Al llegar devuelve un error claro
  en vez de echar en silencio al más viejo.

El token sigue sin llevar datos personales, y el formato viejo de una sola sesión
se sigue aceptando para no echar a quien ya tenía la cookie.

## Almacenamiento

Dos backends detrás de la misma interfaz (`src/db.js` expone solo `read()` y
`write()`); se elige con `DATABASE_URL`:

| | Cuándo | Qué pasa en un redespliegue |
| --- | --- | --- |
| **Postgres** (`src/store/postgres.js`) | Producción | Los datos sobreviven |
| **Archivo JSON** (`src/store/json.js`) | Desarrollo local | Se pierden si el disco es efímero |

**Por qué importa.** Los datos pesan nada: un grupo de 15 personas con listas de
deseos completas ocupa **11 KB** (unos 760 bytes por participante). El problema no
es el tamaño sino la durabilidad: en los planes gratuitos el filesystem suele ser
efímero, y perder la base *después* del sorteo es irreparable — no se puede volver
a sortear sin arruinar la sorpresa de quienes ya miraron.

### Crear y actualizar el esquema

```bash
cd backend
DATABASE_URL="postgres://…" npm run migrate             # primera vez: crea las tablas
DATABASE_URL="postgres://…" npm run migrate -- --status # qué hay aplicado y qué falta
```

El script no carga la configuración de la app: corre sin `JWT_SECRET` ni ninguna
otra variable. También acepta `--url postgres://…` y `--ssl no-verify`.

**No hace falta acordarse de correrlo**: el servidor aplica las migraciones
pendientes al arrancar, con el mismo código. El script existe para cuando querés
hacerlo aparte — un deploy que no debe tocar el esquema, revisar el estado, o
migrar antes de levantar la versión nueva.

Para cambiar la base se agrega una entrada al final de
`src/store/migrations.js`; **nunca se edita una ya aplicada**, porque las bases
que ya la corrieron no volverían a hacerlo y quedarían distintas a las nuevas.

```js
{ id: 2, nombre: 'lo que hace', sql: `alter table amigo_groups add column …` }
```

Cada migración corre en su propia transacción (si falla, no deja nada a medias ni
se registra) y el migrador toma un *advisory lock* de Postgres, así dos procesos
que arranquen a la vez no la aplican dos veces. La cuenta se lleva en
`amigo_migrations`.

**Cómo funciona el modo Postgres.** Como la base entera es diminuta, se mantiene en
memoria igual que con el archivo y Postgres es el respaldo durable: las lecturas no
tocan la red, solo las escrituras. Una fila por grupo con el grupo completo en
`JSONB`, y en cada escritura se guardan únicamente los grupos cuyo contenido cambió.
El esquema lo manejan las migraciones de más arriba.

**TLS con Supabase.** Supabase no usa una CA pública: firma con su propia PKI
(`Supabase Root 2021 CA`), que no está en el almacén de confianza de Node. Sin
hacer nada, la conexión fallaría con *self-signed certificate in certificate
chain*. En vez de apagar la verificación, esa raíz —que es pública— viene en
`src/data/supabase-ca.pem` y se usa sola cuando el host es de Supabase, así que
el certificado **se verifica de verdad** sin configurar nada. Si algún día la
rotan, se reemplaza con `DATABASE_CA_CERT` sin tocar código.

Dos detalles que conviene tener presentes:

- **Supone una sola instancia** del proceso, porque el estado vive en memoria. Los
  planes gratuitos corren una sola; si algún día escalás a varias, esto hay que
  cambiarlo.
- **Las bases gratuitas se duermen.** Por eso el pool tiene un listener de errores
  (sin él, una conexión ociosa cortada tumba el proceso) y las escrituras reintentan
  una vez. Como las lecturas salen de memoria, un despertar solo se nota al arrancar.

Si Postgres no se puede abrir, el servidor **no arranca**: es mejor eso que atender
con una base vacía y hacer creer que se perdió todo.

## Filtro geográfico (opcional, apagado por defecto)

Con `GEOFILTER=on`, el API responde `403` a las IP que no estén en los rangos
asignados a Bolivia.

**Viene apagado a propósito.** Frena ruido automatizado, pero no es un control de
acceso —cualquier VPN con salida en Bolivia lo pasa— y en cambio sí deja fuera a
gente legítima: alguien de viaje, con roaming, o detrás de ciertos CGNAT. Encima
depende de que `TRUST_PROXY` esté exacto, porque si el servidor no ve la IP real
bloquea a todo el mundo. Para un grupo de amigos el costo supera al beneficio. Los
rangos salen de los datos oficiales de los cinco registros regionales de internet:

```bash
npm run update-prefixes        # regenera backend/src/data/country-prefixes.json
npm run update-prefixes -- BO PE   # varios países
```

Hoy son **98 rangos IPv4** (1,17 millones de direcciones) y **59 IPv6**, todos de
LACNIC. La búsqueda es binaria sobre rangos ordenados, así que cuesta microsegundos
y corta el ruido antes de que llegue a la lógica de la app.

Dos exenciones a propósito: `/api/health` (el monitor de la plataforma de hosting
no está en Bolivia y si lo bloqueamos marca el servicio como caído) y las peticiones
`OPTIONS` (sin el preflight, el navegador muestra un error de CORS en vez del
mensaje real).

**Qué cubre y qué no.** Corta casi todo el tráfico automatizado: los escáneres y
botnets que barren internet no vienen de rangos bolivianos. **No** es un control de
acceso: cualquier VPN con salida en Bolivia lo pasa, y las reglas de verdad (sesión,
permisos, límites) siguen siendo las que protegen los datos. Tampoco es infalible al
revés: un amigo de viaje, con roaming o detrás de ciertos CGNAT puede quedar afuera
por error — para eso está `GEO_ALLOW_EXTRA`, y el servidor registra en el log cada
IP bloqueada para poder habilitarla.

> Este filtro **necesita** `TRUST_PROXY=1` en cualquier plataforma con balanceador.
> Sin eso, todas las peticiones parecen venir de la IP interna del proxy. Por eso en
> producción las IP internas **no** pasan el filtro: si la variable quedó mal, todo
> devuelve `403` y el log dice exactamente por qué, en vez de quedar el filtro
> desactivado en silencio.

## Seguridad

Barreras, de la más barata a la más cara (a propósito: un flood se frena antes de
tocar disco o base).

1. **Cabeceras y superficie mínima.** `nosniff`, `X-Frame-Options: DENY`,
   `Referrer-Policy: no-referrer`, `Cache-Control: no-store` en todo el API (las
   respuestas llevan nombres y listas de deseos; no deben quedar en ninguna caché),
   HSTS en producción y sin `X-Powered-By`.
2. **Filtro geográfico** (`src/geofilter.js`): fuera de los rangos del país, `403`
   antes de tocar nada. Ver la sección de arriba.
3. **Límites por IP** (`src/ratelimit.js`, en memoria y con tope de claves para que
   el propio contador no sea el agujero): general 1200/5 min, crear grupo 5/hora,
   unirse 15/hora, login 20/15 min, escrituras 60/5 min. Responden `429` con
   `Retry-After`. En IPv6 se agrupa por /64.
4. **Cuerpo máximo de 8 KB**: un POST gigante se corta con `413` sin parsearse.
5. **Verificación del JWT** (`src/jwt.js`): firma HS256, emisor, audiencia y
   expiración, con `algorithms` fijo (corta `alg: none` y la confusión de algoritmos).
   Es criptografía pura: una cookie inventada se descarta sin tocar la base.
6. **Sesión revocable.** El JWT lleva solo `sub`, `gid` y `ver` — ningún dato
   personal, porque su contenido es legible por quien tenga la cookie. Cerrar sesión
   incrementa el `tokenVersion` de esa persona y todos sus tokens anteriores mueren;
   sacar a alguien del grupo tiene el mismo efecto. Cookie `httpOnly` + `SameSite=Lax`.
7. **Fuerza bruta del PIN.** Un PIN de 4 dígitos son 10 000 combinaciones y el límite
   por IP no alcanza (basta cambiar de IP), así que hay bloqueo **por cuenta**: 5 PIN
   fallidos por nombre/grupo cada 15 min. El login responde lo mismo exista o no el
   nombre, y gasta el mismo tiempo en ambos casos (hash de relleno), para que no se
   pueda deducir quién está en un grupo.
8. **`scrypt` asíncrono.** La versión síncrona bloquea el event loop ~100 ms por
   intento: unos pocos logins simultáneos bastarían para tumbar el proceso.
9. **Topes de crecimiento**, porque la base vive en memoria: 60 participantes por
   grupo, 2000 grupos, y borrado automático de grupos a los 90 días.
10. **Datos mínimos de salida** (`src/serialize.js`): los participantes no reciben ids
   internos ni las exclusiones (dicen quién es pareja de quién); el organizador recibe
   los ids porque los necesita. El hash del PIN, `tokenVersion` y las asignaciones no
   salen nunca.

Lo que **no** cubre: el `db.json` está sin cifrar en el servidor (quien administre la
máquina lo lee), no hay 2FA ni recuperación de PIN, y no hay protección contra un
organizador malicioso dentro de su propio grupo. Está dicho en el aviso de privacidad
de la app.

## Pruebas

```bash
# todo lo que no necesita navegador: sorteo, sorteos programados, 20 intentos de
# romper la sesión, TRUST_PROXY, los 157 rangos del filtro geográfico, el
# almacenamiento en sus dos backends (incluido sobrevivir a un reinicio real)
# y las migraciones (crear, actualizar, revertir un fallo, concurrencia)
npm install && npm test

# Los bloques de Postgres y migraciones se omiten si no hay base. Para incluirlo basta con tener
# un Postgres local corriendo (se crea y borra una base temporal sola), o:
#   TEST_DATABASE_URL=postgres://… npm test

# API de punta a punta: permisos, privacidad, programación, sorteo (backend corriendo)
cd backend && ./smoke.sh

# navegador real: 4 participantes en sesiones separadas, selector de grupos,
# contador y sorteo automático
# (necesita Google Chrome instalado y los dos servidores levantados)
npm run test:ui
```

`tests/ui-schedule.test.mjs` programa el sorteo al siguiente minuto en punto y espera
de verdad a que el contador llegue a cero, así que tarda unos dos minutos: comprueba
que la página se actualiza sola sin recargar.

## Desplegar en Render

Un solo servicio web: el backend sirve el frontend compilado desde el mismo
origen, así que no hace falta hosting aparte ni disco persistente.

1. **Base de datos.** Crear un proyecto en Supabase y copiar la cadena del
   **Session pooler (puerto 5432)**, no las otras dos:
   - la *Direct connection* resuelve solo por IPv6 y Render no tiene salida IPv6;
   - el *Transaction pooler* (6543) rompe el `pg_advisory_lock` de las migraciones,
     que es un lock de sesión.
> El build instala las `devDependencies` del frontend con `--include=dev` a
> propósito: Render define `NODE_ENV=production` también durante la compilación,
> y sin ese flag npm se saltaría Vite y el build fallaría con `vite: not found`.

2. **Servicio.** En Render: *New → Blueprint*, apuntar a este repo. `render.yaml`
   ya trae build (`npm run build`), start (`npm start`), health check y
   `TRUST_PROXY=1`, y hace que Render **genere solo** el `JWT_SECRET`.
3. **Única variable a mano:** `DATABASE_URL`, con la cadena del paso 1. El TLS
   funciona sin configurar nada: la CA de Supabase viene en el repo.
4. Listo. El servidor **aplica las migraciones al arrancar**: en el primer
   despliegue se crea el esquema sin correr nada aparte.

Qué debería decir el log del primer arranque:

```
[geo] filtro activo para BO (98 rangos IPv4 y 59 IPv6, …)
[db] aplicando 001 · esquema inicial…
[db] Postgres listo (0 grupo(s) cargados)
[config] TRUST_PROXY=1: la IP se toma de X-Forwarded-For…
[web] sirviendo el frontend desde …/frontend/dist
```

Dos cosas del plan gratuito que conviene tener presentes:

- **Render duerme el servicio** tras unos 15 minutos sin visitas; la primera
  carga después tarda unos segundos. Para un grupo de amigos no molesta.
- **Supabase pausa el proyecto** tras ~7 días sin actividad y hay que reactivarlo
  a mano. Como la app lee de memoria y solo toca la base al escribir o al
  arrancar, puede quedarse quieta varios días. Si la base está pausada, el
  servidor **no arranca** a propósito (mejor que atender con una base vacía).

## Pendiente

- Recuperar el PIN olvidado (hoy lo resuelve el organizador sacando y volviendo a invitar).
- Mejoras de UX/UI.
- Ofuscar el bundle del frontend. Vale aclarar que **no es una medida de seguridad**:
  el frontend no contiene ningún secreto (lo verifica un grep en el bundle) y todas
  las reglas se validan en el servidor. Ofuscar solo agrega fricción a quien quiera
  leer el código.
