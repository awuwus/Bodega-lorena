# POS Bodega — Abarrotes + Frutas y Verduras

Punto de venta web para una bodega peruana atendida por una sola persona: se vende tocando **imágenes**,
con búsqueda instantánea, balanza, Yape/Plin, fiados, caja con cierre y ganancia, inventario, pedidos por WhatsApp y dashboard.

Stack: React 19 + Vite + Tailwind 4 · Node + Express 5 · Prisma 7 + PostgreSQL · todo en español y soles (S/).

## Cómo se atiende más rápido sin autoservicio

| Flujo | Cómo funciona |
|---|---|
| **El cliente embolsa, el cajero pesa** | Bolsa a la balanza, se toca el producto y se agrega solo cuando el peso se estabiliza (descuenta el peso de la bolsa). |
| **Bolsas pre-pesadas** | Etiqueta EAN-13 de peso variable (`21` + PLU + gramos). Guarda el **peso**, no el precio: si cambia el precio se cobra el vigente. Se imprimen en Inventario → Etiquetas. |
| **Cantidad rápida y por monto** | `10*pan` o los botones ×2 ×3 ×5 ×10. El botón **S/** en pan/huevos calcula cuántos alcanzan. En frutas y verduras: “S/ 2 de limón”. |
| **Pedidos por WhatsApp** | El casero escribe, el sistema interpreta el texto, tú revisas, armas la bolsa y al llegar se cobra en un clic. |
| **Varios clientes a la vez** | Mientras uno embolsa o va a buscar algo, **Otro cliente (F4)** abre otra venta sin perder la actual. Las pestañas *Cliente 1, Cliente 2…* (hasta 6) muestran el total de cada uno; se cambia con un toque y se cobra cada uno por separado. Los pedidos de WhatsApp y las ventas en espera se retoman en su propia pestaña. |
| **Stock solo donde sirve** | Lo que se pesa (frutas y verduras del mercado) viene con **Controlar stock** apagado: no se descuenta, no sale “Sin stock” ni avisos, y no hace falta registrar la compra del mercado. Los kilos vendidos y la ganancia sí salen en los reportes. Se prende o apaga en la ficha de cada producto. |
| **Primero lo que se toca** | En Vender, la pestaña *Todo* muestra ⚖️ **Para pesar** (frutas, verduras, granos a granel), luego 🥖 **Sueltos y packs** (pan, huevos, packs) y al final 📦 **Con código de barras**, que normalmente entran con el lector. En cada grupo van primero los ⭐ favoritos (la dueña los fija con la estrella) y después lo que más se vendió en 30 días. La pestaña 🕒 **Recientes** muestra lo último vendido. |

## Requisitos

Node.js 20.19+ (recomendado 22) y PostgreSQL 16+ (con Docker o instalado en tu PC).

## Puesta en marcha (desarrollo)

```bash
npm install

# 1) Base de datos — Docker:
docker compose up -d db
#    …o PostgreSQL local:
sudo -u postgres psql -c "CREATE ROLE bodega LOGIN PASSWORD 'bodega' CREATEDB;" \
                      -c "CREATE DATABASE bodega OWNER bodega;"

cp backend/.env.example backend/.env
npm run db:generate
npm run db:deploy                       # crea las tablas
SEED_ADMIN_PASSWORD=tu-clave-admin SEED_CASHIER_PASSWORD=tu-clave-caja npm run db:seed
npm run dev                             # API :3000 + pantallas http://localhost:5173
```

El seed carga 33 productos con imágenes, 3 caseros, **30 días de ventas**, una caja abierta hoy, un pedido por armar,
una venta en espera y mensajes de WhatsApp. Usuarios: `admin` (dueña, ve todo) y `caja` (cajero).
Si no pasas contraseñas se generan al azar y se muestran **una sola vez**.
`npm run db:seed:force` borra todo y vuelve a cargar.

**Empezar de verdad con el catálogo de la demo:** `npm run db:clear-history` muestra qué se borraría y
`npm run db:clear-history -- --yes` borra ventas, cajas, caseros/fiados, pedidos de WhatsApp, compras, merma,
historial de precios y el correlativo de tickets. Se quedan las categorías, los productos **con su stock**, los packs,
los usuarios y los ajustes. Después abre la caja para vender.

### Qué probar

1. **Vender** (`/pos`): toca *Papa blanca* → se abre el pesaje (simulador de balanza: mueve el deslizador y se agrega solo; o escribe/elige ¼ ½ ¾ 1 kg; o “Por monto”). Escribe `3*leche` + Enter. Pausa con **F4**, cobra con **F2**. Prueba Efectivo con vuelto, Yape/Plin, Fiado y Mixto.
2. **Visor del cliente**: botón *Visor* de la barra lateral, ábrelo en otra ventana/monitor.
3. **Pedidos**: elige un mensaje, corrige lo que entendió, *Crear pedido*, *Ya está armado*, *Cobrar*. Puedes simular mensajes nuevos.
4. **Inventario**: foto, precios con margen, compras, merma, hoja PLU y etiquetas de bolsas.
5. **Ventas** (dashboard, solo dueña), **Caja** (abrir, movimientos, cierre por billetes con ganancia), **Fiados**, **Precios** (tabla rápida con Enter/Tab).

Atajos: `F2` cobrar · `F4` pausar · escribir en cualquier parte busca · `Enter` en la búsqueda agrega el primer resultado · el escáner funciona sin hacer clic.

## Pruebas

```bash
npm run typecheck
npm test        # shared (36) + backend (42, contra una base aparte "bodega_test")
```

## Registrar productos con el lector de código de barras

El lector USB funciona como un teclado (escribe el código y pulsa Enter); no hay que instalar nada.

- **Inventario → Registrar con lector** (solo la dueña): escanea; si el código ya existe se abre su ficha, si es nuevo
  se abre la ficha con el código puesto y, si existe en **Open Food Facts**, también el nombre y la foto del empaque.
  El cursor queda en el precio: escribe precio, Enter, costo, Enter y se guarda. El modal queda listo para el siguiente.
- **Vender**: si escaneas un código que no existe y eres la dueña, te ofrece **asignarlo a un producto que ya existe**
  o **registrarlo nuevo**; en los dos casos lo agrega a la venta.
- **Abarrotes de la demo**: traen códigos inventados (`77599000000…`). La primera vez que escanees el producto real, elige
  “Es un producto que ya existe” y búscalo: el código real queda guardado y desde ahí entra solo. Así no se duplica.
  También desde *Registrar con lector* → “¿Ya está en la lista? Asignar este código”.
- A Open Food Facts solo se envía el código de barras. Para no consultarlo: `PRODUCT_LOOKUP=off` en `backend/.env`.

## Balanza real

Chrome o Edge, en la PC de la caja: **Ajustes → Balanza → Conectar balanza** (o el indicador ⚖️ en Vender) y elige el puerto USB/serie.
La primera vez se elige el puerto; después **se conecta sola** al abrir el sistema y se reconecta si desenchufas el cable.

- La balanza debe estar en **envío continuo** (la mayoría lo trae así o se cambia en su menú). El peso se ve en vivo en
  Vender, en el pesaje y en Ajustes.
- Al pesar: eliges el producto (ej. tomate), pones la bolsa y, cuando el peso se queda quieto (`Esperar (ms)` en Ajustes,
  tolera temblores de ±5 g), se agrega solo. Si salió de más, quita la línea del carrito o saca tomates antes de que se agregue.
  No vuelve a agregar mientras la misma bolsa siga encima: hay que retirarla primero.
- Si la balanza marca `US` (inestable) nunca se agrega; con `ST` (estable) sí.
- Formatos que entiende: `ST,GS,  0.250kg`, `US,GS, 1.205 kg`, `1.205 kg`, `0250 g`, `+001.350`, `W: 0,750 kg`.
  En **Ajustes → Balanza** se ve la última línea que llegó: si no aparece nada, prueba otros baudios (9600 o 2400).
  El lector está en `shared/src/scale.ts` (`parseScaleLine`), con pruebas.
- **Poner en cero** (tara) descuenta el peso actual, por ejemplo una bandeja.
- Sin balanza se usa el simulador.

## Despliegue en internet (VPS con Docker)

1. Un VPS con Docker y un dominio con registro **A** hacia su IP (puertos 80 y 443 abiertos).
2. `cp .env.production.example .env.production` y completa `DOMAIN`, `POSTGRES_PASSWORD` y `ADMIN_PASSWORD`.
3. `docker compose --env-file .env.production --profile prod up -d --build`

Caddy consigue el HTTPS solo. Al arrancar, la app aplica las migraciones y crea la cuenta de la dueña la primera vez.
`SEED_DEMO=1` carga además los datos de ejemplo (para una bodega real déjalo en `0` y agrega tus productos en Inventario).
Las fotos subidas viven en el volumen `bodega_uploads`, la base en `bodega_pgdata`.

> Sin Docker: `npm run build` y luego `PORT=3000 npm start` (con `backend/.env`) sirven API y pantallas juntas; pon Caddy o nginx delante.

## Publicar con Portainer (imágenes ya construidas)

Cada versión se publica sola como imágenes en GitHub Packages al subir una etiqueta (`git tag v1.0.1 && git push origin v1.0.1`):

- `ghcr.io/awuwus/bodega-lorena` — la app (API + pantallas)
- `ghcr.io/awuwus/bodega-lorena-backup` — el respaldo diario

Para instalar en un servidor con Portainer (sin compilar nada en el servidor):

1. Un dominio con registro **A** hacia la IP del servidor, y los puertos 80 y 443 libres.
2. Portainer → **Stacks → Add stack → Web editor**: pega [`portainer-stack.yml`](portainer-stack.yml).
3. En **Environment variables** pon `DOMAIN`, `POSTGRES_PASSWORD` (solo letras y números) y `ADMIN_PASSWORD`
   (o usa *Load variables from .env file* con tu copia completada de `.env.production.example`).
4. **Deploy the stack.** Entra a `https://TU-DOMINIO` con `admin` y la clave que pusiste.
5. Nube para los respaldos: Containers → `…-backup-1` → **Console** → `/bin/sh` → `rclone config` (pasos en
   [Respaldos](#respaldos-automáticos-todos-los-días-a-la-nube)); luego agrega `RCLONE_REMOTE=nube-cifrada:` a las
   variables y **Update the stack**.

Actualizar a otra versión: cambia `BODEGA_VERSION` (por defecto `1.0`) y **Update the stack** con *Re-pull image*.
Si las imágenes del paquete son privadas, agrega en Portainer → Registries el registro `ghcr.io` con tu usuario de
GitHub y un token con permiso `read:packages`.

## Seguridad

- Contraseñas con scrypt; sesión por cookie HttpOnly + SameSite (Secure tras el proxy); en la base solo se guarda el hash del token.
- **La sesión de la dueña se cierra sola tras 30 min sin uso**: si entra en la PC del mostrador y se va, el cajero no se queda
  con sus permisos (anular ventas, ver ganancias, crear usuarios). La del cajero dura un turno (12 h sin uso).
- Límite de intentos de ingreso: 5 por equipo y usuario, y 20 por usuario desde cualquier lugar (bloqueo de 15 min).
- **Quién hizo qué**: cada salida o entrada de efectivo, compra, merma, abono de fiado y Yape/Plin marcado como revisado guarda
  quién lo hizo, y se ve en Caja, Inventario y Fiados ("· por Rosa").
- Verificación de origen en las escrituras (CSRF), cabeceras con CSP, roles dueña / cajero, fotos validadas por su contenido.
- La app no arranca en producción si la clave de la base de datos es la de ejemplo.
- `.env.production`, `rclone/` y `respaldos/` están en `.gitignore`: nunca los subas a git.

**Olvidé la contraseña** (por ejemplo la dueña):

```bash
docker compose --env-file .env.production exec app node backend/dist/reset-password.js admin
# en desarrollo:  npm run user:reset-password -- admin
```

Muestra una contraseña nueva **una sola vez**, reactiva al usuario y cierra sus sesiones. Cámbiala luego en Ajustes.

## Respaldos (automáticos, todos los días, a la nube)

El servicio `backup` del docker-compose copia cada día a las `BACKUP_HOUR` (hora de Lima) la base de datos y las fotos:

- **En el servidor**: `./respaldos/AAAA-MM-DD_HHMM/` con `bodega.dump`, `fotos.tar.gz` y `SHA256SUMS` (se guardan `BACKUP_KEEP_DAYS` días).
- **En la nube**, si configuras `RCLONE_REMOTE`: la misma carpeta, **cifrada antes de salir del servidor** (`BACKUP_KEEP_CLOUD_DAYS` días).
- La dueña ve el estado en **Ajustes → Respaldos**. Si el último falló o tiene más de 36 h, la tarjeta sale en rojo y aparece
  un punto rojo en "Ajustes" del menú.

Si el servidor se arranca y aún no hay respaldo del día, se hace uno al momento. Un respaldo de la bodega pesa pocos MB.

### Configurar la nube (una sola vez, ~15 min)

Sirve cualquier nube compatible con rclone: Google Drive (15 GB gratis), Backblaze B2 o Cloudflare R2 (capa gratuita).

1. En tu PC instala rclone (https://rclone.org/downloads/) y ejecuta `rclone config`:
   - `n` → nombre `nube` → tu proveedor (ej. `drive`) → sigue los pasos (Drive abre el navegador para autorizar).
   - `n` → nombre `nube-cifrada` → tipo `crypt` → remote `nube:bodega-respaldos` → nombres `standard` →
     contraseña: `g` (generar) y también la segunda (*salt*).
2. **Guarda las dos contraseñas del cifrado fuera del servidor** (en papel en un lugar seguro o en un gestor de contraseñas).
   Sin ellas los respaldos de la nube **no se pueden abrir**, por nadie.
3. Copia tu configuración (`rclone config file` dice dónde está) al servidor como `./rclone/rclone.conf`, junto al `docker-compose.yml`.
4. En `.env.production` pon `RCLONE_REMOTE=nube-cifrada:` y aplica: `docker compose --env-file .env.production --profile prod up -d`.
5. Prueba ya mismo:
   `docker compose --env-file .env.production exec backup sh /scripts/backup.sh` → debe terminar con "copiado a la nube" y
   Ajustes → Respaldos en verde.

### Restaurar

```bash
docker compose --env-file .env.production stop app
docker compose --env-file .env.production exec backup sh /scripts/restore.sh /respaldos/2026-12-03_0300
docker compose --env-file .env.production start app
```

Pide escribir `RESTAURAR` y comprueba las sumas antes de tocar nada. **Si se perdió el servidor**: instala uno nuevo (pasos de
Despliegue) con el mismo `rclone.conf`, baja el respaldo y restáuralo:
`docker compose --env-file .env.production exec backup rclone copy nube-cifrada:2026-12-03_0300 /respaldos/2026-12-03_0300`.

**Una vez al mes**, comprueba que un respaldo de verdad se puede restaurar, en una base aparte (no toca la real):

```bash
createdb bodega_prueba && RESTORE_CONFIRM=RESTAURAR DATABASE_URL=postgresql://USUARIO:CLAVE@localhost:5432/bodega_prueba \
  sh scripts/restore.sh respaldos/2026-12-03_0300 && dropdb bodega_prueba
```

Sin Docker: `DATABASE_URL=… BACKUP_DIR=/ruta/respaldos npm run backup` desde cron (necesita `pg_dump` 18 y, para la nube,
`rclone`). Pon el mismo `BACKUP_DIR` a la app para que Ajustes muestre el estado.


## WhatsApp

Hoy funciona la **bandeja con simulador** (pantalla Pedidos) y el **webhook oficial de Meta** (`/api/whatsapp/webhook`)
con verificación de firma `X-Hub-Signature-256`. Las respuestas automáticas quedan para una fase posterior.

1. En developers.facebook.com crea una app con el producto **WhatsApp** (Cloud API) y un número de prueba o el de tu bodega.
2. Define en el servidor `WHATSAPP_VERIFY_TOKEN` (texto que inventes) y `WHATSAPP_APP_SECRET` (*App secret* de la app).
3. En Meta → WhatsApp → Configuration → Webhook: URL `https://TU-DOMINIO/api/whatsapp/webhook`, el mismo token de verificación, y suscríbete al campo **messages**.
4. Los mensajes llegan a **Pedidos**. Si el celular coincide con el de un casero, se asocia solo.
5. En producción pon `WHATSAPP_SIMULATOR=off`.

Sin las dos variables, el webhook queda apagado (rechaza todo).

## Límites conocidos

- Prisma 7 es reciente: en logs puede salir el aviso `client.query() when already executing` de `pg` (viene del motor interno, es inofensivo).
- El ticket es interno, **no** un comprobante electrónico SUNAT; facturación electrónica no está incluida.
- El Dockerfile (y el servicio `backup`) no se pudo construir en la máquina de desarrollo (no tenía Docker); se verificó el equivalente: `npm run build` + `node backend/dist/server.js`, y `scripts/backup.sh` / `restore.sh` con PostgreSQL 18 local (respaldo, restauración en una base aparte y aviso de fallo). La subida con rclone no se probó: hazlo con el paso 5 de “Configurar la nube”. Revisa los logs del primer arranque.
- Las fotos de marcas son de la comunidad de Open Food Facts; reemplázalas por fotos propias cuando puedas (ver `CREDITS.md`).

## Estructura

```
shared/    lógica pura con pruebas: dinero, redondeo, códigos de barras, buscador, intérprete de pedidos, catálogo demo
backend/   API Express 5 + Prisma (prisma/schema.prisma, migraciones, seed) y pruebas de integración
frontend/  pantallas React (src/pages), balanza (lib/scale.ts), carrito (lib/cart.ts)
scripts/   fetch-product-images.mjs (descarga de imágenes con créditos)
```
