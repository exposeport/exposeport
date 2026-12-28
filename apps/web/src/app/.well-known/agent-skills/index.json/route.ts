import { createHash } from 'node:crypto';
import { SKILL_DESCRIPTION, SKILL_MD, SKILL_NAME } from '@/lib/agent-skill';

// Static discovery manifest for `npx skills add exposeport.com` (agent-skills discovery schema v0.2.0).
// Relative `url` resolves against whichever origin served this index (https://exposeport.com, localhost, etc.).
export const dynamic = 'force-static';

const digest = `sha256:${createHash('sha256').update(SKILL_MD, 'utf8').digest('hex')}`;

export function GET() {
  return Response.json(
    {
      $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
      skills: [
        {
          name: SKILL_NAME,
          type: 'skill-md',
          description: SKILL_DESCRIPTION,
          url: `/.well-known/agent-skills/${SKILL_NAME}/SKILL.md`,
          digest,
        },
      ],
    },
    { headers: { 'Cache-Control': 'public, max-age=300' } },
  );
}
