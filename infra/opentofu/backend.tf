# OCI Object Storage (S3-compatible API) remote state. Partial configuration — inject at init time:
#   tofu init \
#     -backend-config="bucket=<state-bucket>" \
#     -backend-config="region=<oci-region>" \
#     -backend-config='endpoints={s3="https://<namespace>.compat.objectstorage.<oci-region>.oraclecloud.com"}'
# Credentials come from an OCI Customer Secret Key via AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, and
# AWS_REQUEST_CHECKSUM_CALCULATION=when_required + AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
# keep the AWS SDK from sending checksum headers that OCI does not support.
terraform {
  backend "s3" {
    key = "optima-os/production/terraform.tfstate"

    skip_region_validation      = true
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
    use_path_style              = true
  }
}
