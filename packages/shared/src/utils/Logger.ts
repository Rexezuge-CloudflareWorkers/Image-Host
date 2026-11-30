import { createLogger } from '@rexezuge/runtime';

/**
 * The repo's logger: the kit's `createLogger`, whose default sink redacts by key name and by value pattern
 * (tokens, cookies, `Bearer …`, JWTs), so a caught value that reaches a log call cannot leak a credential.
 * There is no local redaction and no raw mode here on purpose.
 */
export const log = createLogger('app', 'Rexezuge-CloudflareWorkers/Image-Host');
