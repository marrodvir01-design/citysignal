# Deploy to Cloudflare / Publicar en Cloudflare

Everything here fits Cloudflare's free plan. / Todo cabe en el plan gratis de Cloudflare.

## English

1. Create a D1 database named `citysignal` (Storage & databases → D1) and put its id in `wrangler.toml` (`database_id`).
2. In the database's Console, run the contents of `api/schema.sql` to create the tables.
3. Workers & Pages → Create → Continue with GitHub → pick this repository.
   - Project name: `citysignal` (must match `name` in `wrangler.toml`).
   - Build command: leave empty (`wrangler deploy` runs `scripts/build.mjs` itself).
   - Deploy command: `npx wrangler deploy`.
4. Settings → Builds → Production branch: the branch you want live.
5. Optional: add a secret `HASH_SALT` (any long random text) in Settings → Variables and Secrets, and `TURNSTILE_SECRET` if you turn on the bot check.

## Español

1. Crea una base D1 llamada `citysignal` (Storage & databases → D1) y pon su id en `wrangler.toml` (`database_id`).
2. En la Console de la base, corre el contenido de `api/schema.sql` para crear las tablas.
3. Workers & Pages → Create → Continue with GitHub → elige este repositorio.
   - Nombre del proyecto: `citysignal` (debe coincidir con `name` en `wrangler.toml`).
   - Build command: vacío (`wrangler deploy` ya corre `scripts/build.mjs`).
   - Deploy command: `npx wrangler deploy`.
4. Settings → Builds → Production branch: la rama que quieres en línea.
5. Opcional: agrega el secreto `HASH_SALT` (cualquier texto largo al azar) en Settings → Variables and Secrets, y `TURNSTILE_SECRET` si activas la verificación contra bots.
