# Direct-upload Pages project deployed by GitHub Actions (.github/workflows/deploy-web.yml)
resource "cloudflare_pages_project" "optima_web" {
  account_id        = var.cloudflare_account_id
  name              = var.pages_project_name
  production_branch = "main"
}

# Optional 10 GB Free R2 bucket for encrypted daily pg_dump backups
resource "cloudflare_r2_bucket" "optima_backups" {
  count      = var.enable_r2_backups ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = "${var.pages_project_name}-backups"
  location   = "APAC"
}