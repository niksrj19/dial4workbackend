# Edge: one shared HTTPS front door for every app on the VPS

```
Internet :80/:443 ─► edge-caddy (/opt/edge) ─┬─► api.dial4work.com   → dial4work api container
                                             ├─► smartcity domain     → smartcity containers
                                             └─► <any new backend>    → its container (2 labels)
```

- **One proxy owns ports 80/443.** Each project is a separate Docker Compose project with its own database and network.
- **Apps publish themselves with Docker labels.** You never edit the proxy to add a site.
- **HTTPS (Let's Encrypt) is automatic** for every domain, and certificates renew on their own.
- **Projects stay isolated.** The `edge` network carries only proxy ↔ app traffic, so apps can't see each other's databases.
- **Caddy reads Docker through a read-only socket proxy.** The internet-facing container can't control Docker.

## One-time setup

```bash
docker network create edge
sudo mkdir -p /opt/edge && sudo chown deploy:deploy /opt/edge
# copy compose.yml and Caddyfile from this folder to /opt/edge, set your email in the Caddyfile
```

Ports 80/443 are currently used by `smartcity-caddy-1`, so start the edge only as part of the move below.

## Publish any backend (the generic part)

In that project's `compose.yml`:

```yaml
services:
  api:
    image: ghcr.io/you/my-backend:${API_TAG:-latest}
    labels:
      caddy: api.mynewsite.com
      caddy.reverse_proxy: "{{upstreams 8080}}"   # the port the app listens on inside its container
    networks: [default, edge]

networks:
  edge:
    external: true
```

Then:
1. Add a DNS A record for `api.mynewsite.com` pointing to the VPS IP.
2. Run `docker compose up -d`. Within a few seconds the site is live on HTTPS.

The proxy needs no changes and no restart. To reuse the deploy script, copy `deploy/deploy.sh` into the project; it works for any service name.

More label examples:

```yaml
labels:
  caddy: example.com, www.example.com              # several domains
  caddy.reverse_proxy: "{{upstreams 3000}}"
  caddy.encode: zstd gzip
  caddy.request_body.max_size: 10MB                # bigger uploads
```

## Moving the existing smartcity site behind the edge (once)

Today `smartcity-caddy-1` holds ports 80/443. The move takes about 30 seconds of downtime for smartcity, and you can switch back instantly.

**Recommended: smartcity publishes with labels too.** In smartcity's `compose.yml`:
1. Remove (or comment out) its `caddy` service.
2. On the service its Caddyfile proxies to, add the labels (domain and port taken from its current Caddyfile) and `networks: [default, edge]`, plus `edge: { external: true }` under `networks:`.
3. Repeat for any other site blocks in its Caddyfile. Anything special (`handle_path`, headers, websockets) can be expressed as labels, or kept in `/opt/edge/Caddyfile`.

**Switch over:**

```bash
cd <smartcity folder> && docker compose stop caddy     # frees ports 80/443
cd /opt/edge && docker compose up -d                   # edge takes over
cd <smartcity folder> && docker compose up -d          # smartcity joins "edge" with its labels
docker compose -f /opt/edge/compose.yml logs -f caddy  # watch certificates being issued
```

**Switch back if anything looks wrong:**

```bash
cd /opt/edge && docker compose down
cd <smartcity folder> && git checkout compose.yml && docker compose up -d
```

## Useful commands

| Task | Command |
|---|---|
| Edge logs | `docker compose -f /opt/edge/compose.yml logs -f caddy` |
| See the generated config | `docker compose -f /opt/edge/compose.yml exec caddy cat /config/caddy/Caddyfile.autosave` |
| Restart the edge | `docker compose -f /opt/edge/compose.yml restart caddy` |

## Notes

- **Visitor IP:** Caddy sets `X-Forwarded-For` from the real connection and ignores any value a visitor sends. If you later put Cloudflare's proxy (orange cloud) in front, add Cloudflare's IP ranges as `trusted_proxies` in the Caddyfile's global options.
- **Image version:** the image tag `ci-alpine` follows the project's main branch. To freeze a version, use the image digest from `docker images --digests`.
