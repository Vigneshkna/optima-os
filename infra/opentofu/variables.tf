variable "oci_tenancy_ocid" {
  type        = string
  description = "OCI Tenancy OCID (also used as root compartment unless compartment_ocid is set)"
}

variable "oci_compartment_ocid" {
  type        = string
  description = "Target OCI Compartment OCID (defaults to tenancy OCID if equal)"
}

variable "oci_user_ocid" {
  type        = string
  description = "OCI API User OCID"
}

variable "oci_fingerprint" {
  type        = string
  description = "OCI API Key Fingerprint"
}

variable "oci_private_key_path" {
  type        = string
  description = "Local path to OCI API private key (.pem)"
  default     = "~/.oci/oci_api_key.pem"
}

variable "oci_region" {
  type        = string
  description = "OCI Home Region (e.g., ap-hyderabad-1 or ap-mumbai-1)"
  default     = "ap-hyderabad-1"
}

variable "oci_ad_index" {
  type        = number
  description = "Availability Domain index (0-based; change only in multi-AD regions)"
  default     = 0
}

variable "ssh_public_key" {
  type        = string
  description = "SSH public key for ubuntu@optima-os-vm"
}

variable "ssh_allowed_cidr" {
  type        = string
  description = "CIDR allowed for SSH (restrict to your IP/32 whenever possible)"
  default     = "0.0.0.0/0"
}

variable "ingress_mode" {
  type        = string
  description = "Ingress strategy: duckdns_caddy ($0 no-domain) or cloudflare_tunnel (custom domain)"
  default     = "duckdns_caddy"

  validation {
    condition     = contains(["duckdns_caddy", "cloudflare_tunnel"], var.ingress_mode)
    error_message = "ingress_mode must be 'duckdns_caddy' or 'cloudflare_tunnel'."
  }
}

variable "api_domain" {
  type        = string
  description = "Public API hostname (e.g., optimaos.duckdns.org)"
  default     = "optimaos.duckdns.org"

  # Rendered into the root-run cloud-init Caddyfile, so only accept a bare hostname.
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.api_domain))
    error_message = "api_domain must be a bare lowercase hostname such as optimaos.duckdns.org (no scheme, port, or path)."
  }
}

variable "vm_shape" {
  type        = string
  default     = "VM.Standard.E2.1.Micro"
  description = "Always Free compute shape: AMD x86_64 Micro or Ampere ARM64 Flex"

  validation {
    condition     = contains(["VM.Standard.E2.1.Micro", "VM.Standard.A1.Flex"], var.vm_shape)
    error_message = "vm_shape must be VM.Standard.E2.1.Micro or VM.Standard.A1.Flex."
  }
}

variable "vm_ocpus" {
  type        = number
  default     = 2
  description = "Always Free Ampere A1 cap: max 2 OCPUs"

  validation {
    condition     = var.vm_ocpus >= 1 && var.vm_ocpus <= 2
    error_message = "Keep vm_ocpus between 1 and 2 to stay within Always Free Ampere A1 limits."
  }
}

variable "vm_memory_gb" {
  type        = number
  default     = 12
  description = "Always Free Ampere A1 cap: max 12 GB RAM"

  validation {
    condition     = var.vm_memory_gb >= 6 && var.vm_memory_gb <= 12
    error_message = "Keep vm_memory_gb between 6 and 12 to stay within Always Free Ampere A1 limits."
  }
}

variable "boot_volume_gb" {
  type        = number
  default     = null
  nullable    = true
  description = "Use the image default (47 GB for Ubuntu Minimal) unless explicitly sized at creation."

  validation {
    condition     = var.boot_volume_gb == null ? true : var.boot_volume_gb >= 50 && var.boot_volume_gb <= 200
    error_message = "boot_volume_gb must be null or between 50 and 200 GB."
  }
}

variable "cloudflare_api_token" {
  type        = string
  sensitive   = true
  description = "Cloudflare API Token with Cloudflare Pages:Edit (and R2:Edit if enabling backups)"
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare Account ID"
}

variable "pages_project_name" {
  type        = string
  default     = "optima-os"
  description = "Cloudflare Pages project name, not the assigned pages.dev subdomain"
}

variable "enable_r2_backups" {
  type        = bool
  default     = false
  description = "Set true only if a payment method is active on Cloudflare for the 10 GB free R2 tier"
}

variable "ubuntu_version" {
  type        = string
  default     = "26.04 Minimal"
  description = "Preferred Canonical Ubuntu image; falls back to 24.04 if unavailable for the selected shape."

  validation {
    condition     = contains(["26.04 Minimal", "26.04", "24.04"], var.ubuntu_version)
    error_message = "ubuntu_version must be '26.04 Minimal', '26.04' or '24.04'."
  }
}