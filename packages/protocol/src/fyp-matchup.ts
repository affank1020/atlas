import { z } from 'zod';

export const fypMatchupController = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('checkpoint'), runId: z.string().regex(/^fyp-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/) }).strict(),
    z.object({ kind: z.literal('baseline'), baselineId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/) }).strict(),
]);
const lineup = z.tuple([fypMatchupController, fypMatchupController, fypMatchupController]);
export const fypMatchup = z.object({ teamA: lineup, teamB: z.union([z.literal('auto'), lineup]) }).strict();
export type FypMatchup = z.infer<typeof fypMatchup>;
export type FypMatchupController = z.infer<typeof fypMatchupController>;

export type FypMatchupReceipt = {
    team_a: string[];
    team_b: string[];
    team_b_selection: 'auto' | 'explicit';
    controllers: Record<string,
        { kind: 'frozen_checkpoint'; run_id: string; checkpoint_number?: number | null; checkpoint_sha256: string } |
        { kind: 'baseline'; baseline_id: string; label: string; settings: Record<string, unknown> }>;
};
