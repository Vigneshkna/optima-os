# Deploying Optima OS on Oracle Cloud Always Free ($0/month)

This guide deploys the full **Optima OS** Docker stack (`api`, `worker`, `postgres` with `pgvector`, and `cloudflared`) on an **Oracle Cloud Infrastructure (OCI) Always Free Ampere A1 Arm64 VM** with zero open inbound web ports, automated off-box `pg_dump` backups, and strict free-tier guardrails.

---

## Verified Free-Tier Resource Envelope

| Resource | Always Free Allocation | Optima OS Usage |
| :--- | :--- | :--- |
| **Compute (Ampere A1 Arm64)** | **2 OCPUs, 12 GB RAM** (1,500 OCPU-hrs & 9,000 GB-hrs/month) | 1 VM (`VM.Standard.A1.Flex`, 2 OCPUs, 12 GB RAM) |
| **Block Volume Storage** | **200 GB** total (Home Region) + 5 volume backups | 1× **180 GB** boot volume (~150+ GB usable) |
| **Outbound Bandwidth** | **10 TB / month** | < 10 GB / month |
| **HTTPS Ingress (Cloudflare Tunnel)** | Free plan (**100 MB** max upload per request) | Easily fits 90-min `.m4a` uploads (~43 MB) |
| **Off-Box DB Backup (Cloudflare R2)** | **10 GB / month**, $0 egress | Compressed daily `pg_dump` (~14-day rolling history) |

---

## Step 1: Provision the Oracle Cloud Ampere A1 VM

> **Important:** Always create your VM and volumes inside your tenancy's **Home Region**. Resources created in secondary regions are **not** Always Free-eligible.

1. Log in to the **Oracle Cloud Console** and navigate to **Compute -> Instances -> Create Instance**.
2. Configure the instance with these exact settings:
   - **Name:** `optima-os-vm`
   - **Placement:** Keep your **Home Region**. If one Availability Domain reports *Out of host capacity*, try another AD in your Home Region.
   - **Image:** Click **Change Image -> Ubuntu -> Canonical Ubuntu 24.04 LTS** (or newer LTS) — ensure the **Ampere / aarch64** build is selected.
   - **Shape:** Click **Change Shape -> Ampere -> `VM.Standard.A1.Flex`**:
     - **OCPUs:** `2`
     - **Memory (GB):** `12`
     - Confirm the **`Always Free-eligible`** badge is displayed.
   - **Networking:** Use the default VCN and **Public Subnet** with **Assign a public IPv4 address** enabled (needed only for SSH management and outbound traffic).
   - **Add SSH Keys:** Select **Generate a key pair for me** (or upload your existing `~/.ssh/id_ed25519.pub`) and save the private key locally (`chmod 600 optima-oci.key`).
   - **Boot Volume:** Check **Specify a custom boot volume size** and set it to **`180` GB** (stays safely within the 200 GB Always Free Block Volume cap while leaving 20 GB of headroom).
3. Click **Create** and note the instance's **Public IPv4 address** once it reaches `RUNNING`.
4. **Keep OCI Security Lists closed:** Do **not** open ports `80`, `443`, `3000`, or `5432` in OCI Ingress Rules. Leave only port `22` (SSH — ideally restricted to your home IP or VPN) open. Cloudflare Tunnel establishes an outbound-only connection from inside Docker.

> **Troubleshooting "Out of host capacity":** Ampere A1 capacity can temporarily fill up in popular regions. Retry during off-peak hours (early morning local time) across available ADs, or deploy locally on your MacBook with the exact same `docker-compose.yml` until capacity opens.

---

## Step 2: Harden Ubuntu & Install Docker + Compose (ARM64)

SSH into your new VM:

```bash
ssh -i ~/optima-oci.key ubuntu@<YOUR_ORACLE_PUBLIC_IP>
```

### 2.1 Update OS & Lock Down Firewall
```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y ca-certificates curl gnupg ufw fail2ban unattended-upgrades

# Allow SSH only; deny all other inbound connections (Cloudflare Tunnel is outbound-only)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw --force enable
sudo ufw status
```

*(Note: Oracle Ubuntu images ship with default `iptables` rules alongside `ufw`. Because Optima OS uses Cloudflare Tunnel outbound, you do not need to open any inbound `iptables` ports.)*

### 2.2 Install Official Docker Engine & Compose Plugin (ARM64)
```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL [https://download.docker.com/linux/ubuntu/gpg](https://download.docker.com/linux/ubuntu/gpg) | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] [https://download.docker.com/linux/ubuntu](https://download.docker.com/linux/ubuntu) \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Run docker without sudo
sudo usermod -aG docker "$USER"
newgrp docker

# Verify ARM64 Docker + Compose
docker --version
docker compose version
```

---

## Step 3: Choose one optional HTTPS ingress

Without a profile, only PostgreSQL, the API and the worker start. The host API is
available at `http://127.0.0.1:8787` by default.

### Caddy (DuckDNS or local development)

Set `CADDY_DOMAIN` to your DuckDNS hostname (no scheme or path) and keep its DNS
record pointed at your VM. **Only for public Caddy**, allow inbound TCP 80 and 443
in both OCI and the host firewall for automatic HTTPS. Keep database and API ports
private. Caddy persists certificates in its Docker volume.

For local testing without DNS, leave `CADDY_DOMAIN=localhost`. Caddy uses its
local CA; clients must trust that CA. This does not create a public hostname.

### Cloudflare Tunnel (custom domain, zero open web ports)

Cloudflare Tunnel gives Optima OS automatic TLS/HTTPS on your custom domain while keeping your Oracle IP hidden and all web ports closed.

1. Open the **Cloudflare Zero Trust Dashboard** (`one.dash.cloudflare.com`).
2. Go to **Networks -> Tunnels -> Create a tunnel**.
3. Choose **Cloudflared**, name it `optima-os`, and click **Save tunnel**.
4. On the **Install and run a connector** screen, choose **Docker** and copy **only the token** after `--token` (this becomes `CLOUDFLARE_TUNNEL_TOKEN` in your `.env`).
5. Click **Next** and add a **Public Hostname**:
   - **Subdomain:** `api` (e.g., `api.yourdomain.com`)
   - **Service Type:** `HTTP`
   - **URL:** `api:8787` *(Docker's internal service name and port from `docker-compose.yml`)*
6. Click **Save tunnel**.

> **Upload size check:** Cloudflare's Free plan supports up to **100 MB per HTTP request body**. Keep iPhone Voice Memos on **Compressed** audio quality (~64 kbps AAC = ~43 MB for a 90-minute meeting) so uploads stay well below the 100 MB ceiling.

---

## Step 4: Configure & Launch Optima OS

Clone your repository and create your production `.env` file on the Oracle VM:

```bash
git clone [https://github.com/](https://github.com/)<YOUR_GITHUB_USER>/optima-os.git ~/optima-os
cd ~/optima-os
cp .env.example .env
chmod 600 .env
```

Generate cryptographically strong secrets directly on the VM:

```bash
# 32-byte AES-256-GCM master key (64 hex characters) — BACK THIS UP IN YOUR PASSWORD MANAGER!
openssl rand -hex 32

# Scoped API Bearer tokens (generate one per client/scope)
openssl rand -hex 32   # owner token (all privacy tiers)
openssl rand -hex 32   # iPhone Shortcuts token (capture/sync)
openssl rand -hex 32   # work token (standard + work_confidential only)
```

Register the tokens in `OPTIMA_API_TOKENS` as a single-quoted JSON array. Each entry lists route
capabilities (`ingest`, `reminders`, `briefing`) and the privacy tiers it may touch
(`tier:standard`, `tier:work_confidential`, `tier:personal_private`, `tier:private_health`,
`tier:financial`):

```bash
OPTIMA_API_TOKENS='[{"name":"owner","token":"<hex>","scopes":["ingest","reminders","briefing","tier:standard","tier:work_confidential","tier:personal_private","tier:private_health","tier:financial"]},{"name":"work","token":"<hex>","scopes":["ingest","briefing","tier:standard","tier:work_confidential"]}]'
```

> **Critical Recovery Warning:** Save `OPTIMA_MASTER_KEY` in a password manager (e.g., Apple Passwords, Bitwarden, 1Password) **outside** the Oracle VM. Without this key, AES-256-GCM encrypted rows (`financial`, `private_health`, `personal_private`) in your PostgreSQL backups cannot be decrypted.

Edit `.env` (`nano .env`) and populate:
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
- `OPTIMA_MASTER_KEY`
- Scoped Bearer tokens (`OPTIMA_API_TOKENS`) and `OPTIMA_TIMEZONE` (e.g. `Asia/Kolkata`)
- `GEMINI_API_KEY` (from Google AI Studio)
- `LLM_FALLBACK_MODELS` (comma-separated fallback chain for `429` limits)
- `CLOUDFLARE_ACCOUNT_ID` & `CLOUDFLARE_AI_TOKEN` (if using Cloudflare Workers AI embeddings)
- `CLOUDFLARE_TUNNEL_TOKEN` or `CADDY_DOMAIN` for the selected ingress (Step 3)
- `AUDIO_RETENTION_DAYS=7`

Start the stack with one profile (the legacy `tunnel` alias also works for `cloudflared`):

```bash
docker compose --profile cloudflared up -d --build
# OR
docker compose --profile caddy up -d --build
```

Verify containers, migrations, and live HTTPS ingress:

```bash
docker compose ps
docker compose logs --tail=50 api worker
curl -fsS https://api.yourdomain.com/api/health  # substitute your configured hostname
# Expected: {"ok":true,"pgvector":true}
```

---

## Step 5: Automated Daily `pg_dump` Backup (Defense-in-Depth)

Even though `clients/mac-vault-sync` continuously mirrors human-readable Markdown and `_backups/optima-graph.json` into your Helumi Obsidian Vault, you should also ship an automated daily PostgreSQL backup off the Oracle VM so you can restore the exact database state in minutes.

### Option A (Recommended): Encrypted Daily Backup to Cloudflare R2 (10 GB Free)

1. In the Cloudflare Dashboard, open **R2 Object Storage**, create a private bucket named `optima-backups`, and create an **R2 API Token** with *Object Read & Write* permission scoped **only** to `optima-backups`.
2. Install `rclone` on the Oracle VM:
   ```bash
   sudo apt-get install -y rclone
   mkdir -p ~/.config/rclone
   ```
3. Configure `~/.config/rclone/rclone.conf` (`chmod 600 ~/.config/rclone/rclone.conf`):
   ```ini
   [r2]
   type = s3
   provider = Cloudflare
   access_key_id = <R2_ACCESS_KEY_ID>
   secret_access_key = <R2_SECRET_ACCESS_KEY>
   endpoint = https://<CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com
   acl = private
   ```
4. Create the backup script at `~/optima-os/scripts/backup-db.sh`:
   ```bash
   #!/usr/bin/env bash
   set -euo pipefail

   PROJECT_DIR="$HOME/optima-os"
   BACKUP_DIR="$HOME/optima-backups-tmp"
   RETENTION_DAYS=14
   TIMESTAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"

   mkdir -p "$BACKUP_DIR"
   chmod 700 "$BACKUP_DIR"

   # Load POSTGRES_USER, POSTGRES_DB, and OPTIMA_BACKUP_PASSPHRASE from .env
   set -a
   # shellcheck disable=SC1091
   source "$PROJECT_DIR/.env"
   set +a

   RAW_DUMP="$BACKUP_DIR/optima-${TIMESTAMP}.sql.gz"
   ENC_DUMP="${RAW_DUMP}.enc"

   # Stream pg_dump out of the running Postgres container
   cd "$PROJECT_DIR"
   docker compose exec -T postgres \
     pg_dump -U "${POSTGRES_USER:-optima}" -d "${POSTGRES_DB:-optima}" --no-owner --no-acl \
     | gzip -9 > "$RAW_DUMP"

   # Encrypt the backup archive before it leaves the VM
   openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
     -in "$RAW_DUMP" -out "$ENC_DUMP" \
     -pass env:OPTIMA_BACKUP_PASSPHRASE

   rm -f "$RAW_DUMP"

   # Upload to Cloudflare R2 and prune remote backups older than 14 days
   rclone copyto "$ENC_DUMP" "r2:optima-backups/daily/optima-${TIMESTAMP}.sql.gz.enc"
   rclone delete "r2:optima-backups/daily" --min-age "${RETENTION_DAYS}d"

   rm -f "$ENC_DUMP"
   echo "[$(date -u)] Backup uploaded: optima-${TIMESTAMP}.sql.gz.enc"
   ```
   Make it executable and add `OPTIMA_BACKUP_PASSPHRASE` (generated with `openssl rand -base64 32`) to `.env` and your password manager:
   ```bash
   chmod +x ~/optima-os/scripts/backup-db.sh
   ```
5. Test the backup once manually, then schedule it daily at 03:00 UTC:
   ```bash
   ~/optima-os/scripts/backup-db.sh
   crontab -e
   ```
   Add this line:
   ```cron
   0 3 * * * /home/ubuntu/optima-os/scripts/backup-db.sh >> /home/ubuntu/optima-backup.log 2>&1
   ```

### Restoring From an Encrypted R2 Backup (Verify Once After Setup)
```bash
rclone copyto "r2:optima-backups/daily/<BACKUP_FILE>.sql.gz.enc" /tmp/restore.sql.gz.enc
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -in /tmp/restore.sql.gz.enc -out /tmp/restore.sql.gz \
  -pass env:OPTIMA_BACKUP_PASSPHRASE
gunzip -c /tmp/restore.sql.gz | docker compose exec -T postgres psql -U "${POSTGRES_USER:-optima}" -d "${POSTGRES_DB:-optima}"
rm -f /tmp/restore.sql.gz /tmp/restore.sql.gz.enc
```

---

## Step 6: The Day-25 Free-Tier Verification Checklist

Set a calendar reminder for **Day 25** after creating your Oracle Cloud account (5 days before your 30-day Free Trial ends). Oracle **will not** automatically charge your card unless you manually upgrade to Pay-As-You-Go — this checklist ensures none of your Always Free resources are disabled or wiped when the trial transitions:

- [ ] **Do NOT click "Upgrade"** unless you intentionally want Pay-As-You-Go billing.
- [ ] **Home Region Check:** Open **Governance & Administration -> Tenancy Details** and verify your VM and boot volume live inside your **Home Region**.
- [ ] **Ampere A1 Shape Cap:** Open **Compute -> Instances** and confirm your total Arm allocation across all instances is **<= 2 OCPUs and <= 12 GB RAM** (1,500 OCPU-hrs / 9,000 GB-hrs per month) and displays **`Always Free-eligible`**.
- [ ] **Block Volume Cap:** Open **Storage -> Boot Volumes & Block Volumes** and confirm total combined size is **<= 200 GB** (e.g., 180 GB) with **`Always Free-eligible`** shown.
- [ ] **Object Storage Trap (< 20 GB):** If you created any OCI Object Storage buckets during testing, confirm combined usage is **strictly under 20 GB** (or empty). Exceeding 20 GB when the Free Trial ends causes Oracle to delete **all objects** in the tenancy's buckets.
- [ ] **Remove Stray Trial Resources:** Delete any temporary Load Balancers, secondary VMs, or non-Always-Free databases created during testing.
- [ ] **Idle Reclamation Awareness (7-Day Rule):** Oracle may reclaim Always Free Ampere A1 VMs if **all three** of 95th-percentile CPU, network, and memory utilization stay below **20% for 7 consecutive days**. Optima OS's daily worker jobs, morning briefings, Reminders syncs, and PostgreSQL working set keep normal activity healthy — and your Step 5 daily R2 `pg_dump` + Helumi Obsidian export guarantee zero data loss even if a VM is ever replaced.

---

## Step 7: Day-2 Maintenance Commands

```bash
# Pull latest Optima OS changes and rebuild cleanly
cd ~/optima-os
git pull origin main
docker compose --profile cloudflared up -d --build  # or --profile caddy

# Check disk usage and verify 7-day raw audio retention is cleaning up old .m4a files
df -h /
docker compose exec worker ls -lh /data/audio || true

# Inspect API, Worker, and Cloudflare Tunnel logs
docker compose logs -f --tail=100 api worker cloudflared
```