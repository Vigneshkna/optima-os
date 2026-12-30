/**
 * Thrown whenever a payload of a given privacy tier would be routed to a disallowed AI destination.
 * The message only names the tier and destination — never any payload content.
 */
export class PrivacyPolicyError extends Error {
  override name = 'PrivacyPolicyError';
  readonly tier: string;
  /** Plain string because unknown (rejected) destinations are reported too. */
  readonly destination: string;

  constructor(tier: string, destination: string, reason: string) {
    super(`Privacy policy blocks routing "${tier}" data to ${destination} AI: ${reason}`);
    this.tier = tier;
    this.destination = destination;
  }
}

/** Invalid or missing `OPTIMA_MASTER_KEY`. Never includes the key material itself. */
export class MasterKeyError extends Error {
  override name = 'MasterKeyError';
}

/** Malformed envelope, wrong key, wrong AAD, or tampered ciphertext. Deliberately detail-free. */
export class FieldCryptoError extends Error {
  override name = 'FieldCryptoError';
}
