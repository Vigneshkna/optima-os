output "oracle_vm_public_ip" {
  description = "Point optimaos.duckdns.org to this IPv4 address"
  value       = oci_core_instance.optima_vm.public_ip
}

output "cloudflare_pages_url" {
  description = "Cloudflare-assigned Pages URL for apps/web (currently https://optima-os-7qh.pages.dev)"
  value       = "https://${cloudflare_pages_project.optima_web.subdomain}"
}

output "api_base_url" {
  description = "Set this as GitHub Repository Variable VITE_API_BASE_URL"
  value       = "https://${var.api_domain}"
}