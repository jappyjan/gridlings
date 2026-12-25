// Import this first: settings of whoever runs the tests, or builds the image, must not change what they expect.
export const SETTINGS = /^(PUBLIC_URL|TRUST_PROXY|CLOUDFLARE|MAX_|HOST|GITHUB_|OPERATOR_|ANONYMOUS_|FREE_|LOCKED_|BACKUP_|SUMUP_|SMTP_|MAIL_|INVOICE_NINJA_|PAYMENTS|SUBSCRIPTIONS|PRICE_)/
for (const k of Object.keys(process.env)) if (SETTINGS.test(k)) delete process.env[k]
