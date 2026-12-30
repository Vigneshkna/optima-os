data "oci_identity_availability_domains" "ads" {
  compartment_id = var.oci_tenancy_ocid
}

data "oci_core_images" "ubuntu" {
  compartment_id   = var.oci_compartment_ocid
  operating_system = "Canonical Ubuntu"
  shape            = var.vm_shape
  sort_by          = "TIMECREATED"
  sort_order       = "DESC"
}

locals {
  ubuntu_version_candidates = distinct([var.ubuntu_version, "24.04"])
  ubuntu_image_ids = {
    for version in local.ubuntu_version_candidates : version => [
      for image in data.oci_core_images.ubuntu.images : image.id
      if image.operating_system_version == version
    ]
  }
  ubuntu_selected_version = try([
    for version in local.ubuntu_version_candidates : version
    if length(local.ubuntu_image_ids[version]) > 0
  ][0], "")
  ubuntu_image_id = try(local.ubuntu_image_ids[local.ubuntu_selected_version][0], "")
}

check "ubuntu_image_fallback" {
  assert {
    condition     = local.ubuntu_selected_version == "" || local.ubuntu_selected_version == var.ubuntu_version
    error_message = "No Canonical Ubuntu ${var.ubuntu_version} image for ${var.vm_shape} in ${var.oci_region}; falling back to Ubuntu ${local.ubuntu_selected_version}."
  }
}

resource "oci_core_vcn" "optima" {
  compartment_id = var.oci_compartment_ocid
  cidr_blocks    = ["10.42.0.0/16"]
  display_name   = "optima-os-vcn"
  dns_label      = "optimaosvcn"
}

resource "oci_core_internet_gateway" "optima" {
  compartment_id = var.oci_compartment_ocid
  vcn_id         = oci_core_vcn.optima.id
  display_name   = "optima-os-igw"
  enabled        = true
}

resource "oci_core_route_table" "optima" {
  compartment_id = var.oci_compartment_ocid
  vcn_id         = oci_core_vcn.optima.id
  display_name   = "optima-os-rt"

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.optima.id
  }
}

resource "oci_core_security_list" "optima" {
  compartment_id = var.oci_compartment_ocid
  vcn_id         = oci_core_vcn.optima.id
  display_name   = "optima-os-sl"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  # SSH management
  ingress_security_rules {
    protocol = "6"
    source   = var.ssh_allowed_cidr
    tcp_options {
      min = 22
      max = 22
    }
  }

  # Open 80 & 443 ONLY when using DuckDNS + Caddy (kept closed for Cloudflare Tunnel)
  dynamic "ingress_security_rules" {
    for_each = var.ingress_mode == "duckdns_caddy" ? [80, 443] : []
    content {
      protocol = "6"
      source   = "0.0.0.0/0"
      tcp_options {
        min = ingress_security_rules.value
        max = ingress_security_rules.value
      }
    }
  }
}

resource "oci_core_subnet" "optima_public" {
  compartment_id    = var.oci_compartment_ocid
  vcn_id            = oci_core_vcn.optima.id
  cidr_block        = "10.42.1.0/24"
  display_name      = "optima-os-public-subnet"
  dns_label         = "optimapub"
  route_table_id    = oci_core_route_table.optima.id
  security_list_ids = [oci_core_security_list.optima.id]
}

resource "oci_core_instance" "optima_vm" {
  availability_domain = data.oci_identity_availability_domains.ads.availability_domains[var.oci_ad_index].name
  compartment_id      = var.oci_compartment_ocid
  display_name        = "optima-os-vm"
  shape               = var.vm_shape

  dynamic "shape_config" {
    for_each = var.vm_shape == "VM.Standard.A1.Flex" ? [1] : []
    content {
      ocpus         = var.vm_ocpus
      memory_in_gbs = var.vm_memory_gb
    }
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.optima_public.id
    assign_public_ip = true
    display_name     = "optima-os-vnic"
  }

  source_details {
    source_type             = "image"
    source_id               = local.ubuntu_image_id
    boot_volume_size_in_gbs = var.boot_volume_gb
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
      ingress_mode = var.ingress_mode
      api_domain   = var.api_domain
    }))
  }

  lifecycle {
    precondition {
      condition     = local.ubuntu_image_id != ""
      error_message = "No Canonical Ubuntu ${join(" or ", local.ubuntu_version_candidates)} image found for ${var.vm_shape} in ${var.oci_region}."
    }

    ignore_changes = [
      source_details[0].source_id, # Prevent accidental VM rebuilds when Ubuntu publishes newer patch images
      source_details[0].boot_volume_size_in_gbs,
      create_vnic_details[0].display_name,
      metadata["user_data"],
    ]
  }
}