import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

/**
The signed-in account. A 200 here is the SPA's whole "authenticated" signal.
*/
const CurrentUserSchema = z.object({ email: z.string() });

const userContract = defineContract({
  getCurrentUser: defineEndpoint({
    method: 'GET',
    path: '/user/me',
    summary: 'The signed-in account',
    tags: ['user'],
    auth: 'access',
    response: CurrentUserSchema,
  }),
});

export { CurrentUserSchema, userContract };
