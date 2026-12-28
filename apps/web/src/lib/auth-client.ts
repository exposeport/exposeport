'use client';

import { magicLinkClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

// Same origin as the page, so no baseURL: requests can only go to this host.
export const authClient = createAuthClient({ plugins: [magicLinkClient()] });
