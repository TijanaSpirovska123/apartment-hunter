# Deploy (F5.1)

The app runs on the VPS `204.168.179.195` in **`/opt/apartment-hunter`**, as its own Docker Compose project
(`apartment-hunter`, containers `ah_*`). The server's other project in `/opt/project` (its nginx on ports 80/443)
is not touched.

**Address:** https://204.168.179.195:8443 (http://204.168.179.195:8080 redirects there).
The server has no domain name, so the certificate is Caddy's own: the browser warns once ("not private");
choose *Advanced → Continue*. Traffic is still encrypted.

## Automatic deploy

Every push to `main` on GitHub runs `.github/workflows/deploy.yml`. It logs into the server with the
`DEPLOY_SSH_KEY` secret. That key can only start `deploy/deploy.sh` (a forced command in
`/root/.ssh/authorized_keys`), which:

1. fetches `main` and resets `/opt/apartment-hunter` to it,
2. builds the images (when the build fails nothing is replaced, the running app keeps going),
3. `docker compose up -d`: only changed containers restart; the `migrate` job applies new database
   migrations before api and worker start; Caddy needs no reload, its config is inside the image,
4. waits until the api reports healthy and prints the container status.

See the run in GitHub → *Actions*. Run it again by hand there with *Run workflow*.

## Containers

| Container | What |
|---|---|
| `ah_postgres` | PostgreSQL 16, volume `apartment-hunter_pgdata` |
| `migrate` | one-shot `prisma migrate deploy`, then exits |
| `ah_api` | NestJS api on :3000 (Docker network only) |
| `ah_worker` | crawler, matcher, cleanup (Playwright Chromium) |
| `ah_web` | Caddy: the Angular app + `/api` proxy, ports 8443/8080 |

Encrypted PDFs: volume `apartment-hunter_uploads`. Secrets: `/opt/apartment-hunter/.env` (mode 600,
template `deploy/.env.example`). `APP_ENCRYPTION_KEY` there must stay the same as on your computer, or the
PDFs cannot be decrypted; keep a copy in your password manager.

## Useful commands (on the server)

```bash
cd /opt/apartment-hunter
docker compose -f docker-compose.prod.yml ps                 # status
docker compose -f docker-compose.prod.yml logs -f worker     # worker log (crawls)
docker compose -f docker-compose.prod.yml logs -f api
./deploy/deploy.sh                                           # deploy by hand
docker compose -f docker-compose.prod.yml restart worker
```

## Portal logins from the server

`pnpm portal-login <portal>` opens a visible browser, so it runs on your computer and sends the saved login to
the server's api (the certificate is self-made, hence the TLS variable, for this one command only):

```powershell
$env:NODE_TLS_REJECT_UNAUTHORIZED = '0'; pnpm portal-login wggesucht --api=https://204.168.179.195:8443/api
```
