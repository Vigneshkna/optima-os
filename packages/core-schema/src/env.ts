import { z } from 'zod';

export const databaseUrlSchema = z.url({
  protocol: /^postgres(ql)?$/,
  error: 'DATABASE_URL must be a postgres:// or postgresql:// URL',
});

export const databaseEnvSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
});
